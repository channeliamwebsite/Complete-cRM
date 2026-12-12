# Deployment checklist — website registration and Razorpay (test mode)

Project: `channeliamCRM`. Functions base URL: `https://<project-ref>.supabase.co/functions/v1`.
Do the steps in order. Never paste secret values into chat, Git or the browser.

## 0. Prerequisite: fix CLI access (blocker)
Since the first deploy, the CLI gets `403 … necessary privileges` on every management call.
1. Supabase Dashboard → Organization → **Team**: your role must be **Owner** or **Administrator**.
2. Then log in again in your own terminal:
   ```powershell
   npx supabase logout
   npx supabase login
   npx supabase functions list
   ```
   `functions list` must show the 5 existing functions before you continue.
   As an alternative, create a token at Account → **Access Tokens** and set `$env:SUPABASE_ACCESS_TOKEN` in that terminal only.

The dashboard's browser editor is **not** a substitute. These functions import `../_shared/*.ts`, which only the CLI bundles.

## 1. Apply the migration (SQL Editor)
1. Dashboard → **SQL Editor** → New query. Paste all of `supabase/migrations/20261213000001_website_payments.sql` and click **Run**. It is safe to re-run.
2. Record migrations 5 and 6 as applied, so a later `db push` does not try to apply them again:
   ```sql
   insert into supabase_migrations.schema_migrations (version, name) values
     ('20261212000005', 'grants'), ('20261213000001', 'website_payments')
   on conflict (version) do nothing;
   ```
3. Verify. Expected: 1 row each, and `t` for `service_role` only.
   ```sql
   select column_name from information_schema.columns where table_name = 'registrations' and column_name = 'source_submission_id';
   select p.proname, has_function_privilege('service_role', p.oid, 'execute') svc, has_function_privilege('authenticated', p.oid, 'execute') auth
   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname in ('website_registration','confirm_razorpay_payment','mark_razorpay_payment_failed','razorpay_refund_processed');
   ```

## 1b. Remove default table privileges (migration `20261213000002_default_privileges.sql`)
Migration 6 is already verified in production; only this one is new. It changes **defaults for future tables only**: existing tables, RLS, functions and data are untouched.

1. **Before**, save the current state (read-only):
   ```sql
   select defaclrole::regrole as owner, defaclobjtype, defaclacl
   from pg_default_acl where defaclnamespace = 'public'::regnamespace order by 1, 2;
   select count(*) as existing_api_grants from information_schema.table_privileges
   where table_schema = 'public' and grantee in ('anon','authenticated');
   ```
