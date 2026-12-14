# Channeliam Event CRM: Deployment and Configuration (Supabase)

Supabase is the only backend: Auth, Postgres (with Row Level Security), PostgreSQL RPCs, Realtime, Edge Functions, `pg_net` and `pg_cron`.
The frontend is a static Vite build. Firebase has been fully removed; a backup of its source is in `../firebase-backup-2026-12-12.zip`, outside the project.

## 1. What needs configuring

| Where | What |
|-------|------|
| Frontend `.env.local` (local builds) **and the hosting provider's environment variables (Vercel)** | `VITE_BACKEND_MODE=supabase`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` (public values only) |
| Database | `supabase db push` (4 migrations in `supabase/migrations`) and 2 Vault secrets |
| Edge Function secrets | See `supabase/functions/.env.example`; set with `supabase secrets set` |
| Auth | Site URL and redirect URLs; custom SMTP for invite and reset emails; public sign-up off |

## 2. Database

```powershell
npm i -g supabase      # or: scoop install supabase
supabase login
supabase link --project-ref <project-ref>
supabase db push
```

Then, in the SQL editor, store the two values the database needs to call the `send-message` function (they live in Vault, never in Git):

```sql
select vault.create_secret('https://<project-ref>.supabase.co/functions/v1', 'crm_functions_url');
select vault.create_secret('<long random string>', 'crm_internal_secret');   -- same value as INTERNAL_SECRET below
```

Without these secrets, messages remain **Queued** and nothing is sent. `pg_cron` retries queued messages every 5 minutes and queues event reminders daily at 08:00 IST.

What the migrations create:
- `..._schema.sql`: tables (workspaces, staff_profiles, events, contacts, leads, registrations, tickets, attendance, badge_templates, badge_logs, payments, sponsors, campaigns, messages, activities, integrations, org_settings) plus private audit, rate-limit and webhook tables.
- `..._rls.sql`: Row Level Security; every row is scoped to the user's workspaces and role. Server-owned tables are read-only to the browser.
- `..._rpc.sql`: trusted operations (`admin_create_registration`, `set_registration_status`, `issue_ticket`, `regenerate_ticket`, `send_ticket`, `check_in_ticket`, `manual_check_in`, `record_badge_print`, `record_manual_payment`, `mark_payment_refunded`, `website_registration`, `hit_rate_limit`) and the campaign trigger.
- `..._jobs.sql`: message dispatch via `pg_net`, `pg_cron` schedules, seed workspaces, badge templates and integration rows.

## 3. Edge Functions

```powershell
supabase secrets set --env-file supabase/functions/.env
supabase functions deploy staff-api
supabase functions deploy website-registration
supabase functions deploy send-message
supabase functions deploy whatsapp-webhook
supabase functions deploy resend-webhook
```

| Function | Called by | Auth |
|----------|-----------|------|
| `staff-api` | CRM (Team page, Integrations check) | Staff JWT and role check (Super Admin) |
| `website-registration` | Website server | HMAC signature and rate limit |
| `send-message` | Database (`pg_net`) | `x-internal-secret` |
| `whatsapp-webhook` | Meta | `X-Hub-Signature-256` |
| `resend-webhook` | Resend | Svix signature |

`verify_jwt` settings are in `supabase/config.toml`.

## 4. Frontend and first Super Admin

```powershell
npm ci
npm run build          # deploy dist/ to any static HTTPS host
```

### Vercel

The `VITE_` values are compiled into the bundle at **build time**, so they must exist in Vercel before the build runs.
`.env.local` is not committed and is not available to Vercel.

1. Vercel → Project → Settings → Environment Variables. Add, for **Production** (and Preview if used):
   - `VITE_BACKEND_MODE` = `supabase`
   - `VITE_SUPABASE_URL` = `https://<project-ref>.supabase.co`
   - `VITE_SUPABASE_PUBLISHABLE_KEY` = the publishable (anon) key from Supabase → Project Settings → API.
   Never add the service-role key or any provider secret here.
2. Redeploy (Deployments → ⋯ → Redeploy) so a new build picks the values up.
3. Supabase → Edge Function secrets: add the Vercel URL to `ALLOWED_ORIGINS` and set `SITE_URL` if the CRM URL changed.

A build without these values does not fall back to demo data: it shows "CRM backend not configured" and no records.

In Supabase → Authentication → URL Configuration, set the Site URL to the CRM URL. Disable public sign-ups; staff are invited from the Team page.

Create the first Super Admin once:
1. Authentication → Users → **Add user** (email and password).
2. SQL editor:
   ```sql
   insert into public.staff_profiles (id, full_name, email, role, workspace_ids, status)
   values ('<auth user id>', 'Your Name', 'you@example.com', 'SUPER_ADMIN', '{}', 'Active');
   ```
After that, add every other member from **Team**. Each gets an invite email and sets their own password.

## 5. Website → CRM registration

Endpoint: `POST https://<project-ref>.supabase.co/functions/v1/website-registration`

Every request must be signed. The website server computes this signature; the browser never does, because the secret must stay on the server:

```
X-Channeliam-Timestamp: <unix seconds>
X-Channeliam-Signature: hex( HMAC_SHA256( WEBSITE_WEBHOOK_SECRET, "<timestamp>.<raw JSON body>" ) )
```

Requests older than 5 minutes are rejected. The endpoint is rate-limited to 30 requests per minute per IP.

Body:

```json
{ "eventCode": "SP27", "fullName": "Asha Nair", "email": "asha@example.com", "phone": "+919876543210",
  "whatsapp": "+919876543210", "company": "Acme", "designation": "Founder", "city": "Kochi",
  "category": "Delegate", "ticketType": "Delegate Pass", "consent": true }
```

