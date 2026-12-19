# Branded Transactional Emails Spec

## Executive Summary

Every email TimeKiosk sends — the waiver-signing request, payment-method link, session confirmations, reminders, cancellations, and two billing/payroll reports — currently renders as bare, unstyled HTML with no logo and no brand color. This adds one shared "branded email shell" (Kairos logo, brand green `#4e6b35`, a business footer) inside `functions/index.js` and routes all ~12 of its inline transactional email templates through it, with two tiers (full branding with footer for family-facing emails, lighter logo-only branding for staff/tutor emails) and a styled button for the two emails whose whole purpose is a single link. Separately, two existing client-side report-email builders get their blue theme swapped to the brand green and the logo added, without being folded into the new shared shell — they're already differently structured. Touches one large file (`functions/index.js`) plus two smaller service files and one new static asset; the main risk is a real, currently-open PR (#21) editing several of the same call sites to add delivery-verification, which will need a straightforward but real merge/rebase reconciliation.

---

## Spec

### Feature Description

Recipients of any TimeKiosk system email should immediately recognize it as coming from Kairos Learning Solutions: a green-accented header with the Kairos logo at the top, consistent typography, and — for family-facing emails — a footer with the business name, address, phone, and email. Emails whose entire point is a link (complete your waiver, add a payment method) get an actual styled button instead of a bare text link. Staff- and tutor-facing notifications get a lighter version (logo only, no footer) since they're internal, not a first impression. The two existing weekly report emails (customer billing, payroll/timesheet) keep their own richer layout but switch from generic blue to the brand green and gain the logo.

### Architecture Decisions

- **One new helper in `functions/index.js`, not a separate file.** The codebase has no `CLAUDE.md` and no existing email-template module; every Cloud Function and helper already lives in this one file (confirmed by the architecture scout — nearest precedent is `APP_BASE_URL`/`CALENDAR_COLORS` constants near the top of the file, and the `escapeHtml` helper at line ~3300). A new `functions/emailTemplates.js` would be the only split-out file in an otherwise monolithic backend, for no functional benefit.
- **A `variant` parameter (`'full'` | `'lighter'`), not two separate functions.** Both variants share the same header/logo/color logic; only the footer block differs. One function with a flag avoids duplicating the header/footer markup twice.
- **CTA button is opt-in per call, not automatic.** Only 2 of the 12 templates (payment-method link, waiver-signing link) have a single actionable link as their whole purpose; the rest are informational. The helper accepts an optional `{ ctaText, ctaUrl }` pair — when absent, no button renders.
- **Report emails (`customerEmailService.js`, `resendService.js`) are re-themed in place, not merged into the new shared shell.** They already have their own `<style>` block with tables and multiple color-coded sections (summary/employee/warning) that don't map cleanly onto the simpler transactional-email shell. Swapping their `#2563eb` → `#4e6b35` and adding the logo to their existing `.header` div achieves the same "looks like Kairos" outcome without restructuring code that isn't broken.
- **Footer contact info is hardcoded as new constants, not new settings fields.** Confirmed via the reuse finder that no `businessPhone`/`businessAddress`/`businessName` field exists anywhere in the settings doc today — only `ownerEmail`/`leadNotifyEmail`. Adding settings fields + an admin UI to edit them is out of scope for "make the email look branded"; the footer values come directly from the reference marketing email the user provided.
- **Logo needs a real copy in `public/`, sourced from `functions/assets/kairos-logo.png`, not `src/assets/kairos-logo.png`.** **Changed based on challenger finding:** the plan originally cited `src/assets/kairos-logo.png` (1000×301px, 1.2MB, Vite-hashed and unusable in an email) as the only logo asset. The challenger found `functions/assets/kairos-logo.png` already exists — already unhashed, already 400×120px, 42KB, and already the canonical logo the backend embeds into waiver PDFs (`functions/waiverPdfTemplates.js:11`, `KAIROS_LOGO_PATH`). It's the right size for an email header and already trusted for this exact kind of branding use case, so `public/kairos-logo.png` should be copied from there instead. `firebase.json`'s hosting config serves Vite's `dist/` output, and Vite copies `public/*` into `dist/` verbatim at build time, so the copy is served at a fixed `${APP_BASE_URL}/kairos-logo.png` after any deploy.

### Data Model Changes

None. No Firestore schema changes.

### API Changes

