// Called by the website after Razorpay Checkout succeeds (verify_jwt = false).
// Body: { razorpay_order_id, razorpay_payment_id, razorpay_signature }.
// The browser's "success" is not trusted: the signature is checked AND the payment is fetched
// from Razorpay to confirm it is captured for this order. Amount comes from Razorpay, not the client.
import { adminClient, clientIp, corsHeaders, json } from '../_shared/util.ts';
import { checkoutSignatureValid, fetchPayment, razorpayConfigured } from '../_shared/razorpay.ts';

Deno.serve(async (req) => {
  const cors = corsHeaders(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405, cors);
  if (!razorpayConfigured()) return json({ error: 'Payments not configured' }, 503, cors);

  const sb = adminClient();
  const { data: allowed } = await sb.rpc('hit_rate_limit', { p_key: `rzp-verify:${clientIp(req)}`, p_limit: 20, p_window_seconds: 60 });
  if (allowed === false) return json({ error: 'Too many requests' }, 429, cors);

  const b = (await req.json().catch(() => ({}))) as Record<string, string>;
  const orderId = String(b.razorpay_order_id || '');
  const paymentId = String(b.razorpay_payment_id || '');
  const signature = String(b.razorpay_signature || '');
  if (!/^order_\w+$/.test(orderId) || !/^pay_\w+$/.test(paymentId) || !/^[0-9a-f]{64}$/i.test(signature)) {
    return json({ error: 'Invalid payment response' }, 400, cors);
  }
  if (!(await checkoutSignatureValid(orderId, paymentId, signature))) return json({ error: 'Invalid signature' }, 401, cors);

  const pay = await fetchPayment(paymentId);
  if (pay.order_id !== orderId) return json({ error: 'Payment does not belong to this order' }, 400, cors);
  if (pay.status !== 'captured') {
    // 'authorized' payments are confirmed later by the payment.captured webhook.
    return json({ status: pay.status, confirmed: false, message: 'Payment received; confirmation will follow shortly.' }, 202, cors);
  }

  const { data, error } = await sb.rpc('confirm_razorpay_order', {
    p: { orderId, paymentId, amountPaise: pay.amount, method: pay.method, source: 'checkout-verify' },
  });
  if (error) {
    console.error('confirm failed', error);
    return json({ error: error.code === '22023' || error.code === 'P0002' ? error.message : 'Internal error' }, error.code === '22023' ? 409 : error.code === 'P0002' ? 404 : 500, cors);
  }
  const result = data as { kind?: string; registration?: Record<string, unknown>; groupBooking?: Record<string, unknown> };
  if (result.kind === 'group' && result.groupBooking) {
    const g = result.groupBooking;
    return json({
      confirmed: true,
      bookingNumber: g.booking_number,
      bookingStatus: g.status,
      paymentStatus: g.payment_status,
      students: g.student_count,
    }, 200, cors);
  }
  const reg = result.registration!;
  return json({
    confirmed: true,
    registrationNumber: reg.registration_number,
    registrationStatus: reg.registration_status,
    paymentStatus: reg.payment_status,
    ticketIssued: Boolean(reg.ticket_id),
  }, 200, cors);
});
