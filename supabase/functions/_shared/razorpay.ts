// Server-side Razorpay helpers. Key secret and webhook secret stay in Edge Function secrets.
import { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { env, hmacHex, safeEqual } from './util.ts';

const API = 'https://api.razorpay.com/v1';

export const razorpayConfigured = () => Boolean(env('RAZORPAY_KEY_ID') && env('RAZORPAY_KEY_SECRET'));

function authHeader(): string {
  return 'Basic ' + btoa(`${env('RAZORPAY_KEY_ID')}:${env('RAZORPAY_KEY_SECRET')}`);
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    ...init,
    headers: { Authorization: authHeader(), 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { description?: string } };
  if (!res.ok) throw new Error(`Razorpay ${res.status}: ${body.error?.description || 'request failed'}`);
  return body;
}

export type CheckoutOrder = { orderId: string; amount: number; currency: string; keyId: string; name: string; description: string; prefill: Record<string, string> };

/** Creates (once) the Razorpay order for a pending registration and returns checkout parameters. */
export async function ensureRazorpayOrder(sb: SupabaseClient, reg: Record<string, unknown>): Promise<CheckoutOrder | null> {
  if (!razorpayConfigured()) return null;
  const due = Math.round((Number(reg.ticket_price) - Number(reg.amount_paid || 0)) * 100);
  if (due <= 0) return null;
  let orderId = reg.razorpay_order_id as string | null;
  if (!orderId) {
    const order = await api<{ id: string }>('/orders', {
      method: 'POST',
      body: JSON.stringify({
        amount: due,
        currency: 'INR',
        receipt: String(reg.registration_number).slice(0, 40),
        notes: { registration_id: String(reg.id), registration_number: String(reg.registration_number) },
      }),
    });
    // Only set if still empty, so concurrent retries keep one order.
    const { data } = await sb.from('registrations').update({ razorpay_order_id: order.id })
      .eq('id', reg.id as string).is('razorpay_order_id', null).select('razorpay_order_id').maybeSingle();
    if (data?.razorpay_order_id) {
      orderId = data.razorpay_order_id;
    } else {
      const { data: cur } = await sb.from('registrations').select('razorpay_order_id').eq('id', reg.id as string).single();
      orderId = cur?.razorpay_order_id ?? order.id;
    }
  }
  return {
    orderId: orderId!,
    amount: due,
    currency: 'INR',
    keyId: env('RAZORPAY_KEY_ID'), // public key id, safe for the browser
    name: 'Channeliam Events',
    description: `${reg.ticket_type ?? 'Pass'} · ${reg.registration_number}`,
    prefill: { name: String(reg.full_name ?? ''), email: String(reg.email ?? ''), contact: String(reg.phone ?? '') },
  };
}

export type RazorpayPayment = { id: string; order_id: string; amount: number; currency: string; status: string; method: string };

export const fetchPayment = (paymentId: string) => api<RazorpayPayment>(`/payments/${encodeURIComponent(paymentId)}`);

/** Checkout signature: hex HMAC_SHA256(key_secret, `${order_id}|${payment_id}`). */
export async function checkoutSignatureValid(orderId: string, paymentId: string, signature: string): Promise<boolean> {
  return safeEqual(await hmacHex(env('RAZORPAY_KEY_SECRET'), `${orderId}|${paymentId}`), signature.toLowerCase());
}

/** Webhook signature: hex HMAC_SHA256(webhook_secret, rawBody). */
export async function webhookSignatureValid(rawBody: string, signature: string): Promise<boolean> {
  const secret = env('RAZORPAY_WEBHOOK_SECRET');
  return Boolean(secret) && safeEqual(await hmacHex(secret, rawBody), signature.toLowerCase());
}
