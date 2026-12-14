// ShePower 2027 website → CRM (verify_jwt = false). Called only by the shepower.in WordPress server, never the browser.
// Headers: X-Channeliam-Timestamp (unix seconds), X-Channeliam-Signature = hex(HMAC_SHA256(WEBSITE_WEBHOOK_SECRET, `${ts}.${rawBody}`)).
// Body: { payload: {...form fields...}, document?: { name, type, data (base64) } }   (document: Media form only)
// The database decides the event from the form (summit → SP27-KOCHI; roadshow → SP27-TVM / SP27-CLT / SP27-TCR),
// prices from ticket tiers, and approval for Speaker / Media. Payment orders are created only for payable, non-approval forms.
import { adminClient, clientIp, corsHeaders, env, fromBase64, hmacHex, json, safeEqual } from '../_shared/util.ts';
import { ensureGroupRazorpayOrder, ensureRazorpayOrder } from '../_shared/razorpay.ts';

const MAX_SKEW_SECONDS = 300;
const MAX_BODY_BYTES = 7_500_000; // 5 MB document as base64 + form fields
const MAX_DOC_BYTES = 5 * 1024 * 1024;
const BUCKET = 'media-accreditation';

const FORMS: Record<string, string[]> = { summit: ['delegate', 'speaker', 'media', 'student'], roadshow: ['tvm', 'calicut', 'thrissur'] };
const DETAIL_KEYS = ['profile', 'experience', 'profileUrl'];

/** Identify the file by its bytes, not by the name or the type the browser claimed. */
function sniff(b: Uint8Array): { mime: string; ext: string } | null {
  if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return { mime: 'application/pdf', ext: 'pdf' };
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { mime: 'image/png', ext: 'png' };
  return null;
}

