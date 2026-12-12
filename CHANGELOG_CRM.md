# Channeliam Event CRM: Change Log (audit and remediation)

The existing UI, layout, components and working features were kept. This changelog lists every modified or new file.
Findings are in `CRM_AUDIT.md`; configuration steps are in `DEPLOYMENT.md`.

## Supabase migration (2026-12-12)

Firebase was replaced by Supabase as the only backend. The UI and business rules are unchanged.

**New**
- `supabase/migrations/20261212000001_schema.sql`: tables (including Sponsors), constraints, duplicate-protection indexes and workspace stamping triggers.
- `supabase/migrations/20261212000002_rls.sql`: RLS for every table, role and workspace helpers, and column-level grants on registrations.
- `supabase/migrations/20261212000003_rpc.sql`: registration, status, ticket, check-in, badge-print and payment RPCs; the website registration RPC; the rate limiter; and the campaign trigger.
- `supabase/migrations/20261212000004_jobs.sql`: `pg_net` message dispatch, `pg_cron` retry and reminder jobs, and seed data.
- `supabase/functions/`: `staff-api`, `website-registration`, `send-message`, `whatsapp-webhook`, `resend-webhook` and `_shared/util.ts`. Also `supabase/config.toml`, `supabase/functions/.env.example` and `supabase/.gitignore`.
- `src/lib/backend.ts`: Supabase client, backend mode and snake_case/camelCase mapping.
- `src/services/supabaseStore.ts`: paged load, Realtime sync, and writes that send only the changed fields.

**Changed**
- `authService.ts`: Supabase Auth, the staff profile gate, and invite/recovery password setup.
- `App.tsx` and `LoginScreen.tsx`: new `SetPasswordScreen`.
- `backendGateway.ts`: Postgres RPCs and `staff-api`.
- `persistenceAdapter.ts`: uses the Supabase store.
- `campaignService`, `registrationService`, `ticketService`: `isServerMode`.
- UI text: AppShell, IntegrationsPage, TeamPage, SettingsPage.
- `integrationService`, `seedData`, `types/crm.ts`: the `supabase` integration.
- `vite.config.ts`, `tsconfig.json`, `.env.example`, `DEPLOYMENT.md`.
- `package.json`: added `@supabase/supabase-js`.

**Removed after live validation (2026-12-12)**
- `functions/`, `firebase.json`, `.firebaserc.example`, `firestore.rules`, `firestore.indexes.json`, `storage.rules`, the Firebase debug logs, `src/lib/firebase.ts`, `src/services/firestoreStore.ts`, and the `firebase` npm package.
- The backup is `../firebase-backup-2026-12-12.zip`.
- Also added `supabase/migrations/20261212000005_grants.sql` (explicit table grants). The sign-in screen now explains a refused staff profile.

**Deferred**
- Razorpay order, verify and webhook Edge Functions.
- Google Sheets sync.

**Final build status (2026-12-12)**
- `npm install`: OK
- `npm run lint` (tsc --noEmit): 0 errors
- `npm run build` (Vite): OK, no warnings
- `functions/ npm run build` (tsc): 0 errors

---

## Phase 1: Audit, dependencies and build
- **Changed:** fixed the `npm install` ERESOLVE failure by removing unused deps (`@google/genai`, `express`, `dotenv`, `esbuild`, `tsx`, `@types/express`) and the stale `bun.lock`, and added `firebase`.
  Also fixed the `__dirname` warning in `vite.config.ts` and split the vendor chunks (firebase, pdf and vendor).
- **Files:** `package.json`, `package-lock.json`, `vite.config.ts`, `CRM_AUDIT.md` (new), `.claude/launch.json` (new).
- **Tests:** install, lint and build.

## Phase 2: Firebase architecture, authentication and roles
- **Changed:**
  - Added the Firebase client (Auth, Firestore, Functions), switched by `VITE_BACKEND_MODE`. `FirestoreMirrorStore` keeps the existing store API so pages are unchanged.
  - Trusted operations go through `backendGateway` (Cloud Functions callables).
  - Removed the auto-login and the prefilled demo password. Added real sign-in, password reset and a "checking sign-in" state.
  - Added `manage_workspaces`, `manual_check_in` and `reprint_badges` permissions. Permissions are enforced again server-side in every function and in `firestore.rules`.
  - Production starts with empty data; demo seed data exists only in local preview, which a banner marks.
