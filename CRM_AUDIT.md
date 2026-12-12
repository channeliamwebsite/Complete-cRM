# Channeliam Event CRM — Audit (2026-12-12)

Audit of the Google AI Studio export ("ShePower 360") before remediation. Section 9 records what was changed afterwards.

## 1. Architecture as found

| Layer | Finding |
|---|---|
| Stack | React 19 + Vite 8 + Tailwind 4 SPA, TypeScript (tsc 7). No router: module switching via `activeModule` state in `App.tsx`. |
| Data | **Entire database lives in `localStorage`** (`shepower360_crm_db_v1`) through `LocalReactiveStore` in `src/services/persistenceAdapter.ts`. Every browser has its own copy; nothing is shared between devices. |
| Seed / mock data | `src/services/seedData.ts` (1,430 lines) seeds 5 users, 4 events, leads, contacts, registrations, tickets, payments, campaigns. Loaded automatically on first visit. |
| Backend | **None.** No server, no Firebase, no Cloud Functions. `express`, `dotenv`, `@google/genai` were declared but never imported. |
| Services | Good separation already: `src/services/*Service.ts` hold all data operations; UI pages call services, not storage. This made remediation possible without rewriting pages. |
| Types | `src/types/crm.ts` — complete, well-typed domain model. |

### Pages / modules (all reachable from the sidebar in `AppShell.tsx`)
Overview, Events, Registrations, Leads, Contacts, Attendees, QR Scanner, Badge Management, Campaigns, Communications, Payments, Analytics, Integrations, Team, Settings.
Missing from the brief: **Workspaces, Sponsors, Speakers** (no pages existed).

All 127 `<button>` elements have handlers — there were no literally dead buttons. The problems are that many handlers only mutate local state while presenting the result as real.

## 2. Build status as found

| Check | Result |
|---|---|
| `npm install` | **FAILED** — `ERESOLVE`: devDependency `esbuild@^0.25` conflicts with Vite 8's peer `esbuild@^0.27 \|\| ^0.28`. |
| `npm run lint` (`tsc --noEmit`) | Could not run (no `node_modules`). After fixing install: passes, 0 errors. |
| `npm run build` | Passes after fixing install. Warnings: `__dirname` in `vite.config.ts`, 1.09 MB main chunk. |
| Runtime | App loads with no console errors. |

## 3. Critical security findings

1. **No real authentication.** `authService.getCurrentUser()` silently signs every new visitor in as the first Super Admin. Passwords are stored and compared in plaintext in localStorage (`passwordHashOrPin: 'shepower2027'` etc.).
2. **"Switch Role Preview"** in the profile menu lets any user become any other user (including Super Admin) with one click.
3. **All permission checks are client-side only** (`authService.assertPermission`). Anyone can edit localStorage or call services from DevTools.
4. **QR tokens use `Math.random()`** (`ticketService.generateOpaqueToken`): 8 chars from a 32-char alphabet, predictable PRNG, prefixed with the event code. Not cryptographically secure.
5. **Registration IDs generated in the browser** (`max(existing)+1`) — two devices will issue the same number.
6. **Payment "verification" is fake.** `paymentService.verifyRazorpayWebhookPayload` never checks the HMAC; it only checks that the Razorpay integration record says `connected`, then marks the registration Paid.
7. **Integrations report "connected" without contacting the provider.** `integrationService.verifyConnection` only checks field formats (e.g. key starts with `rzp_`), then sets `status: 'connected'`. Ticket dispatch then reports messages as **"Sent"** when nothing was sent.
8. **"WordPress webhook"** is a form inside the CRM that calls `registrationService.create` in the browser — there is no endpoint a website could call.
9. **Duplicate check-in protection is not atomic.** It reads localStorage and writes back; two scanners (two devices) each have their own data and would both admit the same ticket.
10. Secret-looking fields (webhook secrets, token references) are saved in localStorage.

## 4. Functional gaps against the brief

| Requirement | As found |
|---|---|
| Website registration → CRM | Not possible (no API). |
| Razorpay | No order creation, no signature check, no webhook, no idempotency. |
| QR ticket | Generated client-side; PDF download works; one active ticket per registration is enforced locally only. |
| Email / WhatsApp | No provider calls. Messages written to a local "outbox" and falsely marked Sent when integration says connected. |
| QR scanner | **Good UI already**: `getUserMedia` + `jsQR`, device picker, image upload, USB-scanner text input, manual search. Validation is local only. |
| Badge after scan | **Not triggered.** Scanner never generates or prints a badge. Badges are only produced manually from Badge Management as a PDF download. |
| Printing | No print path at all — only `jsPDF.save()` downloads. "Mark printed" just writes a log. No printer/station configuration. |
| Categories | `Student` missing; `Partner` present (not in brief). Badge colours do not match the brief (Delegate is navy/blue-ish, Media magenta, etc.). Colours hard-coded in seed data. |
| Attendance | Records name, time, staff, method. No device id, no badge print status. |
| Multi-workspace | Not present. No workspace concept on any record. |
| Audit log | `activities` collection exists, client-side only. |
| Rate limiting / input validation | Form-level validation only; no server validation. |

## 5. Dashboard calculations
`analyticsService.getOverviewMetrics` computes from the local store correctly (registrations, confirmed, checked-in, revenue from `Paid` payments). Figures are correct for the data they see — but only for the local browser's copy.

## 6. Other issues
* `package.json` name `react-example`; `clean` script uses `rm -rf` (fails on Windows cmd).
* `metadata.json` claims a server-side Gemini capability that does not exist.
* Scanner page shows "Simulate scan" shortcuts that would be confusing in production.
* `EventsPage` generates event codes with `Math.random()`.

## 7. Remediation plan (as executed)
1. Fix install/build; remove unused dependencies.
2. Real login: Firebase Auth when configured; local preview requires sign-in, no auto-login, role switcher limited to preview mode.
3. Firebase layer: `src/lib/firebase.ts` (env-only config), Firestore-backed store that mirrors collections into the existing reactive store so pages keep working unchanged.
4. Cloud Functions (`functions/`) own everything that must be trusted: website registration webhook, Razorpay order/verify/webhook, ticket issuance, notifications, atomic check-in, badge print/reprint recording, audit log.
5. `firestore.rules` / `storage.rules` enforce workspace isolation and roles server-side; tickets, attendance, payments, badge logs and notifications are read-only to clients.
6. Scanner → automatic category badge → print station (browser print dialog by default, optional local print agent for silent printing).
7. Category + colour configuration centralised; `Student` added.
8. Workspaces, Sponsors and Speakers pages.

## 8. Needs external configuration (cannot be done from code)
See `DEPLOYMENT.md`. In short: a Firebase project (Blaze plan for Functions), Razorpay key id/secret + webhook secret, Resend API key + verified sender domain, Meta WhatsApp Cloud API token, phone number id and **approved templates**, a shared website webhook secret, and a badge printer + (optionally) the local print agent on the registration-desk laptop.

## 9. Changes made
See `CHANGELOG_CRM.md` for the per-phase list of modified files, tests run and build status.