const str = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405, cors);

  const secret = env('WEBSITE_WEBHOOK_SECRET');
  if (!secret) return json({ error: 'Endpoint not configured' }, 503, cors);

  const sb = adminClient();
  const ip = clientIp(req);
  const limited = async (key: string, limit: number) =>
    (await sb.rpc('hit_rate_limit', { p_key: key, p_limit: limit, p_window_seconds: 60 })).data === false;

  if (Number(req.headers.get('content-length') || 0) > MAX_BODY_BYTES) return json({ error: 'Request too large' }, 413, cors);
  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return json({ error: 'Request too large' }, 413, cors);
  const ts = req.headers.get('X-Channeliam-Timestamp') || '';
  const sig = (req.headers.get('X-Channeliam-Signature') || '').toLowerCase();
  const fresh = Boolean(ts && sig) && Math.abs(Date.now() / 1000 - Number(ts)) <= MAX_SKEW_SECONDS;
  if (!fresh || !safeEqual(await hmacHex(secret, `${ts}.${raw}`), sig)) {
    if (await limited(`spfail:${ip}`, 30)) return json({ error: 'Too many requests' }, 429, cors);
    return json({ error: fresh ? 'Invalid signature' : 'Missing or expired signature' }, 401, cors);
  }
  if (await limited(`sp:${ip}`, 600)) return json({ error: 'Too many requests' }, 429, cors);

  let body: { payload?: Record<string, unknown>; document?: { name?: string; data?: string } };
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Body must be JSON' }, 400, cors);
  }
  const f = body.payload ?? {};
  const channel = str(f.channel, 20).toLowerCase();
  const form = str(f.form, 20).toLowerCase();
  if (!FORMS[channel]?.includes(form)) return json({ error: 'Unknown registration form.' }, 400, cors);

  // Only known fields reach the database; status, price and source are never taken from the caller.
  const details: Record<string, string> = {};
  for (const k of DETAIL_KEYS) if (str(f[k], 2000)) details[k] = str(f[k], 2000);
  const students = Array.isArray(f.students)
    ? f.students.slice(0, 100).map((s: Record<string, unknown>) => ({ name: str(s?.name, 120), email: str(s?.email, 200), phone: str(s?.phone, 20) }))
    : [];
  const p = {
    channel, form,
    eventCode: str(f.eventCode, 20),
    submissionId: str(f.submissionId, 100),
    consent: f.consent === true,
    fullName: str(f.fullName, 120), email: str(f.email, 200), phone: str(f.phone, 20),
    organization: str(f.organization, 160), designation: str(f.designation, 120),
    institution: str(f.institution, 160), coordinator: str(f.coordinator, 120),
    studentCount: str(String(f.studentCount ?? ''), 3), students,
    details,
  };

  // Media document: required for Media, rejected for every other form.
  let doc: { bytes: Uint8Array; mime: string; ext: string } | null = null;
  if (form === 'media') {
    if (!body.document?.data) return json({ error: 'Upload your media ID or a supporting document.' }, 400, cors);
    let bytes: Uint8Array;
    try {
      bytes = fromBase64(body.document.data);
    } catch {
      return json({ error: 'The document could not be read.' }, 400, cors);
    }
    if (bytes.length === 0 || bytes.length > MAX_DOC_BYTES) return json({ error: 'The document must be under 5 MB.' }, 400, cors);
    const kind = sniff(bytes);
    if (!kind) return json({ error: 'The document must be a PDF, JPG or PNG.' }, 400, cors);
    doc = { bytes, ...kind };
  } else if (body.document) {
    return json({ error: 'A document is only accepted with the Media form.' }, 400, cors);
  }

  const { data, error } = await sb.rpc('shepower_website_registration', { p });
  if (error) {
    const status = error.code === '22023' ? 400 : error.code === 'P0002' ? 404 : error.code === 'P0001' ? 409 : 500;
    if (status === 500) console.error(error);
    return json({ error: status === 500 ? 'Internal error' : error.message }, status, cors);
  }
  const result = data as { kind: 'registration' | 'group'; duplicate: boolean; registration?: Record<string, unknown>; groupBooking?: Record<string, unknown> };

  let payment: unknown = null;
  let paymentNote: string | undefined;
  const startPayment = async (fn: () => Promise<unknown>) => {
    try {
      payment = await fn();
      if (!payment) paymentNote = 'Online payment is not configured yet; the CRM team will contact you.';
    } catch (err) {
      console.error('razorpay order failed', err);
      paymentNote = 'Payment could not be started; the CRM team will contact you.';
    }
  };

  if (result.kind === 'group') {
    const g = result.groupBooking!;
    if (g.payment_status === 'Pending' && Number(g.total_amount) > 0) await startPayment(() => ensureGroupRazorpayOrder(sb, g));
    return json({
      kind: 'group',
      registrationNumber: g.booking_number,
      duplicate: result.duplicate,
      registrationStatus: g.status,
      paymentStatus: g.payment_status,
      students: g.student_count,
      amountDue: Number(g.total_amount) - Number(g.amount_paid || 0),
      payment,
      ...(paymentNote ? { paymentNote } : {}),
    }, result.duplicate ? 200 : 201, cors);
  }

  const reg = result.registration!;
  let documentNote: string | undefined;
  // Upload after the registration exists (path = registration id). A retried submission re-attempts a failed upload.
  if (doc && reg.category === 'Media' && !reg.media_document_path) {
    const path = `${reg.id}/${crypto.randomUUID()}.${doc.ext}`;
    const up = await sb.storage.from(BUCKET).upload(path, doc.bytes, { contentType: doc.mime, upsert: false });
    if (up.error) {
      console.error('document upload failed', up.error);
      documentNote = 'Your request was saved, but the document upload failed. Please submit again to retry the upload.';
    } else {
      await sb.from('registrations').update({ media_document_path: path }).eq('id', reg.id as string).is('media_document_path', null);
    }
  }
  if (reg.approval_status === 'Not Required' && reg.payment_status === 'Pending' && Number(reg.ticket_price) > 0) {
    await startPayment(() => ensureRazorpayOrder(sb, reg));
  }
  return json({
    kind: 'registration',
    registrationNumber: reg.registration_number,
    duplicate: result.duplicate,
    registrationStatus: reg.registration_status,
    paymentStatus: reg.payment_status,
    approvalStatus: reg.approval_status,
    payment,
    ...(paymentNote ? { paymentNote } : {}),
    ...(documentNote ? { documentNote } : {}),
  }, result.duplicate ? 200 : 201, cors);
});
