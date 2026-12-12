// Meta WhatsApp Cloud API webhook (verify_jwt = false).
// GET: subscription handshake (WHATSAPP_VERIFY_TOKEN). POST: X-Hub-Signature-256 = sha256=hex(HMAC(WHATSAPP_APP_SECRET, rawBody)).
// Only provider-confirmed statuses move a message to Delivered / Failed. Updates are idempotent.
import { adminClient, env, hmacHex, json, safeEqual } from '../_shared/util.ts';

Deno.serve(async (req) => {
  const url = new URL(req.url);
  if (req.method === 'GET') {
    const token = env('WHATSAPP_VERIFY_TOKEN');
    if (token && url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === token) {
      return new Response(url.searchParams.get('hub.challenge') || '', { status: 200 });
    }
    return new Response('forbidden', { status: 403 });
  }
  const secret = env('WHATSAPP_APP_SECRET');
  if (!secret) return json({ error: 'not configured' }, 503);
  const raw = await req.text();
  const sig = (req.headers.get('X-Hub-Signature-256') || '').replace(/^sha256=/, '').toLowerCase();
  if (!sig || !safeEqual(await hmacHex(secret, raw), sig)) return json({ error: 'invalid signature' }, 401);

  type Status = { id: string; status: string; errors?: { title?: string; message?: string }[] };
  const payload = JSON.parse(raw) as { entry?: { changes?: { value?: { statuses?: Status[] } }[] }[] };
  const sb = adminClient();
  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      for (const s of change.value?.statuses ?? []) {
        if (s.status === 'delivered' || s.status === 'read') {
          await sb.from('messages').update({ status: 'Delivered', provider_response_note: `WhatsApp: ${s.status}` })
            .eq('provider_message_id', s.id).in('status', ['Sent', 'Pending Provider']);
        } else if (s.status === 'failed') {
          const why = s.errors?.[0]?.message || s.errors?.[0]?.title || 'failed';
          await sb.from('messages').update({ status: 'Failed', provider_response_note: `WhatsApp: ${why}`.slice(0, 500) })
            .eq('provider_message_id', s.id).neq('status', 'Delivered');
        }
      }
    }
  }
  return json({ ok: true });
});
