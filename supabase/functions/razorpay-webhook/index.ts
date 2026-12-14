// Razorpay webhook (verify_jwt = false). Header X-Razorpay-Signature = hex HMAC_SHA256(RAZORPAY_WEBHOOK_SECRET, rawBody).
// Events: payment.captured (confirm), payment.failed (mark failed), refund.processed (refund + revoke ticket).
// Handles single registrations and student group bookings (dispatcher RPCs).
// Confirms payments even if the attendee closes the browser before razorpay-verify runs. Idempotent.
import { adminClient, json } from '../_shared/util.ts';
import { webhookSignatureValid } from '../_shared/razorpay.ts';

type Entity = { id: string; order_id?: string; payment_id?: string; amount?: number; method?: string; error_description?: string };

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);
  const raw = await req.text();
  if (!(await webhookSignatureValid(raw, req.headers.get('X-Razorpay-Signature') || ''))) {
    return json({ error: 'invalid signature' }, 401);
  }
  const evt = JSON.parse(raw) as { event?: string; payload?: { payment?: { entity: Entity }; refund?: { entity: Entity } } };
  const sb = adminClient();
  const pay = evt.payload?.payment?.entity;

  if (evt.event === 'payment.captured' && pay?.order_id) {
    const { error } = await sb.rpc('confirm_razorpay_order', {
      p: { orderId: pay.order_id, paymentId: pay.id, amountPaise: pay.amount, method: pay.method, source: 'webhook' },
    });
    // Unknown order (not a CRM payment) is acknowledged so Razorpay stops retrying; real errors are retried.
    if (error && error.code !== 'P0002') {
      console.error('confirm failed', error);
      return json({ error: error.code === '22023' ? error.message : 'retry' }, error.code === '22023' ? 200 : 500);
    }
  } else if (evt.event === 'payment.failed' && pay?.order_id) {
    await sb.rpc('mark_razorpay_order_failed', { p_order_id: pay.order_id, p_payment_id: pay.id, p_reason: pay.error_description ?? 'failed' });
  } else if (evt.event === 'refund.processed') {
    const refund = evt.payload?.refund?.entity;
    if (refund?.payment_id) await sb.rpc('razorpay_refund_processed_any', { p_payment_id: refund.payment_id, p_refund_id: refund.id });
  }
  return json({ ok: true });
});
