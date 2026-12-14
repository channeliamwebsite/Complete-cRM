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
