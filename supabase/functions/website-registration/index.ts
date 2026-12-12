// Public website → CRM registration endpoint (verify_jwt = false; HMAC-signed by the website server).
// Headers: X-Channeliam-Timestamp (unix seconds), X-Channeliam-Signature = hex(HMAC_SHA256(secret, `${ts}.${rawBody}`)).
// Price comes from the event's ticket tier on the server; duplicates return the existing registration.
import { adminClient, clientIp, corsHeaders, env, hmacHex, json, safeEqual } from '../_shared/util.ts';

const MAX_SKEW_SECONDS = 300;

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405, cors);

  const secret = env('WEBSITE_WEBHOOK_SECRET');
  if (!secret) return json({ error: 'Endpoint not configured' }, 503, cors);

  const sb = adminClient();
  const { data: allowed } = await sb.rpc('hit_rate_limit', { p_key: `web:${clientIp(req)}`, p_limit: 30, p_window_seconds: 60 });
  if (allowed === false) return json({ error: 'Too many requests' }, 429, cors);

  const raw = await req.text();
  const ts = req.headers.get('X-Channeliam-Timestamp') || '';
  const sig = (req.headers.get('X-Channeliam-Signature') || '').toLowerCase();
  if (!ts || !sig || Math.abs(Date.now() / 1000 - Number(ts)) > MAX_SKEW_SECONDS) {
    return json({ error: 'Missing or expired signature' }, 401, cors);
  }
  if (!safeEqual(await hmacHex(secret, `${ts}.${raw}`), sig)) return json({ error: 'Invalid signature' }, 401, cors);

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
  const reg = (data as { registration: Record<string, unknown>; duplicate: boolean }).registration;
  return json(
    {
      registrationId: reg.id,
      registrationNumber: reg.registration_number,
      duplicate: (data as { duplicate: boolean }).duplicate,
      registrationStatus: reg.registration_status,
      paymentStatus: reg.payment_status,
      // Razorpay order creation is enabled in the payments phase.
      payment: null,
    },
    (data as { duplicate: boolean }).duplicate ? 200 : 201,
    cors
  );
});
