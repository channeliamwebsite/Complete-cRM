// Public website → CRM registration endpoint (verify_jwt = false; HMAC-signed by the website server).
// Headers: X-Channeliam-Timestamp (unix seconds), X-Channeliam-Signature = hex(HMAC_SHA256(secret, `${ts}.${rawBody}`)).
// Price comes from the event's ticket tier on the server; duplicates return the existing registration.
// Optional body.submissionId (8-100 chars) makes retries idempotent. Paid tiers get a Razorpay order (if configured).
import { adminClient, clientIp, corsHeaders, env, hmacHex, json, safeEqual } from '../_shared/util.ts';
import { ensureRazorpayOrder } from '../_shared/razorpay.ts';

const MAX_SKEW_SECONDS = 300;

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405, cors);

  const secret = env('WEBSITE_WEBHOOK_SECRET');
  if (!secret) return json({ error: 'Endpoint not configured' }, 503, cors);

  const sb = adminClient();
  const ip = clientIp(req);
  // Every legitimate request comes from the website server's single IP, so only failed signatures
  // get the strict per-IP limit; valid signed requests have a high ceiling (caps abuse of a leaked secret).
  const limited = async (key: string, limit: number) =>
    (await sb.rpc('hit_rate_limit', { p_key: key, p_limit: limit, p_window_seconds: 60 })).data === false;

  const raw = await req.text();
  const ts = req.headers.get('X-Channeliam-Timestamp') || '';
  const sig = (req.headers.get('X-Channeliam-Signature') || '').toLowerCase();
  const fresh = Boolean(ts && sig) && Math.abs(Date.now() / 1000 - Number(ts)) <= MAX_SKEW_SECONDS;
  if (!fresh || !safeEqual(await hmacHex(secret, `${ts}.${raw}`), sig)) {
    if (await limited(`webfail:${ip}`, 30)) return json({ error: 'Too many requests' }, 429, cors);
    return json({ error: fresh ? 'Invalid signature' : 'Missing or expired signature' }, 401, cors);
  }
  if (await limited(`web:${ip}`, 600)) return json({ error: 'Too many requests' }, 429, cors);

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return json({ error: 'Body must be JSON' }, 400, cors);
  }
  // Never trust caller-supplied status / price fields.
  for (const k of ['paymentStatus', 'registrationStatus', 'ticketPrice', 'amount', 'source']) delete body[k];

  const { data, error } = await sb.rpc('website_registration', { p: body });
  if (error) {
    const status = error.code === '22023' ? 400 : error.code === 'P0002' ? 404 : error.code === 'P0001' ? 409 : 500;
    if (status === 500) console.error(error);
    return json({ error: status === 500 ? 'Internal error' : error.message }, status, cors);
  }
  const result = data as { registration: Record<string, unknown>; duplicate: boolean };
  const reg = result.registration;

  // Paid and still pending: return a Razorpay order for the website's checkout (never trusts a client price).
  let payment: unknown = null;
  let paymentNote: string | undefined;
  if (reg.payment_status === 'Pending' && Number(reg.ticket_price) > 0) {
    try {
      payment = await ensureRazorpayOrder(sb, reg);
      if (!payment) paymentNote = 'Online payment is not configured yet; the CRM team will contact you.';
    } catch (err) {
      console.error('razorpay order failed', err);
      paymentNote = 'Payment could not be started; the CRM team will contact you.';
    }
  }

  return json(
    {
      registrationId: reg.id,
      registrationNumber: reg.registration_number,
      duplicate: result.duplicate,
      registrationStatus: reg.registration_status,
      paymentStatus: reg.payment_status,
      payment,
      ...(paymentNote ? { paymentNote } : {}),
    },
    result.duplicate ? 200 : 201,
    cors
  );
});