None. No new Cloud Functions, no changed function signatures (aside from the internal `htmlBody` value each existing call site passes — the callable's own request/response shape is unchanged).

### UI Changes

None in the React app itself — this is entirely email-HTML and one new static asset (`public/kairos-logo.png`).

### Out of Scope

- Unsubscribe / email-preferences links (explicitly excluded — these are transactional emails, not a marketing list).
- Adding a signing link to the two reminder emails that currently lack one (`sendLeadWaiverReminders`, `sendConfirmedSessionEscalation`) — they say "reply or call us back" today with no link at all. Branding the existing content is in scope; changing what the email actually says/does is not.
- New Firestore settings fields for business phone/address/name (see Architecture Decisions) — hardcoded constants only.
- Any change to `sendEmailViaResend` itself (validation, attachment handling, Resend API call) beyond what it already does.
- Folding the two report emails into the new shared shell — they stay structurally separate, only re-themed.
- PR #21's delivery-verification work — untouched, but see Research Discoveries below for the overlap.

### Flagged Assumptions

- **Assumption:** The template helper is kept in `functions/index.js` rather than split into a new file.
  **Reasoning:** User's answer to this specific question was a bare "yes" to a two-option question ("same file, or separate module?") where "same file" was the first/simpler option offered, and it matches the codebase's existing all-in-one-file convention.
  **Risk if wrong:** Low — moving the helper into its own file later is a mechanical refactor (extract function + `require`), not a design change.

- **Assumption:** The footer sign-off email is `operations@kairoslearningsolutions.com` and phone is `(831) 500-2520`, taken directly from the reference marketing email screenshot.
  **Reasoning:** No such fields exist in the app's settings today (see Reuse Finder); the screenshot is the only concrete source of truth provided.
  **Risk if wrong:** Low-cost to fix — these become named constants at the top of `functions/index.js`, a one-line change each if the real values differ.

- **Assumption:** "Identical" for the signed-waiver-PDF confirmation email (family + owner copies) means both get the **full** branding variant (not lighter), since the shared `emailBody` variable already produces one HTML string used for both sends.
  **Reasoning:** The user's answer was specifically "identical" in response to "any reason to differentiate those two copies" — read as "keep them the same as each other," not as a statement about which variant tier they use.
  **Risk if wrong:** If the owner copy was actually meant to be lighter, this would require splitting the shared `emailBody` into two variant calls — a small, localized change (lines 4534/4542).

### Research Discoveries

- **Discovery:** PR #21 (`claude/delivery-status-verification-865c66`, currently OPEN, unmerged) modifies `sendEmailViaResend`'s call sites at 4+ of the same locations this feature touches (`sendPaymentMethodLinkEmail`, `sendWaiverEmail`, `confirmLeadScheduling`'s client email, `sendReportEmail`) — adding a `verifyDelivery: true` parameter and, for `confirmLeadScheduling`, restructuring the send into a try/catch with rollback.
  **Impact:** This plan's edits to those same call sites' `sendEmailViaResend({...})` object literals will produce real (but mechanical, not semantic) merge conflicts with PR #21 whichever one merges second — both add a new line/field to the same call, they don't fight over the same line's meaning. Recommend: proceed with this plan now on the current worktree branch; if PR #21 merges first, rebase and keep both changes (`htmlBody: buildBrandedEmailHtml(...)` alongside `verifyDelivery: true`) rather than picking one side.

- **Discovery:** The literal wrapper string `<html><body style="font-family: Arial, sans-serif; color:#333; line-height:1.6;">` is byte-identical across 9 distinct source locations, covering 11 of the file's 12 `sendEmailViaResend` calls (two locations are reused twice each: `emailBody` at lines 4534/4542, and `cancelHtmlBody(label)` at lines 5144/5158). **Changed based on challenger finding:** the spec originally said these 9 locations covered "all 12" calls — the 12th call, at line 1096 (`exports.sendReportEmail`), is a generic passthrough with no hardcoded template of its own; it takes `htmlBody` straight from `request.data`, sent by the two client-side report builders. It was never missing from the plan's actual work (Steps 4-5 already handle it by re-theming those client builders directly) — only the "9 locations = 12 sends" phrasing was inaccurate.
  **Impact:** Confirms a safe, mechanical migration for the 11 backend-templated calls — each of the 9 locations gets one edit. The 12th call (`sendReportEmail`) is correctly out of Step 3's scope and handled entirely by Steps 4-5 instead; see corrected Quality Criteria below.

- **Discovery:** `customerEmailService.js` and `resendService.js` are each imported well beyond just the billing/payroll report screens (`App.jsx`, `CustomerBilling.jsx`, `AdminPanel.jsx`, `authService.js`).
  **Impact:** No functional risk — only their email-HTML-building sections are touched — but confirms these aren't isolated/dead files, so the color/logo change is genuinely user-facing on every report send, not a rarely-hit code path.

---

## Reuse Inventory (from Reuse Finder)

Existing code that MUST be used — do not recreate:
- `sendEmailViaResend`: `functions/index.js:1016` — the only path emails go out through; the new helper only changes what gets passed as `htmlBody`, never this function itself.
- `escapeHtml(value)`: `functions/index.js:~3300` — already used at every call site to escape interpolated user data (names, phone numbers, etc.); the new shell helper must not re-implement escaping, and any static footer text (business name/address/phone) is a safe hardcoded constant that doesn't need it.
- `APP_BASE_URL`: `functions/index.js:46` (`'https://kairostimetracker.web.app'`) — reuse this exact constant to build the absolute logo URL (`${APP_BASE_URL}/kairos-logo.png`) rather than hardcoding the domain again.
- `functions/assets/kairos-logo.png` — **changed based on challenger finding** (see Architecture Decisions): already unhashed, already correctly sized (400×120px, 42KB) for an email header, and already the canonical asset `functions/waiverPdfTemplates.js:11` embeds into waiver PDFs. Copy this into `public/kairos-logo.png`; do not use `src/assets/kairos-logo.png` (1000×301px, 1.2MB, sized for the app UI, not email) and do not regenerate or re-export the logo.

Existing code that CAN be extended:
- `src/services/customerEmailService.js:~145-199` (`htmlBody` template literal + `<style>` block) — swap `background-color: #2563eb` (2 occurrences: `.header`, `th`) to `#4e6b35`, add an `<img>` logo tag inside the existing `.header` div.
- `src/services/resendService.js:~164-210` (mirrors the above at the same relative offsets) — identical treatment.

---

## Implementation Plan

### Step 1: Add the logo asset and brand constants
- **Files:** `public/kairos-logo.png` (new, copied from `functions/assets/kairos-logo.png` — **changed based on challenger finding**, see Architecture Decisions), `functions/index.js` (add constants near `APP_BASE_URL` at line 46)
- **Modify details:** Add `EMAIL_BRAND_COLOR = '#4e6b35'`, `EMAIL_LOGO_URL = \`${APP_BASE_URL}/kairos-logo.png\``, `EMAIL_BUSINESS_NAME = 'Kairos Learning Solutions'`, `EMAIL_FOOTER_ADDRESS = '836 S Main St, Salinas, CA 93901'`, `EMAIL_FOOTER_PHONE = '(831) 500-2520'`, `EMAIL_FOOTER_CONTACT_EMAIL = 'operations@kairoslearningsolutions.com'`.
- **Reuse:** `APP_BASE_URL` (line 46) for the logo URL; `functions/assets/kairos-logo.png` as the copy source (already correctly sized, already canonical — do not use `src/assets/kairos-logo.png`).
- **Watch out:** Copy the actual PNG bytes (`cp functions/assets/kairos-logo.png public/kairos-logo.png`) — not `src/assets/kairos-logo.png`, which is 28x larger and sized for the app UI, not an email header.

### Step 2: Add `buildBrandedEmailHtml()` helper
- **Files:** `functions/index.js` (new function, placed immediately before `sendEmailViaResend` at line 1016)
- **Modify details:** Signature: `buildBrandedEmailHtml({ bodyHtml, variant = 'full', ctaText, ctaUrl })`. Renders: a table/div-based email-safe layout with the logo (`<img src={EMAIL_LOGO_URL}>`) at top inside a green-accented header, `bodyHtml` inserted as-is (callers already escape their own dynamic values before building it), an optional styled green button (rounded, `background-color: ${EMAIL_BRAND_COLOR}`) when `ctaText`/`ctaUrl` are both provided, and — only when `variant === 'full'` — a footer with `EMAIL_BUSINESS_NAME`, `EMAIL_FOOTER_ADDRESS`, `EMAIL_FOOTER_PHONE`, `EMAIL_FOOTER_CONTACT_EMAIL`. No unsubscribe/preferences link, ever.
- **Reuse:** The constants from Step 1.
- **Watch out:** Keep markup email-client-safe — inline styles only (no `<style>` block, since many email clients strip `<head>` styles), table-based layout is safer than flexbox/grid for Outlook compatibility.

### Step 3: Migrate the 9 template locations covering all 12 call sites
- **Files:** `functions/index.js`
- **Modify details:** Replace the literal `<html><body style="font-family: Arial, sans-serif; color:#333; line-height:1.6;">...</body></html>` wrapper at each of the 9 locations with a call to `buildBrandedEmailHtml(...)`, keeping each location's existing inner content (including the amber "changed notice" block inside `confirmLeadScheduling` at ~line 4788, which must survive unchanged as part of `bodyHtml`) and its existing `escapeHtml()` usage untouched:
  - Line ~3197 (`sendPaymentMethodLinkEmail`, family) — **full** variant, CTA button (`ctaText: 'Add Payment Method'`, `ctaUrl: link`) instead of the current plain `<a>`.
  - Line ~4264 (waiver-request email inside `sendWaiverEmail`) — **full** variant, CTA button (`ctaText: 'Complete Your Waiver'`, `ctaUrl: signingUrl`) instead of the current plain `<a>`.
  - Line ~4527 (`emailBody`, shared by the two signed-waiver-PDF confirmation sends at 4534 family / 4542 owner) — **full** variant, no button (informational, PDFs attached).
  - Line ~4682 (`markLeadScheduled` notify, owner/staff) — **lighter** variant, no button.
  - Line ~4794 (`confirmLeadScheduling`, family) — **full** variant, no button; preserve the amber changed-notice block as part of `bodyHtml`.
  - Line ~4824 (`confirmLeadScheduling`, tutor) — **lighter** variant, no button.
  - Line ~5003 (`sendLeadWaiverReminders`) — **full** variant, no button (no link exists in current copy — out of scope to add one).
  - Line ~5093 (`sendConfirmedSessionEscalation` reminder) — **full** variant, no button.
  - Line ~5127 (`cancelHtmlBody(recipientLabel)`, shared by client at 5144 **full**, tutor at 5158 **lighter**) — parameterize the variant through the existing function's argument.
- **Reuse:** `buildBrandedEmailHtml` from Step 2; each location's existing `escapeHtml()` calls stay exactly as they are today.
- **Watch out:** PR #21 (open) touches the call sites at 3197/4264/4794/1096 to add `verifyDelivery: true` — if it merges before this work, rebase and keep both the new `htmlBody:` value and `verifyDelivery: true` in the same object literal, don't let one clobber the other.

### Step 4: Re-theme `customerEmailService.js`'s report email
- **Files:** `src/services/customerEmailService.js`
- **Modify details:** In the `htmlBody` template literal (~lines 145-199), change both `background-color: #2563eb` occurrences (`.header`, `th`) to `#4e6b35`. Add an `<img src="https://kairostimetracker.web.app/kairos-logo.png" alt="Kairos Learning Solutions" style="height:40px;">` inside the existing `<div class="header">`, above the `<h1>`.
- **Reuse:** Same hosted logo URL as the backend (hardcode the absolute URL here since this is a separate client-side file with no access to the `functions/index.js` constants).
- **Watch out:** This file is imported by `CustomerBilling.jsx`/`App.jsx`/`authService.js` — confirm no other code reads the `#2563eb` string itself (e.g., a test asserting on it) before removing it; the reuse finder found no such test, but re-check with `grep -rn "2563eb" e2e/` before editing.

### Step 5: Re-theme `resendService.js`'s report email
- **Files:** `src/services/resendService.js`
- **Modify details:** Identical treatment to Step 4, same line offsets (~164-210).
- **Reuse:** Same as Step 4.
- **Watch out:** Same as Step 4 — this file is imported by `AdminPanel.jsx`/`App.jsx`/`authService.js`.

### Final Step: Lint + Build
- Run `npx eslint functions/index.js src/services/customerEmailService.js src/services/resendService.js` — must pass with no new errors.
- Run `node -c functions/index.js` — syntax check.
- Run `npm run build` — must pass.
- Fix any issues and rerun until both pass.

---

## Quality Criteria

- [ ] Zero remaining matches of the literal string `<html><body style="font-family: Arial, sans-serif; color:#333; line-height:1.6;">` in `functions/index.js` — every one of the 9 source locations (covering 11 of the file's 12 `sendEmailViaResend` calls; the 12th, `sendReportEmail` at line 1096, is a client-driven passthrough handled by Steps 4-5 instead) now goes through `buildBrandedEmailHtml`. **Corrected per challenger finding** — the original wording claimed these 9 locations covered all 12 calls.
- [ ] `buildBrandedEmailHtml` is the only function in `functions/index.js` that constructs the branded `<html>`/header/footer shell — no call site hand-rolls a second copy of the logo/header/footer markup.
- [ ] Every dynamic value interpolated into any `bodyHtml` passed to `buildBrandedEmailHtml` is still wrapped in `escapeHtml()` at the call site — no regression in escaping coverage versus the current code.
- [ ] The two CTA-button emails (`sendPaymentMethodLinkEmail`, `sendWaiverEmail`'s waiver-request send) render an actual styled button (not a bare `<a>text</a>`) linking to the correct URL (`link` / `signingUrl` respectively).
- [ ] The three staff/tutor emails (`markLeadScheduled` notify, `confirmLeadScheduling` tutor send, cancellation tutor send) use `variant: 'lighter'` — output contains the logo but none of `EMAIL_FOOTER_ADDRESS`/`EMAIL_FOOTER_PHONE`/`EMAIL_FOOTER_CONTACT_EMAIL`.
- [ ] The signed-waiver-PDF confirmation emails to family and owner (lines ~4534/4542) remain identical to each other — both call sites still share the one `emailBody` value, no divergence introduced.
- [ ] No unsubscribe or "update your preferences" link appears anywhere in `buildBrandedEmailHtml`'s output.
- [ ] `public/kairos-logo.png` exists, is a valid PNG, and every email reference to it uses the full absolute URL (`https://kairostimetracker.web.app/kairos-logo.png`) — never a relative path.
- [ ] `src/services/customerEmailService.js` and `src/services/resendService.js` contain zero occurrences of `#2563eb` — both replaced with `#4e6b35`.
- [ ] No new helper, utility, or component duplicates functionality that already exists in the codebase — `buildBrandedEmailHtml` reuses `escapeHtml`/`APP_BASE_URL` rather than redefining them, and every item in the Reuse Inventory above is imported/referenced, not recreated.
- [ ] `npx eslint` and `npm run build` both pass with no new errors.

---

## Code Challenge Results

All 11 quality criteria verified PASS by an isolated code-challenger subagent (evidence: grep/read of every call site, `npx eslint`, `npm run build`).

### Minor Notes from Challenger

- **Finding:** `sendCustomerBillingSummaryEmail`'s attached PDF (`src/services/customerEmailService.js`, `generateCustomerBillingPDF`'s `headStyles.fillColor`) still used the old blue `[37, 99, 235]` (`#2563eb`) table-header color after the surrounding email HTML was re-themed to green — the sibling `sendPayPeriodEmailResend`/`resendService.js` PDF was already green (`[78, 107, 53]`, pre-existing, untouched by this diff), so this was an inconsistency within the very function this feature already touched.
  **Action taken:** Fixed — changed to `[78, 107, 53]` (`#4e6b35`), matching the rest of the brand and the sibling PDF. Verified with `npx eslint` and `npm run build`, both clean.

## Post-Challenge Manual Review Findings

The automated code challenger verified the code matched its own spec (variant gating, escaping, reuse, etc.) but couldn't visually render the HTML — two real visual bugs only surfaced once actual screenshots were reviewed at GATE 2:

- **Finding:** The Kairos logo (`functions/assets/kairos-logo.png`) is colored for a light/white background — a green tree icon and dark-green wordmark. Placing it directly on `buildBrandedEmailHtml`'s solid `${EMAIL_BRAND_COLOR}` (`#4e6b35`) header fill made it nearly invisible (green-on-green). The two client-side report templates had the identical bug, compounded by white title text (`color: white` on `.header`) that would have gone invisible too if the header alone were switched to white.
  **Action taken:** In `buildBrandedEmailHtml`, replaced the solid-green header row with a white row for the logo plus a thin (6px) green accent bar above it. In the two report templates, split the single green `.header` div into a white `.logo-header` row (logo only) followed by the existing green `.header` row (title/date text, unchanged). Verified visually via fresh screenshots — logo now clearly legible against white in all four previews.
- **Finding:** None of the three touched files declared `<meta charset="utf-8">`. Several email bodies already contain non-ASCII characters (em dashes in `confirmLeadScheduling`'s body copy, for example) that could render as mojibake on some email clients depending on how the sending/receiving side negotiates encoding without an explicit charset — confirmed reproducible in a local preview render before the fix.
  **Action taken:** Added `<meta charset="utf-8" />` to `buildBrandedEmailHtml`'s `<head>` and to both report templates' existing `<head>` blocks. Verified visually — em dashes render correctly in the regenerated previews.
