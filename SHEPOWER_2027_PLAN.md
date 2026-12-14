# ShePower 2027 — registration, payments, tickets: plan and progress

## Decisions
- **Locations:** three CRM events, one per city: `SP27-TVM`, `SP27-CLT`, `SP27-TCR`. The location chosen in the form selects the event.
- **Build method:** `/register/` is a WordPress page (ID 960, **draft**) rendered by one Code Snippets PHP file, `integrations/wordpress/shepower-register-app.php`. The WordPress MCP has no HTML widget and no Code Snippets access, so the snippet is pasted manually.
- **Prices:** never hard-coded. They come from each event's ticket tiers in the CRM (Events page).

## Phase status
| Phase | Status |
|---|---|
| 1 Inspect | Done |
| 2 Registration UI | Built and tested locally. Draft page created. Snippet not installed yet. Buttons not redirected yet. |
| 3 Test forms | Local tests pass for all 4 types. Needs a re-test on shepower.in after install. |
| 4 CRM submission | Next; see gaps below |
| 5–9 | Not started |

## Findings
- **Site:** Hello Elementor theme, Elementor 4.4 (atomic v4), PRO Elements, Code Snippets, Simple Custom CSS & JS.
  - Header site part 63 has a nav-menu and a "Register Interest" button that opens popup 69.
  - Home (page 7) "Register for summit" also opens popup 69. The masterclass cards (TVM / Thrissur / Calicut) open city popups (e.g. 286).
- **Design tokens:** `--ocean #173B68`, `--royal #285A91`, `--ice #E8F1F8`, `--powder #A9C5DF`, `--softwhite #FAFCFE`. Fonts: Cormorant Garamond for headings, Plus Jakarta Sans for body. Square buttons, uppercase and letter-spaced.
- **Navigation issues to fix in Phase 2b:**
  - The menu has two "Home" items.
  - "Editions" links to `#`.
  - Section links point to `/home/#…` rather than `/#…`.
- **CRM already provides:**
  - Categories Delegate, Speaker, Media and Student.
  - Price from the event tier, with free tiers auto-confirmed.
  - Staff approve/reject through `set_registration_status`.
  - Ticket issue, the scanner and badge printing with categories.
  - Razorpay order, verify and webhook, all idempotent.

## Phase 4 CRM gaps (planned migration, additive only)
1. **New `registrations` columns:**
   - `approval_status`: Not required / Applied / Under review / Approved / Rejected.
   - `details jsonb`: speaker profile, experience, URL, media document path.
   - `group_booking_id`.
2. **Website Speaker/Media submissions:** status Pending with approval "Applied", never auto-confirmed, even when the tier is free. Approving in the CRM confirms the registration and issues the ticket; rejecting sets Rejected.
3. **Student group:** one group booking (coordinator, institution, count) plus one registration per student, each with its own ticket after payment. One Razorpay order covers the group total (tier price × students). The payment confirmation marks every member Paid.
4. **Media document:** a private Supabase Storage bucket. The upload goes through the server-side relay; staff open it with signed URLs.
5. **Relay:** a `shepower/v1/register` route in the snippet, checked with a nonce, a honeypot and a per-IP limit. It HMAC-signs the request to `website-registration`, so no secret reaches the browser.

---

## Update 2026-12-14 — Mega Summit / Roadshow split (snippet v1.1.0)

### Website state
| Item | State |
|---|---|
| `/register/` (page 960) | Mega Summit, Kochi only. 4 categories, no city choice, every submission tagged `eventCode: SP27-KOCHI`. Needs snippet v1.1.0 pasted. |
| `/roadshow/` (page 967) | New page. 3 location cards (TVM / CLT / TCR) → `SP27-TVM` / `SP27-CLT` / `SP27-TCR`. Deep links `#tvm`, `#calicut`, `#thrissur`. Shows a placeholder line until snippet v1.1.0 is pasted. |
| Header menu (5) | Home `/` · About `/#about` · Focus Areas `/#focus-areas` · Legacy `/#legacy` · Contact `/#contact` · Editions `/editions/` (+4 sub-items) · Register `/register/` · Roadshows `/roadshow/` |
| Footer menu (7) | About, Focus Areas, Previous Editions (all `/#…`), + Register (969), Roadshows (970) |
| Homepage CTAs | Hero, header, footer, speaker drawer → `/register/`; 8 track buttons → `/register/#delegate`; masterclass cards → `/roadshow/#tvm`, `#thrissur`, `#calicut` |
| Popup 69 | Unlinked from every page; not deleted. Partnership tab untouched. |

