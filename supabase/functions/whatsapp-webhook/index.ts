// Meta WhatsApp Cloud API webhook (verify_jwt = false).
// GET: subscription handshake (WHATSAPP_VERIFY_TOKEN). POST: X-Hub-Signature-256 = sha256=hex(HMAC(WHATSAPP_APP_SECRET, rawBody)).
// ?source=hub: statuses forwarded by the Channeliam WhatsApp Hub, signed with HUB_INTEGRATION_SECRET:
//   X-Hub-Timestamp (unix s, ±5 min) + X-Hub-Signature = sha256=hex(HMAC(secret, `${timestamp}.${rawBody}`)).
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
  if (url.searchParams.get('source') === 'hub') return hubStatus(req);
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
        await applyStatus(sb, s.id, s.status, s.errors?.[0]?.message || s.errors?.[0]?.title);
      }
    }
  }
  return json({ ok: true });
});

type Admin = ReturnType<typeof adminClient>;

/** Idempotent. crmMessageId (Hub) pins the exact CRM message; Meta statuses match on the WhatsApp id. */
async function applyStatus(sb: Admin, waMessageId: string, status: string, why: string | undefined, crmMessageId?: string) {
  const pick = <Q extends { eq(column: string, value: string): Q }>(q: Q): Q => (crmMessageId ? q.eq('id', crmMessageId) : q.eq('provider_message_id', waMessageId));
  if (status === 'delivered' || status === 'read') {
    await pick(sb.from('messages').update({ status: 'Delivered', provider_response_note: `WhatsApp: ${status}` }).eq('channel', 'WhatsApp'))
      .in('status', ['Sent', 'Pending Provider']);
  } else if (status === 'failed') {
    await pick(sb.from('messages').update({ status: 'Failed', provider_response_note: `WhatsApp: ${why || 'failed'}`.slice(0, 500) }).eq('channel', 'WhatsApp'))
      .neq('status', 'Delivered');
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function hubStatus(req: Request): Promise<Response> {
  const secret = env('HUB_INTEGRATION_SECRET');
  if (!secret) return json({ error: 'not configured' }, 503);
  const raw = await req.text();
  const timestamp = req.headers.get('X-Hub-Timestamp') || '';
  const sig = (req.headers.get('X-Hub-Signature') || '').replace(/^sha256=/, '').toLowerCase();
  if (!/^\d{9,11}$/.test(timestamp) || !sig || !safeEqual(await hmacHex(secret, `${timestamp}.${raw}`), sig)) return json({ error: 'invalid signature' }, 401);
  if (Math.abs(Date.now() / 1000 - Number(timestamp)) > 300) return json({ error: 'expired' }, 401);
  let e: { crmMessageId?: unknown; waMessageId?: unknown; status?: unknown; error?: unknown };
  try {
    e = JSON.parse(raw);
  } catch {
    return json({ error: 'bad request' }, 400);
  }
  if (typeof e.crmMessageId !== 'string' || !UUID.test(e.crmMessageId) || typeof e.waMessageId !== 'string' || typeof e.status !== 'string') {
    return json({ error: 'bad request' }, 400);
  }
  await applyStatus(adminClient(), e.waMessageId, e.status, typeof e.error === 'string' ? e.error : undefined, e.crmMessageId);
  return json({ ok: true });
}
