// Sends queued messages (called by pg_net from the database; verify_jwt = false, x-internal-secret required).
// Status flow: Queued → Pending Provider (claimed) → Sent (provider accepted, providerMessageId stored)
//              → Delivered / Failed (provider webhooks). Never marks Delivered itself.
import QRCode from 'npm:qrcode@1';
import { adminClient, env, json, safeEqual } from '../_shared/util.ts';

const MAX_ATTEMPTS = 5;
const GRAPH = 'https://graph.facebook.com/v21.0';

type Msg = {
  id: string; kind: string; channel: 'Email' | 'WhatsApp'; recipient_name: string; recipient_address: string;
  subject: string | null; body: string; ticket_id: string | null; whatsapp_template: string | null;
  registration_id: string | null; event_id: string | null; attempts: number;
};

Deno.serve(async (req) => {
  const secret = env('INTERNAL_SECRET');
  if (!secret || !safeEqual(req.headers.get('x-internal-secret') || '', secret)) return json({ error: 'forbidden' }, 403);
  const { ids } = (await req.json().catch(() => ({}))) as { ids?: string[] };
  if (!Array.isArray(ids) || !ids.length) return json({ processed: 0 });

  const sb = adminClient();
  const results: Record<string, string> = {};
  for (const id of ids.slice(0, 50)) {
    // Claim atomically: only one sender processes a message.
    const { data: claimed } = await sb.from('messages')
      .update({ status: 'Pending Provider', provider_response_note: 'Sending…' })
      .eq('id', id).eq('status', 'Queued').select('*').maybeSingle<Msg>();
    if (!claimed) {
      results[id] = 'skipped';
      continue;
    }
    try {
      const qr = claimed.kind === 'ticket' ? await ticketQr(sb, claimed.ticket_id) : null;
      const providerId = claimed.channel === 'Email' ? await sendEmail(claimed, qr) : await sendWhatsApp(sb, claimed, qr);
      await sb.from('messages').update({
        status: 'Sent', provider_message_id: providerId, provider_response_note: 'Accepted by provider.', attempts: claimed.attempts + 1,
      }).eq('id', id);
      results[id] = 'sent';
    } catch (err) {
      const attempts = claimed.attempts + 1;
      const permanent = (err as Error).name === 'ConfigError' || attempts >= MAX_ATTEMPTS;
      await sb.from('messages').update({
        status: permanent ? 'Failed' : 'Queued', attempts, provider_response_note: String((err as Error).message).slice(0, 500),
      }).eq('id', id);
      results[id] = permanent ? 'failed' : 'retry';
    }
  }
  return json({ processed: Object.keys(results).length, results });
});

class ConfigError extends Error {
  override name = 'ConfigError';
}

type Admin = ReturnType<typeof adminClient>;

async function ticketQr(sb: Admin, ticketId: string | null): Promise<Uint8Array | null> {
  if (!ticketId) return null;
  const { data } = await sb.from('tickets').select('qr_token, status').eq('id', ticketId).maybeSingle<{ qr_token: string; status: string }>();
  if (!data || data.status === 'Revoked') throw new ConfigError('Ticket was revoked or replaced; send the current ticket.');
  const url: string = await QRCode.toDataURL(data.qr_token, { width: 480, margin: 2, errorCorrectionLevel: 'M' });
  return Uint8Array.from(atob(url.split(',')[1]), (c) => c.charCodeAt(0));
}

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

async function sendEmail(m: Msg, qr: Uint8Array | null): Promise<string> {
  const key = env('RESEND_API_KEY');
  const from = env('EMAIL_FROM');
  if (!key || !from) throw new ConfigError('Email provider not configured (RESEND_API_KEY / EMAIL_FROM).');
  const html = `<div style="font-family:Arial,sans-serif;font-size:15px;color:#0f172a"><p>${escapeHtml(m.body)}</p>${
    qr ? '<p><img src="cid:ticket-qr" alt="QR ticket" width="240" height="240"/></p>' : ''}</div>`;
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': m.id },
    body: JSON.stringify({
      from, to: [m.recipient_address], subject: m.subject || 'Update', html, text: m.body,
      attachments: qr ? [{ filename: 'ticket-qr.png', content: btoa(String.fromCharCode(...qr)), content_id: 'ticket-qr' }] : undefined,
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!res.ok || !body.id) throw new Error(`Resend ${res.status}: ${body.message || 'rejected'}`);
  return body.id;
}

async function sendWhatsApp(sb: Admin, m: Msg, qr: Uint8Array | null): Promise<string> {
  const token = env('WHATSAPP_TOKEN');
  const phoneId = env('WHATSAPP_PHONE_NUMBER_ID');
  if (!token || !phoneId) throw new ConfigError('WhatsApp provider not configured (WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID).');
  const template = m.whatsapp_template || ({
    registration: env('WA_TPL_REGISTRATION'), payment: env('WA_TPL_PAYMENT'),
    ticket: env('WA_TPL_TICKET'), reminder: env('WA_TPL_REMINDER'),
  } as Record<string, string>)[m.kind];
  if (!template) throw new ConfigError(`No approved WhatsApp template configured for "${m.kind}" messages.`);

  const { data: reg } = await sb.from('registrations').select('full_name, registration_number').eq('id', m.registration_id ?? '').maybeSingle();
  const { data: ev } = await sb.from('events').select('name').eq('id', m.event_id ?? '').maybeSingle();
  // Template body variables: {{1}} name, {{2}} event, {{3}} registration id
  const components: unknown[] = [{
    type: 'body',
    parameters: [
      { type: 'text', text: String(reg?.full_name ?? m.recipient_name).slice(0, 60) },
      { type: 'text', text: String(ev?.name ?? 'Event').slice(0, 60) },
      { type: 'text', text: String(reg?.registration_number ?? '') },
    ],
  }];
  if (qr) {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', 'image/png');
    form.append('file', new Blob([new Uint8Array(qr)], { type: 'image/png' }), 'ticket-qr.png');
    const up = await fetch(`${GRAPH}/${phoneId}/media`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form });
    const media = (await up.json().catch(() => ({}))) as { id?: string };
    if (!up.ok || !media.id) throw new Error(`WhatsApp media upload failed (${up.status}).`);
    components.unshift({ type: 'header', parameters: [{ type: 'image', image: { id: media.id } }] });
  }
  const to = m.recipient_address.replace(/\D/g, '');
  const res = await fetch(`${GRAPH}/${phoneId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: to.length === 10 ? `91${to}` : to,
      type: 'template',
      template: { name: template, language: { code: env('WHATSAPP_TEMPLATE_LANG', 'en') }, components },
    }),
  });
  const body = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
  if (!res.ok || !body.messages?.[0]?.id) throw new Error(`WhatsApp ${res.status}: ${body.error?.message || 'rejected'}`);
  return body.messages[0].id;
}
