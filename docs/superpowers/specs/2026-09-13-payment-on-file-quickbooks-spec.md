# Payment-On-File + QuickBooks Customer Sync Spec

## Executive Summary

When a new client is booked for their first tutoring session, Kairos needs a payment method captured before/around that booking — either a card or bank account (ACH), entered either by staff over the phone or self-serve via a link sent to the family — and the family needs to exist as a Customer in QuickBooks. This chunk builds the "Connect to QuickBooks" OAuth flow (a hard prerequisite — nothing else here can work without it), QuickBooks Customer creation, and payment-method tokenization/attachment via QuickBooks Payments' own hosted tokenization (card/bank data never touches our servers — only a short-lived, single-use token from Intuit's SDK does). Touches ~10 files, mostly new. The main risk is the OAuth token lifecycle (access tokens expire hourly, refresh tokens in ~100 days) and correctly never persisting raw card/bank data anywhere in our own systems.

**Explicitly out of scope:** actual charging, invoicing, or any billing logic — this chunk only gets a payment method saved on file and a QuickBooks customer created. Per the user: "eventually... but not yet."

---

## Spec

### Feature Description

- Staff already have QuickBooks Payments enabled on their QuickBooks Online account (business verification already done — confirmed by the user).
- An owner-only "Connect to QuickBooks" action in the Admin Panel starts an OAuth authorization-code flow: redirect to Intuit's consent screen → Intuit redirects back with an auth code + realm ID (company ID) → exchange for an access/refresh token pair → store in `secureSettings`.
- When a lead is booked (via either `confirmLeadScheduling` or `markLeadScheduled` — the two existing scheduling paths), the backend automatically:
  1. Ensures a QuickBooks Customer exists for that **family** — one adult can have multiple children, and each should share a single QuickBooks customer and a single payment method, not get a separate one per child. Families are identified by the contact email on the lead (normalized: trimmed, lowercased) — the same durable identity signal already used elsewhere in this app (e.g. Mailchimp sync). The customer is named just the parent's contact name (not tied to any one child's name, since it may cover several).
  2. If this family doesn't already have a completed payment method on file (from an earlier child's booking), sends a payment-method link to the family's email (mirroring the waiver-signing email/link pattern exactly), with a 15-day expiration. If they already have one on file, this step is skipped entirely — no redundant "give us your card" ask for a second/third child.
- The family's link opens a public page (`/add-payment-method?token=...`) that embeds Intuit's Web Payments SDK. They enter a card or bank account; Intuit's own script tokenizes it client-side and hands back a single-use token. That token — never the raw card/bank data — is sent to a new public Cloud Function that attaches it as a payment method on the QuickBooks customer.
- Staff also get a phone-entry option: a staff-only page/modal in TimeKiosk (gated the same way other owner actions are), using the same Web Payments SDK client-side, for entering a card while on the phone with a family. Same tokenize-client-side-then-attach flow, just from an internal page instead of the public link.
- If a family wants to pay a different way, staff can log a free-text note (e.g. "pays by check") instead — no QuickBooks payment method involved, purely informational.
- None of this gates or blocks scheduling — same non-blocking pattern as the existing waiver-signing status. It's a visible status/badge for staff, nothing more.

### Architecture Decisions