- **Files:** `src/lib/firebase.ts` (new), `src/services/firestoreStore.ts` (new), `src/services/backendGateway.ts` (new), `src/services/persistenceAdapter.ts`, `src/services/authService.ts`, `src/App.tsx`, `src/components/auth/LoginScreen.tsx`, `src/components/layout/AppShell.tsx`, `src/types/crm.ts`, `.env.example`, `metadata.json`.
- **Tests:** sign-out followed by a reload shows the login screen (no auto-login); an empty login is blocked by validation; the Scanner Volunteer role sees only Attendees and QR Scanner.

## Phase 3: Website registration and CRM sync
- **Changed:**
  - New `websiteRegistration` endpoint: HMAC-signed with a timestamp (5-minute window), rate-limited, input validated, and price set on the server.
  - Duplicate protection through `registrationKeys` (event + email) in a transaction. Sequential registration numbers come from a counter document. The contact is created and linked.
  - The admin form uses the `adminCreateRegistration` callable. Status changes (approve/reject/cancel/soft-delete) use `setRegistrationStatus`.
  - CSV import validates email and drops in-file duplicates.
- **Files:** `functions/src/registrations.ts`, `functions/src/shared.ts`, `functions/src/config.ts`, `src/services/registrationService.ts`, `src/services/leadService.ts`, `src/components/modules/RegistrationsPage.tsx`, `src/components/modules/LeadsPage.tsx`.
- **Tests:** functions compile. Needs a deployed project and the website secret to test end to end.

## Phase 4: Payments (Razorpay)
- **Changed:**
  - Removed the fake client-side "webhook verification".
  - Server creates the order; `verifyRazorpayPayment` checks the signature **and** re-fetches the payment from Razorpay. `razorpayWebhook` checks the signature over the raw body.
  - Processing is idempotent (`payments/rzp_{paymentId}`, `webhookEvents`), and the order and amount must match.
  - Manual payments can't be marked as "Razorpay Paid", and approving a registration no longer marks it paid.
- **Files:** `functions/src/payments.ts`, `src/services/paymentService.ts`, `src/components/modules/PaymentsPage.tsx`.
- **Tests:** compile. Needs Razorpay test keys for an end-to-end test.

## Phase 5: QR ticket generation
- **Changed:**
  - The token is `CQ1.` followed by 128 random bits (crypto RNG) and contains no personal data. The server stores only `sha256(token)`.
  - Tickets are issued only for Confirmed registrations that are Paid, Complimentary or free.
  - Regenerating a ticket revokes the old one. Viewing a ticket no longer silently issues one.
- **Files:** `functions/src/tickets.ts`, `src/services/ticketService.ts`, `src/components/tickets/DigitalTicketModal.tsx`.

## Phase 6: WhatsApp and email delivery
- **Changed:**
  - A queue (`messages`) with idempotent IDs feeds the `sendQueuedMessage` trigger: Resend email with the QR inline, and WhatsApp Cloud API approved templates with the QR as the image header.
  - Status is *Sent* only once the provider returns a message ID. *Delivered* and *Failed* come only from signature-verified provider webhooks.
  - Daily reminders; campaigns are queued server-side (`processCampaign`).
  - Local preview never reports "Sent".
- **Files:** `functions/src/notifications.ts`, `functions/src/campaigns.ts`, `src/services/campaignService.ts`, `src/services/integrationService.ts`, `src/components/modules/IntegrationsPage.tsx`.

## Phase 7: QR scanning and attendance
- **Changed:**
  - `checkInTicket` validates in a Firestore transaction. Attendance doc ID = registration ID, which gives atomic duplicate protection across all scanners.
  - Checks cover revoked tickets, replaced tickets, wrong event, cancelled registrations and unpaid registrations.
  - Typed registration numbers need `manual_check_in`.
  - Scanner rewrite: rear camera by default, throttled decoding, in-flight lock, 3-second same-code debounce, gate/event selector, station ID on every record, and a richer result card.