2. SQL Editor → paste all of `supabase/migrations/20261213000002_default_privileges.sql` → **Run**. Safe to re-run.
3. If the output shows `WARNING: Not permitted to change supabase_admin default privileges as postgres; skipped`, the `postgres` part was applied but the `supabase_admin` part was not (the SQL Editor's role is not a member of `supabase_admin`). That remainder only affects tables that `supabase_admin` creates in `public`; CRM migrations create tables as `postgres`. Fixing it needs Supabase support or a role that is a member of `supabase_admin`.
4. **After**, run the same two queries.
   - Expected for tables (`defaclobjtype = 'r'`): the `postgres` row no longer contains `anon=` or `authenticated=`. The `supabase_admin` row is unchanged if step 3 warned, and clean otherwise.
   - Rows for sequences (`S`) and functions (`f`) are unchanged by design.
   - `existing_api_grants` must equal the "before" count.
5. Optional proof, inside a transaction that is rolled back (nothing is kept):
   ```sql
   begin;
   create table public.zz_defacl_probe (id int);
   select grantee, privilege_type from information_schema.table_privileges
   where table_name = 'zz_defacl_probe' and grantee in ('anon','authenticated');  -- expect 0 rows
   rollback;
   ```
6. From now on, every new table needs explicit grants in its migration, as migration 5 does (for example `grant select on public.new_table to authenticated;` plus RLS).
7. Only after step 4 passes, record it so a later `db push` skips it:
   ```sql
   insert into supabase_migrations.schema_migrations (version, name)
   values ('20261213000002', 'default_privileges') on conflict (version) do nothing;
   ```

## 2. Secrets (Dashboard → Edge Functions → **Secrets**, or `supabase secrets set --env-file supabase/functions/.env`)
| Secret | Value | Needed for |
|---|---|---|
| `WEBSITE_WEBHOOK_SECRET` | long random string; same value in WordPress `wp-config.php` | website-registration |
| `RAZORPAY_KEY_ID` | **`rzp_test_…`** (Razorpay Dashboard → Test Mode → API Keys) | order creation, verify |
| `RAZORPAY_KEY_SECRET` | test key secret | order creation, verify |
| `RAZORPAY_WEBHOOK_SECRET` | secret you type when creating the webhook (step 5) | razorpay-webhook |
| `ALLOWED_ORIGINS` | `https://shepower.in` (plus your test page origin while testing; see step 5) | browser calls to razorpay-verify |

Leave `INTERNAL_SECRET`, `RESEND_*` and `WHATSAPP_*` **unset** during payment testing. Queued notifications then stay Queued and nothing is sent.

## 3. Deploy the functions
```powershell
npx supabase functions deploy website-registration razorpay-verify razorpay-webhook --use-api
```
`supabase/config.toml` sets `verify_jwt = false` for all three. In the Dashboard → Edge Functions, each one must show **"Enforce JWT verification: off"**.

## 4. Verify names and endpoints (safe, unauthenticated probes; nothing is created)
```powershell
$B = "https://<project-ref>.supabase.co/functions/v1"
curl.exe -s -X POST -H "Content-Type: application/json" -d "{}" "$B/website-registration"
curl.exe -s -X POST -H "Content-Type: application/json" -d "{}" "$B/razorpay-verify"
curl.exe -s -X POST -H "Content-Type: application/json" -d "{}" "$B/razorpay-webhook"
```
| Function | Expected with secrets set | Means not configured |
|---|---|---|
| website-registration | `{"error":"Missing or expired signature"}` | `Endpoint not configured` |
| razorpay-verify | `{"error":"Invalid payment response"}` | `Payments not configured` |
| razorpay-webhook | `{"error":"invalid signature"}` | (same; webhook secret missing) |

A `404` means the function name is wrong or it was not deployed. A `401` with `Invalid JWT` means JWT verification is still on.

## 5. Razorpay test-mode verification (no live money; test data only)
1. **Test event:** in the CRM (Events), create code `SPTEST` in the ShePower workspace, status **Published**, with tier "Delegate Pass", category Delegate, price **1**. Do not use `SP27`.
2. **Webhook:** Razorpay Dashboard in **Test Mode** → Webhooks → add `$B/razorpay-webhook`. Choose the events `payment.captured`, `payment.failed` and `refund.processed`, and use the same secret as `RAZORPAY_WEBHOOK_SECRET`.
3. **Signed registration:** sent the same way WordPress sends it.
   ```powershell
   $env:CRM_URL = "$B/website-registration"
   $env:WEBSITE_WEBHOOK_SECRET = "<secret>"
   node scripts/test-website-registration.mjs SPTEST
   ```
   Expected: HTTP 201, status `Pending`/`Pending`, and `payment.orderId` = `order_…`, `amount` = 100, `keyId` = `rzp_test_…`.
   Running it again creates a new test person. Replaying the same `submissionId` returns `duplicate: true`.
4. **Checkout:**
   - Serve the test page: `npx --yes http-server scripts -p 5600`.
   - Temporarily add `http://localhost:5600` to `ALLOWED_ORIGINS`.
   - Open `http://localhost:5600/razorpay-test-checkout.html` and paste the verify URL, key ID, order ID and amount.
   - Pay with Razorpay's test card `4111 1111 1111 1111` (any future expiry, any CVV) or UPI `success@razorpay`.
   - Expected: `HTTP 200 {"confirmed":true,"paymentStatus":"Paid","ticketIssued":true}`.
5. **Check in the CRM:**
   - The registration shows Confirmed/Paid with a QR ticket.
   - Payments shows a `rzp_…` row with "verified by backend".
   - Razorpay's webhook log shows `payment.captured` delivered with 200, and no second payment row exists (idempotent).
6. **Negative checks:**
   - Re-POST the same checkout response → still one payment.
   - Pay with test card `4000 0000 0000 0002` (failure) on a new test registration → status `Failed`.
   - A refund in the Razorpay test dashboard → `Refunded`, ticket revoked.
7. **Cleanup:** remove `http://localhost:5600` from `ALLOWED_ORIGINS`, archive `SPTEST`, and purge its rows with the earlier E2E cleanup SQL, replacing `evt_e2etest` with the SPTEST event's id (`select id from public.events where code = 'SPTEST'`).

## 6. Go-live (only after step 5 passes)
- Switch to Razorpay **live** keys and a live-mode webhook with a new secret.
- Install `integrations/wordpress/channeliam-crm-bridge.php` (Code Snippets) and the `wp-config.php` constants.
- Create the real `SP27` event.
- The site still needs a Checkout step on its pages. The "Confirm Interest" form only registers.

## Known behaviour
- A payment for a registration that staff already cancelled is recorded as Paid, but no ticket is issued (only Confirmed registrations get one). Refund it from Razorpay.
- `website-registration` limits **failed** signatures to 30 per minute per IP, and valid signed requests to 600 per minute. All site traffic comes from one WordPress server IP.