Undo revisions: home 7 → 971, header 63 → 973, edition 1.0 (641) → 958.

### Payload the app sends (live mode) → mapping the relay must do
The app POSTs `payload` (JSON) + optional `mediaId` file to `shepower/v1/register` (route not built yet). Existing `website-registration` → `public.website_registration(p)` accepts:
`eventCode | eventId, category, ticketType, fullName, email, phone, whatsapp, designation, notes, source, state, submissionId` and returns
`{registrationId, registrationNumber, duplicate, registrationStatus, paymentStatus, payment, paymentNote?}` (201 new / 200 duplicate).

| App field | CRM field | Note |
|---|---|---|
| `eventCode` | `eventCode` | Relay must **whitelist per page**: summit → only `SP27-KOCHI`; roadshow → only `SP27-TVM/CLT/TCR`. Never trust the browser's value alone. |
| `category` delegate/speaker/media/student | `category` Delegate/Speaker/Media/Student | Capitalise. Roadshow categories (tvm/calicut/thrissur) → `Delegate` (until a roadshow category is approved). |
| `fullName, email, phone, designation, submissionId` | same | — |
| `organization` / `institution` | **no column in RPC** | Use `company` column (exists on `registrations`, not read by the RPC) → RPC change needed. |
| `profile, experience, profileUrl, students[], coordinator` | **no home** | Needs `details jsonb`. |
| `mediaId` file | **no home** | Needs private Storage bucket. |

### Blocking gaps (minimal additive migration, not yet written or run)
1. **Speaker/Media would auto-confirm.** A price-0 tier sets Complimentary + Confirmed. Add `approval_status text check (in ('Not required','Applied','Under Review','Approved','Rejected'))`; the RPC sets `Applied` and `registration_status='Pending'` for Speaker/Media; `set_registration_status('approve')` sets `Approved` + Confirmed. Scanner already refuses non-Confirmed.
2. **`details jsonb` + `company`** read by `website_registration`.
3. **Student group:** `group_bookings(id, event_id, coordinator…, student_count, razorpay_order_id, payment_status)` + `registrations.group_booking_id`; one Razorpay order for the group; on verified payment every child registration → Paid/Confirmed, one QR each. `razorpay-verify`/`razorpay-webhook` need a group branch (demonstrated requirement).
4. **Media document:** private bucket `media-accreditation`, path `{registration_id}/{uuid}.{ext}`, uploaded by the relay via a signed upload URL; staff-only read.
5. **Events:** create `SP27-KOCHI`, `SP27-TVM`, `SP27-CLT`, `SP27-TCR` in the CRM with ticket tiers (prices from the business, not invented).
6. **Relay route** in the snippet: validate nonce, rate-limit, map fields, HMAC-sign to `website-registration`; secret in `wp-config.php` only.

### Business decisions still needed
- Kochi summit date, venue, Delegate price, Student per-head price (and min/max group size).
- Roadshow dates, venues, fee (free or paid), and fields beyond name/email/phone/organisation.
- Whether Speaker registration is open application or invitation-code only.
- Whether masterclasses = roadshows (homepage masterclass cards now point to `/roadshow/`).
- When to delete popup 69.

---

## Phase 4 plan — WordPress → Supabase CRM (2026-12-14)

**Findings that change the plan**
- `events.code` allows only `^[A-Z0-9]{2,10}$` (DB check + `EventsPage.tsx`), so `SP27-KOCHI` cannot exist today. → relax to allow hyphens.
- `create_registration_core` auto-confirms any price-0 tier and issues a ticket → Speaker/Media would be confirmed. → new wrapper passes `Pending` overrides; approval tracked separately.
- Unique (event, email) / (event, phone) indexes would block students without their own contact details. → exclude group members from those two indexes.
- `confirm_razorpay_payment` only knows single-registration orders. → dispatcher RPCs route group orders; existing RPCs untouched.