`category` must be one of Delegate, Media, Student, Speaker, VIP, Sponsor, Organiser or Volunteer.
The **price is taken from the event's ticket tier on the server**, so a price sent by the website is ignored.
Duplicate submissions (same event and email) return the existing registration with `"duplicate": true`.

Response:

```json
{ "registrationId": "...", "registrationNumber": "SP27-0042", "duplicate": false,
  "registrationStatus": "Pending", "paymentStatus": "Pending", "payment": null }
```

### PHP (WordPress) example

```php
$body = wp_json_encode($payload);
$ts   = (string) time();
$sig  = hash_hmac('sha256', $ts . '.' . $body, CHANNELIAM_WEBHOOK_SECRET); // define in wp-config.php
$res  = wp_remote_post(CHANNELIAM_REG_URL, [
  'headers' => ['Content-Type' => 'application/json',
                'X-Channeliam-Timestamp' => $ts, 'X-Channeliam-Signature' => $sig],
  'body' => $body, 'timeout' => 20 ]);
$data = json_decode(wp_remote_retrieve_body($res), true);
```

`payment` stays `null` until the Razorpay phase is implemented. Free tiers (price 0) are confirmed immediately and the ticket is issued.

## 6. Razorpay (server-side; test keys first)

Migration `20261213000001_website_payments.sql` and the Edge Functions `razorpay-verify` and `razorpay-webhook` implement the flow:
1. `website-registration` returns `payment` with `orderId`, `amount` (paise), `currency`, `keyId` and `prefill` for paid tiers, once `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET` are set. Without the keys, `payment` is `null` with a `paymentNote`.
2. The website opens Razorpay Checkout with those values. On success, it POSTs `razorpay_order_id`, `razorpay_payment_id` and `razorpay_signature` to `.../functions/v1/razorpay-verify`.
3. `razorpay-verify` checks the signature, **fetches the payment from Razorpay** (it must be captured and belong to the order), and confirms it with the amount reported by Razorpay. The registration becomes Paid and Confirmed, the ticket is issued, and email and WhatsApp messages are queued.
4. Razorpay Dashboard → Webhooks: `.../functions/v1/razorpay-webhook` with events `payment.captured`, `payment.failed` and `refund.processed`. Store its secret as `RAZORPAY_WEBHOOK_SECRET`.

Both callbacks are idempotent: each `razorpay_payment_id` is recorded once.
Manual "Paid" entries are refused for Razorpay methods.

WordPress side: `integrations/wordpress/channeliam-crm-bridge.php` (Code Snippets). It forwards the Delegate form with an HMAC signature and a `submissionId`. Opening Razorpay Checkout on the site is a separate front-end step and has not been added yet.

## 7. QR tickets

- Each ticket QR contains only a random token (`CQ1.` followed by 128 random bits). It holds no name, email or phone.
- The ticket row ID is `sha256(token)`. The raw token is also stored so tickets can be re-sent, and RLS lets only registration staff read it.
- Scanning calls `check_in_ticket`, which validates the ticket inside one transaction. The attendance primary key equals the registration ID, so two scanners scanning at the same moment cannot both check someone in.
- Regenerating a ticket revokes the old QR immediately.

## 8. WhatsApp templates (Meta Business Manager)

Create **Utility** templates and wait for each to be **Approved**.
Each body uses `{{1}}` = attendee name, `{{2}}` = event name and `{{3}}` = registration number.
The ticket template needs an **Image header**, which carries the QR.

Example ticket body:
> Hello {{1}}, your entry pass for {{2}} is confirmed. Registration ID: {{3}}. Show this QR at the registration desk.

Set the webhook callback URL to `https://<ref>.supabase.co/functions/v1/whatsapp-webhook` and the verify token to `WHATSAPP_VERIFY_TOKEN`, then subscribe to `messages`. Set `WHATSAPP_APP_SECRET` so the signature is verified. Put the approved template names in `WA_TPL_REGISTRATION`, `WA_TPL_PAYMENT`, `WA_TPL_TICKET` and `WA_TPL_REMINDER`.
Message status only becomes **Delivered** when Meta reports it.

## 9. Email (Resend)

Verify your sending domain in Resend and set `RESEND_API_KEY` and `EMAIL_FROM`.
Add a webhook pointing to `.../functions/v1/resend-webhook` for `email.delivered`, `email.bounced` and `email.complained`, and set its signing secret as `RESEND_WEBHOOK_SECRET`.
Messages show **Sent** when Resend accepts them, and **Delivered** only after the webhook confirms delivery.

## 10. Badge printing at the venue

| Setup | Behaviour | Recorded status |
|-------|-----------|-----------------|
| Default (any browser) | The browser print dialog opens with the badge, and the volunteer presses Print | *Sent to Print Dialog* |
| Chrome with `--kiosk-printing` | Prints straight to the OS default printer with no dialog | *Sent to Print Dialog* (the browser gives no confirmation) |
| `print-agent/` on the laptop | The CRM sends the PDF to the local agent, which submits it to the spooler | *Printed*, or *Failed* with the reason |

See `print-agent/README.md`. Configure each laptop under **QR Scanner → Print Station**: station ID, mode, printer, paper size (A6, 4×6 or CR80) and auto-print on scan.
Reprints need the `reprint_badges` permission and a reason, and every reprint is logged.

Camera scanning needs **HTTPS** (any static host such as Vercel, Netlify or Cloudflare Pages provides it) or `localhost`.

## 11. Local preview

`VITE_BACKEND_MODE=local` runs the CRM in the browser with demo data and no backend, **only under `npm run dev`**.
Production builds ignore it, always use Supabase, and do not contain the demo records.