- **QuickBooks OAuth tokens live in `secureSettings`**, the same Cloud-Functions-only collection already storing the Resend, Mailchimp, and QuickBooks client credentials. New fields: `quickbooksAccessToken`, `quickbooksRefreshToken`, `quickbooksRealmId`, `quickbooksTokenExpiresAt`.
- **The OAuth callback must be an `onRequest` HTTP function, not `onCall`** — Intuit redirects the user's browser via a GET request with `code`, `realmId`, and `state` query params; there's no way for a callable function to receive that. This is the app's second unauthenticated-by-necessity endpoint (after the waiver-signing pair) — protected by validating the `state` parameter against a value generated and stored (short-lived, in `secureSettings`) when the flow was initiated, closing the CSRF window that a bare authorization-code callback would otherwise have.
- **A token-refresh helper (`getValidQuickbooksAccessToken`)** runs before every QuickBooks API call — checks `quickbooksTokenExpiresAt`, and if still valid, returns the stored access token directly (the fast path, no network call). If expired/near-expiry, it captures the currently-stored `quickbooksRefreshToken` value first, calls Intuit's token-refresh endpoint with it, then persists the new access/refresh token pair **only inside a transaction that re-checks the stored refresh token still matches the captured value** — the exact same pre-read-then-compare-and-swap pattern `sendWaiverEmail` already uses to close its resend race. **Changed based on challenger finding:** the original design had no guard against two near-simultaneous callers both refreshing with the same (about-to-be-rotated) refresh token, which could leave the connection broken until manual reconnection. If the compare-and-swap loses (another caller already refreshed first), this caller discards its own refresh result and re-reads the now-current, already-valid tokens instead of persisting a stale pair — the other caller's successful refresh is still good to use.
- **Families, not students, are the unit for QuickBooks customer + payment method.** **Changed based on user feedback after the plan was first drafted:** one adult can have multiple children, each getting their own `lead`/`student` record under this app's existing dedupe-by-name+DOB model — but they should share exactly one QuickBooks customer and one payment method, not get a separate ask per child. A new locked-down collection, `families/{normalizedEmail}` (Cloud-Functions-only, `allow read, write: if false` — same shape as `studentWaivers`), keyed by the lead's contact email (trimmed, lowercased — a valid Firestore doc ID, since email addresses can't contain "/"), holds `quickbooksCustomerId`, `customerCreationClaimedAt`, `paymentMethodStatus`, `paymentLinkToken`, `paymentLinkTokenExpiresAt`, and `paymentDeclinedNote`. Two different families that happen to share a contact email (a typo, a shared work email) would incorrectly merge under this model — an accepted, low-likelihood risk consistent with how this app already trusts contact email as an identity signal elsewhere (e.g. Mailchimp sync); staff can manually sort out the rare collision.
- **The public payment-method link reuses the exact token model already proven for waiver signing**: a `crypto.randomUUID()` token stored on the **family** doc (`paymentLinkToken`/`paymentLinkTokenExpiresAt`), looked up by exact match, checked for expiry, with the same IP-based rate limiting (`assertPinAttemptsAllowed`/`recordPinAttemptResult`) added to `signWaiverByToken` this session applied here too — this is the app's third and fourth unauthenticated endpoints (`getPaymentLinkContext`, `attachPaymentMethodByToken`), so the same hardening is mandatory, not optional.
- **Card/bank data never reaches our backend in any form.** Both the public link page and the staff phone-entry page load Intuit's Web Payments SDK client-side and call it directly from the browser; our Cloud Functions only ever receive the short-lived, single-use token Intuit's SDK returns — never a card number, CVV, or bank account/routing number. This is a hard constraint, not a preference: violating it puts Kairos in PCI-DSS scope, which this app must never do.
- **Automatic triggering lives in the backend, not the frontend** — the ensure-customer-and-maybe-send-link logic is called from inside both `confirmLeadScheduling` and `markLeadScheduled` (mirroring exactly how `upsertLeadCalendarEvent` is already called from both), as a best-effort step that can't fail the booking action itself. This guarantees it happens regardless of which of the two existing booking UI paths was used, instead of requiring the frontend to remember to trigger it from two different places.
- **No gating.** Booking, scheduling, and session status are completely unaffected by payment-method status, matching the existing waiver-signing precedent exactly.
- **`ensureQuickbooksCustomerForFamily(email)` claims intent before making the external API call**, not just after. **Changed based on challenger finding** (originally scoped to students; the same race applies at the family level after the family-scoping change above): two near-simultaneous bookings for two different children under the same family could both see "no `quickbooksCustomerId` yet" and both create a QuickBooks customer, orphaning a duplicate. The helper: (1) in a transaction, reads the `families/{email}` doc — if `quickbooksCustomerId` already exists, return it immediately; if a `customerCreationClaimedAt` timestamp exists and is less than 30 seconds old, another call is already in flight; otherwise claim it by writing `customerCreationClaimedAt: now`. (2) A caller that finds an in-flight claim polls the doc a few times over ~3 seconds waiting for `quickbooksCustomerId` to appear; if it never does (the other call failed), it clears the stale claim and proceeds to create one itself. This bounds the race to a rare, self-healing worst case (one duplicate customer, requiring manual cleanup in QuickBooks) rather than leaving it unhandled — the same class of accepted, documented tradeoff this app already makes for the waiver double-submit race.
- **The "already has a payment method" check also closes the redundant-ask case.** Before sending a payment link, the backend checks `families/{email}.paymentMethodStatus` — if already `'completed'`, no new link is sent (the existing method already covers this family's new child too). This is the same `families` doc read that customer-creation already does, so no extra lookup is needed.

### Data Model Changes

**`families/{normalizedEmail}`** (new collection, Cloud-Functions-only — `allow read, write: if false`, same shape as `studentWaivers`; doc ID is the lead's contact email, trimmed + lowercased):
- `quickbooksCustomerId`: string | null
- `customerCreationClaimedAt`: ISO string | null (transient claim-then-act marker, cleared once `quickbooksCustomerId` is set)
- `paymentMethodStatus`: `'not_sent' | 'sent' | 'completed' | 'declined_note'`
- `paymentLinkToken`: string | null
- `paymentLinkTokenExpiresAt`: ISO string | null
- `paymentDeclinedNote`: string | null (free text, set when staff logs an alternate payment arrangement)

No new fields on `leads` or `students` — a lead's payment status is looked up via its (normalized) `contactEmail` at render/send time, the same way `getStudentWaiverFlags` already does a batch lookup for waiver badges. This keeps one source of truth per family instead of duplicating status onto every sibling's lead.

**`secureSettings`** (Cloud-Functions-only, already exists) — new fields:
- `quickbooksAccessToken`, `quickbooksRefreshToken`, `quickbooksRealmId`, `quickbooksTokenExpiresAt`
- `quickbooksOAuthState` (short-lived CSRF token, cleared after use)

**`settings`** (public, already exists) — new field:
- `hasQuickbooksConnection`: boolean (distinct from the existing `hasQuickbooksCredentials`, which only means the Client ID/Secret are stored — this means the OAuth handshake has actually completed)

### API Changes

New Cloud Functions in `functions/index.js`:
- `getQuickbooksAuthUrl` (owner-gated, `onCall`) — builds and returns the Intuit consent-screen URL, generating and storing a CSRF `state` value.
- `quickbooksOAuthCallback` (`onRequest`, public — Intuit redirects here) — validates `state`, exchanges the `code` for tokens, stores them, redirects back to the Admin Panel with a success/failure indicator in the query string.
- `getPaymentLinkContext` (public `onCall`, no auth — token is the authorization) — mirrors `getWaiverSigningContext`: looks up the family by `paymentLinkToken`, returns prefill context (contact name, which children this covers) or a status (`not_found`/`expired`/`already_completed`).
- `attachPaymentMethodByToken` (public `onCall`, no auth — token is the authorization) — mirrors `signWaiverByToken`'s structure: re-validates the token/expiry, ensures a QuickBooks customer exists for the family, calls the QuickBooks Payments API to attach the Intuit-issued payment token as a payment method on that customer, marks `paymentMethodStatus: 'completed'` on the family doc.
- `attachPaymentMethodForLead` (owner/staff-gated `onCall`, takes a `leadId` and resolves it to the lead's family via contact email) — the phone-entry equivalent of the above; same underlying attach logic, gated by PIN/session instead of a link token.
- `logAlternatePaymentMethod` (owner-gated `onCall`, takes a `leadId`) — resolves the lead's family via contact email, sets `paymentDeclinedNote` and `paymentMethodStatus: 'declined_note'` on that family doc.
- `getFamilyPaymentStatus` (owner/staff-gated `onCall`, batch — takes a list of contact emails) — mirrors `getStudentWaiverFlags`'s batch-read pattern, returns each family's `paymentMethodStatus` for rendering per-lead badges in `ClientIntake.jsx` without one read per lead.
- Internal (not exported) shared helpers: `getValidQuickbooksAccessToken()` (with the compare-and-swap refresh guard described above), `ensureQuickbooksCustomerForFamily(email)` (with the claim-then-act guard described above), `attachPaymentMethodToQuickbooksCustomer(customerId, intuitToken, type)` — used by both the public and staff-gated attach functions, so the actual QuickBooks API interaction exists in exactly one place.

### UI Changes

- **New public page** `src/pages/AddPaymentMethod.jsx` — mirrors `SignWaiver.jsx`'s structure (loading/not-found/expired/already-completed states, then a form), embeds Intuit's Web Payments SDK via a `<script>` tag, renders its hosted card/bank fields, submits the resulting token to `attachPaymentMethodByToken`.
- **`src/App.jsx`** — add a second public route (`/add-payment-method`) using the same module-level pathname check pattern already used for `/sign-waiver`, so it stays outside the authenticated app shell and the Rules of Hooks stay intact.
- **`src/pages/ClientIntake.jsx`** — add a payment-method status badge to each scheduled lead's card (mirroring the existing waiver badge), a "Resend Payment Link" button, an "Enter Card by Phone" button (opens the new phone-entry modal), and a small "Log Alternate Payment" action for the free-text note.
- **New staff-facing modal/component** for phone entry — same Web Payments SDK embed as the public page, opened from ClientIntake, calls `attachPaymentMethodForLead`.
- **`src/pages/AdminPanel.jsx`** — a "Connect to QuickBooks" button/status area (shows connected/not-connected based on `hasQuickbooksConnection`), calling `getQuickbooksAuthUrl` and navigating to the returned URL.

### Out of Scope

- Actual charging, invoicing, or any billing logic.
- Any UI for viewing/managing a family's saved payment method once attached (beyond the status badge).
- Handling QuickBooks disconnection/revocation flows (if the owner disconnects the app from within QuickBooks itself, this chunk doesn't detect or handle that — a future concern).
- Multiple saved payment methods per customer (only ever one is attached/expected at a time for this chunk).

### Flagged Assumptions

- **Assumption:** The Intuit Web Payments SDK can be embedded on both a public page and an internal staff page without needing a merchant-specific "connected" state beyond the stored OAuth access token (i.e., tokenization itself doesn't require a live user session with Intuit, just a valid app-level connection). **Reasoning:** This matches Intuit's documented SDK design (tokenization is a client-side operation against Intuit's own servers, independent of our OAuth session). **Risk if wrong:** the phone-entry/public-link tokenization step might need a different embed/auth pattern than assumed — would surface immediately during Phase 6 execution's live testing, not something the code-challenger would catch on its own.
- **Assumption:** `confirmLeadScheduling` and `markLeadScheduled` are the only two places a lead transitions to a "booked" state that should trigger the payment link. **Reasoning:** These are the two existing scheduling functions found in the codebase. **Risk if wrong:** a third booking path might exist that wouldn't trigger this — mitigated by the Reuse Finder-equivalent grep during execution confirming this is the complete set.

---

## Reuse Inventory

Existing code that MUST be used — do not recreate:
- `crypto.randomUUID()` token generation pattern — `functions/index.js` (`waiverSignToken` generation in `sendWaiverEmail`)
- `assertPinAttemptsAllowed`/`recordPinAttemptResult` rate-limiting primitive — `functions/index.js` (already reused for the waiver endpoints this session)
- `getSecureSettingsRef()`/`getSettingsRef()` secret-storage split — `functions/index.js`
- `escapeHtml()` — `functions/index.js`, for any user data interpolated into the payment-link email HTML
- `sendEmailViaResend()` — `functions/index.js`, for sending the payment-method link email
- The `/sign-waiver` public-route pattern in `src/App.jsx` — module-level pathname check, no hooks in `App()` itself
- `SignWaiver.jsx`'s loading/not-found/expired/already-done state machine — direct structural template for `AddPaymentMethod.jsx`
- `getAuthorizedOwner`/`getAuthorizedStaff` — for every owner/staff-gated function in this chunk
- The waiver badge/resend-button UI pattern in `ClientIntake.jsx` — direct structural template for the payment-method badge/resend button

---

## Implementation Plan

### Step 1: firestore.rules — lock down the new `families` collection
- **Files:** Modify `firestore.rules`
- **Add:** `match /families/{email} { allow read, write: if false; }`, placed alongside the existing `studentWaivers` block.
- **Watch out:** deploy rules before deploying any function that writes to this collection, or the first live write attempt fails — same ordering this app already follows for `studentWaivers`.

### Step 2: QuickBooks OAuth connect flow
- **Files:** Modify `functions/index.js`
- **Add:** `getQuickbooksAuthUrl` (owner-gated `onCall`), `quickbooksOAuthCallback` (`onRequest`), `getValidQuickbooksAccessToken()` (internal helper with the compare-and-swap refresh guard described in Architecture Decisions)
- **Reuse:** `getSecureSettingsRef()`, `getAuthorizedOwner`, the pre-read-then-compare-and-swap transaction pattern from `sendWaiverEmail`
- **Watch out:** The redirect URI used in the auth URL must EXACTLY match one registered in the Intuit Developer app's "Redirect URIs" list, or the OAuth flow fails outright — confirm the deployed callback URL (`https://us-central1-kairostimetracker.cloudfunctions.net/quickbooksOAuthCallback`) is registered there before testing live.

### Step 3: QuickBooks Customer creation helper
- **Files:** Modify `functions/index.js`
- **Add:** `ensureQuickbooksCustomerForFamily(email)` internal helper — reads `families/{email}` (with the claim-then-act guard described in Architecture Decisions), reuses `quickbooksCustomerId` if already set, otherwise calls QuickBooks's Customer API to create one (DisplayName = the contact's name) and persists the ID.
- **Reuse:** `getValidQuickbooksAccessToken()` from Step 2.
- **Watch out:** QuickBooks's Customer API requires at least a `DisplayName`, and rejects duplicates — since DisplayName is now just the parent's name (not name+student combined), two genuinely different families sharing a common name (e.g. two "John Smith" households) are more likely to collide than under the original per-student naming. On a duplicate-name rejection, retry once with a disambiguating suffix appended (e.g. the contact email), rather than letting it surface as an opaque failure.

### Step 4: Payment-method attach helper + public/staff Cloud Functions
- **Files:** Modify `functions/index.js`
- **Add:** `attachPaymentMethodToQuickbooksCustomer(customerId, intuitToken, type)` internal helper; `getPaymentLinkContext`, `attachPaymentMethodByToken` (public), `attachPaymentMethodForLead` (staff-gated), `logAlternatePaymentMethod` (owner-gated), `getFamilyPaymentStatus` (staff-gated batch read)
- **Reuse:** the exact token-lookup/expiry-check/rate-limit pattern from `getWaiverSigningContext`/`signWaiverByToken`; `getStudentWaiverFlags`'s batch-read shape for `getFamilyPaymentStatus`
- **Watch out:** apply the same IP-based rate limiting and field-length bounds to these new public endpoints that were added to the waiver endpoints this session — do not ship these without it.

### Step 5: Hook automatic customer-creation + link-sending into the two booking paths
- **Files:** Modify `functions/index.js` (`confirmLeadScheduling`, `markLeadScheduled`)
- **Reuse:** the exact best-effort, never-throws call pattern already used for `upsertLeadCalendarEvent` in both functions.
- **Watch out:** this must not throw and must not block the booking action itself if QuickBooks/Resend is unreachable — wrap in try/catch like every other best-effort post-commit step in this file. Must check `families/{email}.paymentMethodStatus` before sending a link — skip the send if already `'completed'` (a sibling's booking already covered it).

### Step 6: Public payment-method page
- **Files:** New `src/pages/AddPaymentMethod.jsx`; modify `src/App.jsx`, new `src/services/paymentMethodService.js`
- **Reuse:** `SignWaiver.jsx`'s structure and state machine directly; the `/sign-waiver` route-splitting pattern in `App.jsx`.
- **Watch out:** the Intuit Web Payments SDK script tag needs to load before the SDK is invoked — mirror how this app already gates on a loading state before rendering the interactive form. The page should make clear this payment method covers all of the family's children, not just the one whose booking triggered the link.

### Step 7: Staff phone-entry UI + ClientIntake wiring
- **Files:** Modify `src/pages/ClientIntake.jsx`; new phone-entry modal component
- **Reuse:** the existing waiver badge/button UI pattern in `ClientIntake.jsx` as the direct template; `getFamilyPaymentStatus` for badge data.
- **Watch out:** the badge/status shown on each lead card reflects the family's shared status, not a per-lead one — two sibling leads should show the same payment badge once either one completes it.

### Step 8: Admin Panel "Connect to QuickBooks" UI
- **Files:** Modify `src/pages/AdminPanel.jsx`
- **Reuse:** existing settings-area button patterns already in this file.

### Final Step: Lint + Build
- Run `npm run lint` (both `src/` and `functions/`) — must pass
- Run `npm run build` — must pass

---

## Quality Criteria

- [ ] No raw card number, CVV, or bank account/routing number is ever sent to, logged by, or stored in any Cloud Function, Firestore document, or client-side state in this app — only Intuit-issued tokens are ever handled.
- [ ] `getPaymentLinkContext` and `attachPaymentMethodByToken` (the new public endpoints) both have IP-based rate limiting and field-length bounds, matching the pattern applied to `getWaiverSigningContext`/`signWaiverByToken` this session.
- [ ] QuickBooks access/refresh tokens are stored only in `secureSettings`, never in the public `settings` doc or any client-readable collection.
- [ ] `quickbooksOAuthCallback`'s `state` parameter is validated against a server-stored value before any token exchange occurs (CSRF protection).
- [ ] The customer-creation/payment-link-sending step in both `confirmLeadScheduling` and `markLeadScheduled` is wrapped in try/catch and cannot fail the booking action itself.
- [ ] `ensureQuickbooksCustomerForFamily` reuses an existing `quickbooksCustomerId` from `families/{email}` rather than creating a duplicate QuickBooks customer on repeated (or concurrent) calls, via the claim-then-act guard described in Architecture Decisions.
- [ ] `quickbooksCustomerId` and `customerCreationClaimedAt` live in the locked-down `families` collection (`allow read, write: if false` in firestore.rules) — never as a field on the open `students`/`leads` collections.
- [ ] A second (or third) child booked under the same contact email reuses the existing family's QuickBooks customer and does NOT trigger a new payment-method link if one is already `'completed'` — verify by booking two leads with the same contact email and confirming only one link is sent.
- [ ] `getValidQuickbooksAccessToken`'s refresh path uses a pre-read-then-compare-and-swap transaction before persisting new tokens, so two near-simultaneous callers can't both refresh with the same rotating refresh token and break the connection.
- [ ] No new helper, utility, or component duplicates functionality that already exists in the codebase — every item from the Reuse Inventory above is imported, not recreated.
- [ ] Every new exported Cloud Function has at least one caller (grep-verifiable) — no dead code shipped.
- [ ] Booking/scheduling flows are completely unaffected by payment-method status — no gating logic added anywhere.
- [ ] The public `/add-payment-method` route is reachable with zero authenticated-app hooks running, matching the `/sign-waiver` route-splitting pattern (verifiable via `src/App.jsx`'s structure).