**A. Additive migration `20261214000001_shepower_registration.sql`**
1. `events.code` check → `^[A-Z0-9][A-Z0-9-]{1,14}[A-Z0-9]$` (all existing codes still valid).
2. `registrations` + `approval_status` (Not Required / Pending Approval / Approved / Rejected), `details jsonb`, `group_booking_id`, `media_document_path`; `payments` + `group_booking_id`.
3. `group_bookings` table (one per institution submission; server-priced `unit_price × student_count`; own Razorpay order; idempotent `source_submission_id`). RLS: staff read in workspace; writes only via service role.
4. Trigger: when staff approve/reject a Pending Approval registration, `approval_status` follows.
5. `public.shepower_website_registration(p)` — validates channel ↔ form ↔ event code (`summit`: delegate/speaker/media/student → `SP27-KOCHI`; `roadshow`: tvm/calicut/thrissur → `SP27-TVM/CLT/TCR`), idempotent on `submissionId`, stores organisation in `company` and every other field in `details`.
6. Dispatchers `confirm_razorpay_order`, `mark_razorpay_order_failed`, `razorpay_refund_processed_any` (group vs. single).
7. Private Storage bucket `media-accreditation` (5 MB, PDF/JPG/PNG); staff with `approve_registrations` may read files of their workspace.
All new functions: SECURITY DEFINER, `search_path=''`, executable by `service_role` only.

**B. Edge Functions**
- New `shepower-registration` (HMAC like `website-registration`, same secret). Calls the new RPC, uploads the media document (type sniffed, ≤ 5 MB), creates a Razorpay **test** order for Delegate / Student group only. `website-registration` untouched.
- `_shared/razorpay.ts`: add `ensureGroupRazorpayOrder`.
- `razorpay-verify` / `razorpay-webhook`: call the dispatcher RPCs (one-line changes each); verify returns group results too.

**C. WordPress snippet**
- REST route `POST /wp-json/shepower/v1/register`: only when `SHEPOWER_REG_LIVE`; same-origin check, per-IP rate limit, honeypot, field whitelist, server-side event mapping, file check, HMAC-signs to the Edge Function. Secret + URL in `wp-config.php` constants (`SHEPOWER_CRM_URL`, `SHEPOWER_CRM_SECRET`), never in the browser.

**D. Not in Phase 4** — Razorpay Checkout on the website (Phase 5); coordinator ticket pack for students without their own email (Phase 7).

### Phase 4 status (built and tested locally; nothing deployed)
| Part | File | Tested |
|---|---|---|
| Migration | `supabase/migrations/20261214000001_shepower_registration.sql` | Fresh Postgres 17 with all 8 migrations; re-run safe. Event mapping, consent, idempotency, Speaker/Media approval (no auto-confirm, priced tier refused), student group + one order + 3 unique QR tickets, refunds, failures, RLS, storage policy, legacy `website_registration` unchanged. |
| Edge Function | `supabase/functions/shepower-registration/index.ts` (new) | Type-checked; run in Node with a fake client: signature/expiry, form whitelist, stripped status/price fields, document sniffing (PDF/JPG/PNG, 5 MB), Media-only upload, error hiding. |
| Payment functions | `razorpay-verify`, `razorpay-webhook`, `_shared/razorpay.ts` | Type-checked; dispatcher RPCs tested in SQL. |
| CRM UI | `src/components/modules/EventsPage.tsx` | Accepts `SP27-KOCHI`-style codes. |
| WordPress | `integrations/wordpress/shepower-register-app.php` v1.2.0 | PHP 8.3 parse OK (no PHP runtime here). Browser side tested against a mock relay. |

### Deployment order (when approved)
1. SQL Editor: run `20261214000001_shepower_registration.sql`.
2. Deploy `shepower-registration` (verify_jwt off), then redeploy `razorpay-verify` and `razorpay-webhook` (they now call the new RPCs; deploying them before step 1 breaks payment confirmation).
3. Deploy the CRM frontend (Events page change), or create the four events in SQL.
4. Create events `SP27-KOCHI`, `SP27-TVM`, `SP27-CLT`, `SP27-TCR` (status Published) with tiers: Kochi → Delegate (price), Speaker (0), Media (0), Student (per-student price); Roadshows → one Delegate tier each.
5. `wp-config.php`: `SHEPOWER_CRM_URL`, `SHEPOWER_CRM_SECRET` (= `WEBSITE_WEBHOOK_SECRET`). Keep `SHEPOWER_REG_LIVE` false.
6. Paste snippet v1.2.0. Then one controlled live test per form with test data, verified in the CRM, before leaving LIVE on.
7. Paid forms need Phase 5 (Razorpay Checkout on the page) before going live; until then the relay returns the order but the page does not open Checkout.
