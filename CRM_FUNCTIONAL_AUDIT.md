# CRM Functional Audit (Supabase mode) — 2026-12-12

Baseline commit `fe43d08`. Method:
- Static review of every module's data path (component → service → store/gateway → table/RPC).
- An automated check that every writable record type matches its table columns.
- The live end-to-end run of the same day: registration → ticket → scan → badge → payment → regenerate.

## Data-path summary
- All 10 client-writable record types match their table columns, so no writes fail because of unknown fields.
- Trusted operations go through `backendGateway` → Postgres RPCs or `staff-api`: registration create and status, tickets, check-in, badge print, payments, and staff.
- No component writes server-owned tables directly.
- `localStorage` is used only for preview mode, the active-workspace choice and print-station settings. No mock data is loaded in Supabase mode.

## Module status
| Module | Status | Notes |
|---|---|---|
| Dashboard / Analytics | Working | Computed from live store data (Realtime). |
| Workspaces | Working | RLS scoping verified. Super Admin sees all 4. |
| Events | Working | Create, update and archive write `events`. Tier prices are enforced by the server. |
| Leads | **Fixed** | Lead → Registration no longer creates a duplicate contact in Supabase mode, and missing city/state are no longer filled with "Kochi"/"Kerala". |
| Contacts | Working | CRUD, CSV import and export. |
| Registrations | Working | Created by RPC (server numbering, duplicate block). Edits send only profile fields. Status changes go through the RPC. |
| Attendees / Attendance | Working | Check-in through the RPC; duplicate-safe; live-verified. |
| QR generation | Working | Server-issued random token; regenerate revokes the old QR. |
| QR scanner | Working | Camera needs HTTPS or localhost in a normal browser. Typed entry works. |
| Badges | Working | Templates editable; print logging, reprint reason and permission enforced by the server. |
| Payments | Partial | Manual payments and refunds work. **Razorpay not implemented** (deferred). |
| Campaigns | Partial | Queued and expanded by a database trigger. WhatsApp campaigns need a template-name field, which the UI does not have yet, so the trigger marks them "Partial". |
| Communications | Partial | Message log works. Delivery needs Edge Function secrets. |
| Sponsors / Speakers | Partial | Directory pages built from registrations and contacts. The `sponsors` table (tier, amount, deliverables) has **no UI yet**. |
| Team | Working | Invite, update and deactivate through `staff-api`. Invite email needs Auth SMTP. |
| Integrations | **Fixed** | In Supabase mode, Save, Verify, Disconnect and the WordPress simulator showed success while nothing was saved, and would have put credentials in the database. They now explain that credentials belong in Edge Function secrets. "Check backend status" (`staff-api`) stays the live check. |

## Priority workflow
| Step | State |
|---|---|
| Website registration | Endpoint deployed; needs `WEBSITE_WEBHOOK_SECRET` and the website-side signer. |
| Payment verification | **Blocked:** Razorpay functions not built. |
| Registration, unique QR, CRM sync | Working (live-verified). |
| WhatsApp and email delivery | **Blocked:** Edge Function secrets not set; approved Meta templates needed. |
| Scan, category, badge, print, attendance | Working (live-verified; print agent not live-tested). |

## Suggested follow-ups (not done: complex or need credentials)
1. Razorpay order, verify and webhook Edge Functions (idempotent on `payments.razorpay_payment_id`).
2. Sponsors management UI on the existing `sponsors` table (no schema change needed).
3. Campaign form: add a `whatsappTemplate` field. The column already exists.
4. Lead → Registration "mark paid": the server ignores client payment status, so a paid conversion stays Pending until a manual payment is recorded. Prompt for the payment details in the UI.
5. Role-based live tests (Admin, Registration Team, Volunteer, Marketing) with real test accounts.

No SQL migration is required for the fixes above.
