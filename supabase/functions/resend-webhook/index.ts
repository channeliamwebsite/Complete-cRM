// Resend delivery webhook (verify_jwt = false). Svix signature:
// svix-signature contains "v1,<base64 HMAC(secretBytes, `${svix-id}.${svix-timestamp}.${rawBody}`)>"; secret = RESEND_WEBHOOK_SECRET ("whsec_...").
import { adminClient, env, fromBase64, hmacBase64, json, safeEqual } from '../_shared/util.ts';

Deno.serve(async (req) => {
  const secret = env('RESEND_WEBHOOK_SECRET');
  if (!secret) return json({ error: 'not configured' }, 503);
  const raw = await req.text();
  const id = req.headers.get('svix-id') || '';
  const ts = req.headers.get('svix-timestamp') || '';
  const sigs = (req.headers.get('svix-signature') || '').split(' ').map((s) => s.split(',')[1]).filter(Boolean);
  if (!id || !ts || Math.abs(Date.now() / 1000 - Number(ts)) > 300) return json({ error: 'stale or missing headers' }, 401);
  const expected = await hmacBase64(fromBase64(secret.replace(/^whsec_/, '')), `${id}.${ts}.${raw}`);
  if (!sigs.some((s) => safeEqual(s, expected))) return json({ error: 'invalid signature' }, 401);

  const evt = JSON.parse(raw) as { type?: string; data?: { email_id?: string; bounce?: { message?: string } } };
  const emailId = evt.data?.email_id;
  if (!emailId) return json({ ok: true });
  const sb = adminClient();
  if (evt.type === 'email.delivered') {
    await sb.from('messages').update({ status: 'Delivered', provider_response_note: 'Resend: delivered' })
      .eq('provider_message_id', emailId).in('status', ['Sent', 'Pending Provider']);
  } else if (evt.type === 'email.bounced' || evt.type === 'email.complained' || evt.type === 'email.failed') {
    await sb.from('messages').update({
      status: 'Failed', provider_response_note: `Resend: ${evt.type.slice(6)} ${evt.data?.bounce?.message ?? ''}`.trim().slice(0, 500),
    }).eq('provider_message_id', emailId);
  }
  return json({ ok: true });
});
