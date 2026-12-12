// Sends ONE HMAC-signed test registration to the website-registration Edge Function,
// exactly as the WordPress bridge does. Uses reserved test contact details only.
// Usage (PowerShell):
//   $env:CRM_URL = "https://<ref>.supabase.co/functions/v1/website-registration"
//   $env:WEBSITE_WEBHOOK_SECRET = "<secret>"      # never commit or paste into chat
//   node scripts/test-website-registration.mjs SPTEST
import { createHmac, randomUUID } from 'node:crypto';

const url = process.env.CRM_URL;
const secret = process.env.WEBSITE_WEBHOOK_SECRET;
const eventCode = process.argv[2] || 'SPTEST';
if (!url || !secret) {
  console.error('Set CRM_URL and WEBSITE_WEBHOOK_SECRET first.');
  process.exit(1);
}
const body = JSON.stringify({
  eventCode,
  fullName: 'Razorpay Test Delegate',
  email: `rzp.test+${Date.now()}@example.com`,
  phone: '0000000005',
  company: 'TEST - safe to delete',
  category: 'Delegate',
  ticketType: 'Delegate Pass',
  consent: true,
  submissionId: `test-${randomUUID()}`,
});
const ts = String(Math.floor(Date.now() / 1000));
const sig = createHmac('sha256', secret).update(`${ts}.${body}`).digest('hex');
const res = await fetch(url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', 'X-Channeliam-Timestamp': ts, 'X-Channeliam-Signature': sig },
  body,
});
console.log('HTTP', res.status);
console.log(JSON.stringify(await res.json(), null, 2));