- **Files:** `functions/src/checkin.ts`, `src/services/attendanceService.ts`, `src/components/modules/QrScannerPage.tsx`, `src/components/modules/AttendeesPage.tsx`.
- **Tests (preview):** a valid scan shows APPROVED with the VIP gold chip; a duplicate shows ALREADY CHECKED IN with the original time and staff; an invalid QR shows INVALID TICKET; a volunteer typing a registration number is refused.

## Phase 8: Category identification and badge printing
- **Changed:**
  - Category config is central: Delegate Blue, Media Red, Student Green, Speaker Purple, VIP Gold, Sponsor Orange, Organiser Dark Navy, Volunteer Teal. Categories are read from the registration, never selected by hand.
  - The badge PDF uses the category colour and offers A6, 4×6 and CR80 sizes.
  - Auto-print on scan. The print status is reported honestly: *Sent to Print Dialog* for browser printing, *Printed* or *Failed* through the local agent.
  - Reprints need permission and a reason; every print is logged (`recordBadgePrint`).
  - Per-device Print Station settings.
- **Files:** `src/config/categories.ts` (new), `src/services/badgeService.ts`, `src/services/printService.ts` (new), `src/components/modules/BadgesPage.tsx`, `print-agent/` (new: `agent.js`, `package.json`, `README.md`).
- **Tests:**
  - Preview scan printed through the browser dialog, and the Authorised Reprint button appeared.
  - Print agent: no token → 401; `/health` lists the OS printers; a non-PDF body → 400.

## Phase 9: Workspaces, Sponsors, Speakers and staff
- **Changed:**
  - Four workspaces (ShePower, Channeliam, I Am Entrepreneur, JKG). Events belong to a workspace, and all data is scoped to it.
  - Super Admin sees everything; other staff see only their assigned workspaces. Firestore queries are workspace-filtered and the rules enforce it.
  - New Workspaces, Sponsors and Speakers pages, with search, filters and CSV export.
  - Team: staff accounts are created server-side (`upsertStaffUser`) with a password-setup link, and are deactivated rather than deleted.
  - Events: workspace selection, plus code, date and uniqueness validation.
- **Files:** `src/services/workspaceScope.ts` (new), `src/hooks/useCrmStore.ts`, `src/components/modules/WorkspacesPage.tsx` (new), `src/components/modules/CategoryDirectoryPage.tsx` (new), `src/components/modules/TeamPage.tsx`, `src/components/modules/EventsPage.tsx`, `src/services/teamService.ts`, `src/services/seedData.ts`, `functions/src/team.ts`.
- **Tests:**
  - The Workspaces page shows correct counts.
  - Opening a workspace updates the header selector and filters the events.
  - The Sponsors page lists Sponsor registrations.
  - Found and fixed during testing: the selector didn't follow a workspace opened from its card, and the card counts dropped to 0 once a workspace was selected.

## Phase 10: Reports, security rules and deployment
- **Changed:**
  - Category-wise attendance on the Overview page and in the analytics report.
  - `checkIntegrations` marks a provider *Connected* only after a live API call succeeds; the local preview can at most show "configured (unverified)".
  - Firestore rules: server-only collections; registration protected fields are blocked; activities are create-only; workspace membership is required.
  - Storage rules, indexes, `firebase.json` with hosting security headers, and the deployment guide.
- **Files:** `src/services/analyticsService.ts`, `src/components/modules/OverviewPage.tsx`, `functions/src/team.ts`, `functions/src/index.ts`, `functions/package.json`, `functions/tsconfig.json`, `functions/.gitignore`, `firestore.rules`, `storage.rules`, `firestore.indexes.json`, `firebase.json`, `.firebaserc.example`, `DEPLOYMENT.md`, `CHANGELOG_CRM.md`.

---

## Requires external credentials or configuration
See `DEPLOYMENT.md §1`. In short:
- Firebase project (Blaze plan) and web config.
- Website HMAC secret.
- Razorpay keys and webhook secret.
- Resend key, verified domain and webhook secret.
- WhatsApp token, phone ID, app secret, verify token and **approved** templates.
- First Super Admin document.
- SumatraPDF on Windows print stations, if you use the print agent.

## Not verified here
- No deployed Firebase project was available, so Cloud Functions, rules and provider calls were type-checked but not run against live services or emulators.
- Camera scanning on a physical phone was not tested; the decoder path was exercised through the preview test scans.
