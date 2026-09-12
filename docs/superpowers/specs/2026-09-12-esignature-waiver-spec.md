# Real E-Signature Waiver Spec

## Executive Summary

This replaces the current honor-system "waiver" tracking (a generic follow-up email plus a manual "Mark Waiver Signed" toggle with no actual signature) with a real, legally meaningful e-signature flow for the two documents Kairos actually needs signed: a Liability Release Waiver and a Photo/Video Consent form. Every lead creation now always creates a linked student record (not just the currently-separate "Add to System Only" action, which this spec removes as redundant). "Send Waiver" becomes a real action: it generates a 15-day signing link with no login required — the first unauthenticated entry point this app has ever had — that a parent opens to see both documents' full legal text, fill in a few new fields (health insurance company/policy number, a photo/video yes/no choice), and sign each by typing their name. On submission, two PDFs are generated server-side, emailed to both the owner and the parent, and permanently stored — for the first time in this app — in Firebase Storage, referenced from a new, tightly-locked-down collection (not the openly-readable `students` collection), with a badge and on-demand download link surfaced in the AdminPanel Students tab through a new staff-gated callable. Touches ~9 files plus new Storage configuration. Main risk, and the one this revision is built around: this is the first unauthenticated endpoint and the first Storage usage this app has ever had, and both directly touch a minor's health/contact PII — the plan-challenge round that preceded this revision found the original design would have left that data openly readable, which is now fixed throughout.

---

## Spec

### Feature Description

- **Every lead creation now always creates a linked student record.** Confirmed by reading `addLeadToSystemOnly` (functions/index.js:2952-2996) — its entire job (split the student name, dedupe-or-create a `students` doc, link it back to the lead) gets folded directly into `createLead` and runs unconditionally, every time. The separate "Add to System Only" button and its Cloud Function are removed — there is nothing left for them to do once every lead already has a linked student from the moment it's created.
- **"Send Waiver" becomes a real signing-link send, not a generic email.** Staff still choose when to send it — a lead can sit in `new` status indefinitely if the family isn't ready — but clicking it now generates a random token with a 15-day expiry and emails the parent a link to `/sign-waiver?token=...`, a page with no login of any kind. A "Resend Waiver Link" action is available anywhere the old "Mark Waiver Signed" button used to be (the `waiver_sent` and `tour_scheduled` buckets), generating a fresh token/expiry and resetting the reminder clock.
- **The signing page shows both documents, in full, one after another** — the exact text of the Liability Release Waiver and the Photo/Video Consent form, pre-filled with the student/parent info already on file (name, DOB, grade, contact info) so the parent isn't re-typing anything already captured at intake. Each document has its own new fields to fill in (health insurance company + policy number for the waiver; a Yes/No choice for photo/video use) and its own typed-name signature — two signatures in one session, one link.
- **A declined photo/video consent doesn't block anything** — scheduling proceeds exactly the same either way. It's simply recorded, and shown as a visual flag in the AdminPanel Students tab so staff know without opening a PDF or a downloaded document.
- **On submission**, both PDFs must generate and upload successfully before the signature is considered recorded — a PDF failure surfaces a clear "something went wrong, please try again" error to the parent rather than silently recording a signature with a missing document. Once both PDFs exist, the signature is recorded (`waiverSigned: true`) and emailing them to the owner and parent happens as a best-effort step after — an email hiccup doesn't undo an already-real signature, but a PDF-generation hiccup never gets the chance to leave one half-recorded.
- **All of the new sensitive data — health insurance info, the photo/video consent answer, and the signed PDFs — lives in a brand-new, Cloud-Functions-only collection, not on the existing, openly-readable `students` document.** Staff view/download access goes through a new staff-gated callable, never a direct Firestore/Storage read.

### Architecture Decisions

- **Student creation moves from `addLeadToSystemOnly` into `createLead`, unconditionally.** Confirmed by reading `addLeadToSystemOnly` in full (functions/index.js:2952-2996): it splits `studentName` on the last space, dedupes against an existing active student by a name-derived slug, and links `linkedStudentId`/`addedToSystemAt` onto the lead. Reused as-is for the *shape* of this logic — but see the next bullet for a required change to the dedupe check itself.
- **Changed based on challenger finding (IMPORTANT) — the name-only dedupe check is too weak now that it runs unconditionally on every lead, not just a discretionary staff click.** The existing slug-by-name matching (functions/index.js:2969-2982) would silently merge two different children who happen to share a name into one `students` doc — a real, standing bug today, but one that only fired when staff deliberately chose to click "Add to System Only" for a specific lead. Running it unconditionally on every single intake multiplies that risk, and the new sensitive waiver data (health insurance, signed PDFs) would then attach to whichever family signed *last*, silently overwriting the other's. Fixed: the dedupe check now also compares `studentDob` (already collected at intake). A name-slug match is only reused if the existing student's stored `dob` matches (or the existing student has no `dob` on file yet, in which case it's reused and backfilled — preserving today's behavior for already-existing students created before this field existed); a name match with a *different* DOB creates a new, separately-numbered student doc (`{slug}-2`, `{slug}-3`, ...) instead of merging.
- **The signing link needs the first-ever unauthenticated access path in this app — solved the same way SdGeneral solves it, adapted to this app's PIN-based model.** Every existing Cloud Function is `onCall` with PIN-derived authorization; there is no `onRequest` function, no token/expiry field anywhere in this schema, and `firestore.rules` treats `leads` as fully Cloud-Functions-gated. This spec adds a random token (`crypto.randomUUID()`, no new dependency) plus an expiry timestamp stored on the lead doc, checked by two new `onCall` functions that anyone can call with no PIN — the function itself does the "is this token valid and not expired" check in place of `getAuthorizedOwner`.
- **Changed based on challenger finding (CRITICAL) — the new sensitive fields cannot live on the `students` collection, because that collection is fully public.** Confirmed directly: `firestore.rules:99-102` is `allow read: if true; allow write: if true;` for `students`, and `src/services/studentsService.js` reads/writes it directly from the browser via the client Firestore SDK — no Cloud Function in between, for legitimate existing reasons (the roster needs to be readable by the kiosk app). Putting a minor's health insurance policy number and consent answer there, as the original draft of this spec did, would make it openly readable by anyone with the app's public Firebase config — not a hypothetical, the exact same class of exposure this session's Chunk E plan-challenge caught and fixed for `calendarEvents`. Fixed: a new collection, `studentWaivers/{studentId}`, holds all of the new sensitive fields, `allow read, write: if false` (Cloud-Functions-only, matching `leads`). The `students` document itself gains only one new, non-sensitive boolean, `hasSignedWaiver`, safe to leave in the existing open collection since it reveals nothing but "has this family completed paperwork" — no health, contact, or consent detail.
- **Changed based on challenger finding (CRITICAL) — a Firebase Storage "download URL" bypasses Storage security rules entirely once issued, so it can never be stored anywhere client-reachable.** This is a real, well-documented Firebase behavior: a download URL embeds its own access token and grants access regardless of `storage.rules`, unlike a client SDK read. The original draft stored exactly this kind of URL on the (already-fixed-above) waiver record. Fixed: only the Storage **path** (e.g. `waivers/{studentId}/liability-<timestamp>.pdf`) is ever stored, never a download URL. A new staff-gated callable, `getWaiverDownloadUrl({ studentId, docType })`, generates a **short-lived signed URL** (`file.getSignedUrl({ action: 'read', expires: Date.now() + 10 * 60 * 1000 })`, a 10-minute window) on demand when staff click "Download" in the AdminPanel — never a long-lived one handed out in advance.
- **Changed based on challenger finding (IMPORTANT) — `sendEmailViaResend` only supports a single attachment, but this flow needs two PDFs per recipient.** Confirmed by reading the function (functions/index.js:910-940): it hardcodes `body.attachments = [{ filename: pdfFilename, content: pdfBase64 }]` — a one-element array. Fixed: `sendEmailViaResend` gains a new optional `attachments` array parameter (`[{ filename, content }, ...]`), used instead of the single `pdfBase64`/`pdfFilename` pair when provided — the existing single-PDF callers (`sendReportEmail`) are completely unchanged, since the old parameters still work exactly as before. The waiver flow sends exactly two emails total (one to the owner, one to the parent), each with both PDFs attached — not four separate single-PDF emails.
- **Changed based on challenger finding (CRITICAL) — PDF generation must happen *before* the signature is considered recorded, not as a best-effort step after, which the original draft contradicted itself about.** The original wording put PDF URLs on the write it called "committed first" while also calling PDF generation a best-effort side effect after that same write — internally inconsistent, and it would have let a failure generating the *second* PDF leave a `waiverSigned: true` record permanently missing one signed document, discovered only via a server log nobody watches. Fixed, with an explicit sequence: (1) validate the token; (2) generate both PDFs; (3) upload both to Storage — if either step fails, throw a clear error back to the signer ("Something went wrong recording your signature — please try again") and record nothing; (4) only once both PDF paths exist, write the `studentWaivers` doc and the lead update (`waiverSigned: true`, clear token fields) — this is the actual moment the signature is considered real; (5) *after* that write commits, email both PDFs to the owner and parent as a best-effort step (an email failure is logged loudly but does not undo the now-real signature, matching this app's established convention).
- **Changed based on challenger finding (IMPORTANT) — resending a waiver link must reset the reminder-escalation clock, or a lead can be auto-marked `lost` while a brand-new, unexpired signing link is still outstanding.** Confirmed by reading `sendLeadWaiverReminders` (functions/index.js:3007-3086, unmodified by this spec): its 2×24h reminder/auto-lost cycle is driven by `waiverSentAt`/`reminderCount`/`lastReminderAt`, none of which the original draft touched on resend. Fixed: every send *and* resend resets all three fields (`waiverSentAt: now`, `reminderCount: 0`, `lastReminderAt: null`), so the reminder clock restarts each time staff generate a fresh link — the reminder function's existing logic needs no changes itself, it just now always sees an accurate "when was this actually last sent" timestamp.
- **Changed based on challenger finding (IMPORTANT) — the cursive signature font must be bundled with the function, not fetched over the network.** `@react-pdf/renderer`'s `Font.register()` needs either a local file or a network-fetchable URL; relying on a live font-CDN fetch inside the one function that legally records a signature would make every submission depend on an external service being up. Fixed: a static open-source cursive font file (e.g. "Dancing Script," OFL-licensed) is added to the repo at `functions/assets/DancingScript-Regular.ttf` and registered from the local bundled path — no network dependency at request time.
- **PDF generation uses `@react-pdf/renderer` (new dependency, Cloud Functions side only), not the client-side `jsPDF` already in this repo.** `jsPDF`/`jspdf-autotable` exist only in the root `package.json` (client-side, a fundamentally different, lower-level canvas-drawing API) — not a fit for laying out two multi-paragraph legal documents. `@react-pdf/renderer` builds a PDF from a React component tree and runs in plain Node — confirmed compatible with this app's Cloud Functions runtime (`functions/package.json`'s `"engines": { "node": "22" }`).
- **The typed-name signature is rendered directly as styled text in the PDF — no canvas/PNG conversion step.** `@react-pdf/renderer` can register and use the bundled cursive font directly on a `<Text>` element, so the typed name renders as a stylized signature with no canvas, no PNG, no image-upload step for the signature itself — only the final PDF gets uploaded.

### Data Model Changes

New fields on `leads` documents:
```
waiverSignToken: string | null
waiverSignTokenExpiresAt: string (ISO) | null   // 15 days from send/resend
```
(`waiverSigned`/`waiverSignedAt` already exist, now set only by an actual completed signature.)

New, non-sensitive field on `students` documents:
```
hasSignedWaiver: boolean   // default false; safe in the existing open collection — reveals nothing but "paperwork done"
dob: string | null         // backfilled from the lead's studentDob, used for the DOB-aware dedupe check above
```

**New collection, `studentWaivers/{studentId}`** — `allow read, write: if false` (Cloud-Functions-only, matching `leads`):
```
healthInsuranceCompany: string | null
healthInsurancePolicyNumber: string | null
photoVideoConsent: boolean | null        // null = not yet signed; true = granted; false = declined
liabilityWaiverPdfPath: string | null    // Storage PATH, never a download URL
liabilityWaiverSignedAt: string (ISO) | null
photoConsentPdfPath: string | null
photoConsentSignedAt: string (ISO) | null
```

New Firebase Storage layout: `waivers/{studentId}/liability-{timestamp}.pdf`, `waivers/{studentId}/photo-consent-{timestamp}.pdf` — `storage.rules` denies all direct read/write; access is only ever through the short-lived signed URLs `getWaiverDownloadUrl` generates on demand.

### API Changes

- `createLead`: after existing validation, dedupes-or-creates a linked student inline (per the DOB-aware logic above), setting `linkedStudentId`/`addedToSystemAt` directly on the new lead doc at creation.
- `addLeadToSystemOnly`: removed entirely (function, client wrapper, its one caller/button).
- `sendWaiverEmail`: claim guard widened to `new`/`waiver_sent`/`tour_scheduled` (rejects only if `waiverSigned` is already true or the lead doesn't exist). Every successful send/resend generates a fresh `waiverSignToken`/`waiverSignTokenExpiresAt` (now + 15 days) **and resets `waiverSentAt`/`reminderCount: 0`/`lastReminderAt: null`**. Emails the parent a link to `/sign-waiver?token=...` instead of today's generic email.
- New `exports.getWaiverSigningContext` (`onCall`, **no auth check** — the token is the authorization) — `{ token }`. Looks up the lead by `waiverSignToken`, checks expiry and that `waiverSigned` isn't already true; returns only what the signing page needs (student name/DOB/grade, parent name/email/phone) — never the full lead document. Returns a clear "expired"/"already signed"/"not found" result rather than throwing.
- New `exports.signWaiverByToken` (`onCall`, **no auth check**) — `{ token, healthInsuranceCompany, healthInsurancePolicyNumber, photoVideoConsent, liabilitySignedName, photoConsentSignedName }`. Re-validates the token/expiry server-side. Generates both PDFs and uploads both to Storage *before* writing anything — a failure here throws a clear error and records nothing (see Architecture Decisions for the full sequence). Once both PDF paths exist: writes `studentWaivers/{studentId}` and updates the lead (`waiverSigned: true`, `waiverSignedAt`, clear token fields) and the student (`hasSignedWaiver: true`). After that commit, best-effort emails both PDFs (via `sendEmailViaResend`'s new `attachments` array) to the owner and to `lead.contactEmail` — one email each, both PDFs attached to each.
- `sendEmailViaResend`: gains an optional `attachments: [{ filename, content }]` array parameter, used instead of the single `pdfBase64`/`pdfFilename` pair when provided. Existing callers (`sendReportEmail`) are unchanged.
- New `exports.getWaiverDownloadUrl` (`onCall`, **owner/staff-gated** via `getAuthorizedStaff`) — `{ studentId, docType: 'liability' | 'photoConsent' }`. Reads the path from `studentWaivers/{studentId}`, generates a 10-minute signed URL via `admin.storage()`, returns it. Called on-demand when staff click "Download" — never pre-generated or stored.
- New `exports.getStudentWaiverFlags` (`onCall`, **owner/staff-gated**) — batch-reads `photoVideoConsent`/`hasSignedWaiver`-equivalent flags for the Students tab's badge display, since `studentWaivers` itself isn't client-readable. (Simplest shape: accepts a list of student IDs the client already has from `getAllStudents()`, returns a map of `{ [studentId]: { photoVideoConsent, hasSignedWaiver } }`.)
- `markWaiverSigned`: removed (the manual honor-system toggle is fully replaced by real signing).

### UI Changes

- New `src/pages/SignWaiver.jsx`: a public page (rendered outside the PIN-login gate entirely — a new top-level route in `App.jsx` checked before the existing `currentView` state machine). Reads `?token=`, calls `getWaiverSigningContext`, and either shows an "expired"/"already signed"/"not found" message or the two documents in full with their fields and typed-name signature inputs, submitting via `signWaiverByToken`.
- `src/pages/ClientIntake.jsx`: remove "Add to System Only" (button + handler) entirely. Replace "Mark Waiver Signed" in the `waiver_sent` and `tour_scheduled` buckets with a **"Resend Waiver Link"** button calling `sendWaiverEmail` again (this is the fix for the missing-UI finding — a resend needs a real, reachable button, not just a widened backend guard).
- `src/pages/AdminPanel.jsx`'s Students tab: on load, calls the new `getStudentWaiverFlags` alongside the existing `getAllStudents()` to get consent/signed flags; renders a small badge (declined photo/video consent) next to the existing "Archived" label, and "Download Waiver"/"Download Photo Consent" buttons (calling `getWaiverDownloadUrl` on click, then opening the returned short-lived URL) next to the existing Archive/Reactivate button, when `hasSignedWaiver` is true.
- `src/services/leadsService.js`: remove `addLeadToSystemOnly`/`markWaiverSigned` wrappers.
- New `src/services/waiverService.js`: wrappers for `getWaiverSigningContext`/`signWaiverByToken` (no auth args — this app's first unauthenticated callables) and for `getWaiverDownloadUrl`/`getStudentWaiverFlags` (owner/staff-gated, matching the existing `authArgs(currentUser)` convention).

### Out of Scope

- Annual/recurring re-signing — explicitly not in this chunk.
- Drawn (canvas) signatures — typed name only.
- Any UI for viewing/downloading waivers from anywhere other than the Students admin tab.
- Reviving a lead that the reminder scheduler already auto-marked `lost` before this fix shipped, or before a resend happened — the resend-resets-the-clock fix prevents this going forward, but doesn't retroactively fix already-lost leads. Not expected to be a real-world issue in practice (leads that old rarely still have someone actively trying to sign), but worth stating explicitly rather than leaving implicit.
- Changing anything about Mailchimp/QuickBooks.

### Flagged Assumptions

- **Assumption:** "Mark Waiver Signed" is removed entirely with no manual owner-override fallback.
  - **Reasoning:** Direct "yes" to "should this replace that button entirely."
  - **Risk if wrong:** A family that genuinely can't use the digital flow would need a manual database edit until a follow-up re-adds an explicit override.
- **Assumption:** A signing link is not strictly single-use — revisiting an already-signed link shows a "thank you, already signed" state rather than an error.
  - **Reasoning:** Matches SdGeneral's precedent; friendlier if a parent re-opens the email.
  - **Risk if wrong:** Negligible.
- **Assumption:** The owner's copy goes to whatever `settings.leadNotifyEmail`/`ownerEmail` already configures for other notifications, not a new setting.
  - **Reasoning:** Reuses existing configuration.
  - **Risk if wrong:** A one-field addition later if the owner wants a different address for signed waivers specifically.
- **Assumption:** A 10-minute signed-URL window for staff downloads is long enough to click "Download" and have the browser actually fetch the file, short enough to close the "long-lived public link" hole the challenger found.
  - **Reasoning:** Matches typical signed-URL practice; a browser download starts within seconds of the click, not minutes.
  - **Risk if wrong:** Trivial to widen later if staff report links expiring mid-use.

### Research Discoveries

- **Discovery:** This app has never had an unauthenticated Cloud Function before.
  - **Impact:** Needed a genuinely new authorization model (token-in-the-document, checked inside the function), modeled on SdGeneral's proven equivalent.
- **Discovery:** `addLeadToSystemOnly`'s purpose becomes fully redundant once every lead always gets a linked student at creation.
  - **Impact:** Removed outright rather than left as dead/confusing UI.
- **Discovery:** Firebase Storage has never been used in this app.
  - **Impact:** Needs setup from scratch (rules file, `firebase.json` block) — and, per the plan-challenge round, needs its access pattern (short-lived signed URLs only, never stored download URLs) designed carefully from the start rather than discovered as a gap later.
- **Discovery (from the plan-challenge round):** the `students` collection is fully public (`allow read, write: if true`), used for legitimate direct client reads elsewhere in the app — it cannot safely hold the new PII fields.
  - **Impact:** Introduced the new `studentWaivers` collection specifically so the existing, working, intentionally-open `students` collection doesn't need to change at all.
- **Discovery (from the plan-challenge round):** Firebase Storage "download URLs" bypass Storage security rules by design once issued.
  - **Impact:** Redesigned around on-demand short-lived signed URLs instead of stored permanent ones — this is now the only access path to a signed waiver PDF.

---

## Reuse Inventory

Must reuse:
- `addLeadToSystemOnly`'s student-creation *shape* (functions/index.js:2952-2996), with the DOB-aware dedupe fix above.
- `sendEmailViaResend` (functions/index.js:910-940), extended with an `attachments` array — existing callers unaffected.
- `getAuthorizedOwner`/`getAuthorizedStaff` — for every staff-facing action (send/resend, download); explicitly NOT used for the two public signing callables.
- `settings`'s existing `leadNotifyEmail`/`ownerEmail`.
- The claim-then-act transaction shape already established throughout this file.

Can extend:
- `createLead`, `sendWaiverEmail` (functions/index.js).
- `src/pages/AdminPanel.jsx`'s Students tab.
- `firebase.json` — new `"storage"` block.

Nothing found for (built new):
- Any unauthenticated Cloud Function pattern — modeled on SdGeneral.
- Firebase Storage usage anywhere in this app.
- Server-side PDF generation.
- A locked-down-PII-alongside-a-public-roster pattern — modeled directly on how `leads` already coexists with the open `students`/`users` collections.

---

## Implementation Plan

### Step 1: Dependencies, font asset, Firebase Storage setup
- **Files:** `functions/package.json`, `firebase.json`, new `storage.rules`, new `functions/assets/DancingScript-Regular.ttf`.
- **Modify details:** Add `@react-pdf/renderer`. Add the bundled cursive font file. Add a `"storage"` block to `firebase.json`. Write `storage.rules`: `allow read, write: if false` under `waivers/{studentId}/{fileName}`.
- **Watch out:** confirm `npm run build`/`node -c functions/index.js` succeed after install before touching anything else.

### Step 2: Fold student creation into `createLead` with DOB-aware dedupe; remove `addLeadToSystemOnly`
- **Files:** modify `functions/index.js`, `src/pages/ClientIntake.jsx`, `src/services/leadsService.js`.
- **Modify details:** Per Architecture Decisions — dedupe by slug + DOB, not slug alone; backfill `dob` onto older student docs that don't have it yet on a match. Delete `exports.addLeadToSystemOnly` and its client wrapper/button.
- **Watch out:** a name-slug collision with a *different* DOB must create a new, separately-suffixed student doc, not silently overwrite.

### Step 3: `sendEmailViaResend` attachments array
- **Files:** modify `functions/index.js`.
- **Modify details:** Add the optional `attachments` array param per API Changes; existing single-PDF callers unchanged.
- **Watch out:** don't break `sendReportEmail`'s existing single-attachment call.

### Step 4: Widen `sendWaiverEmail`'s guard; reset reminder clock on send/resend
- **Files:** modify `functions/index.js`.
- **Modify details:** Per Architecture Decisions and API Changes.
- **Watch out:** a resend from `waiver_sent`/`tour_scheduled` must not change `status`, only refresh the token and reminder-clock fields.

### Step 5: New `studentWaivers` collection + rules
- **Files:** `firestore.rules`.
- **Modify details:** Add `match /studentWaivers/{studentId} { allow read, write: if false; }`.
- **Watch out:** none.

### Step 6: `getWaiverSigningContext` + `signWaiverByToken`
- **Files:** modify `functions/index.js` (or a new `functions/waiver.js` module).
- **Modify details:** Per API Changes and the explicit sequencing in Architecture Decisions — PDFs must exist before the signature is considered recorded; emails are the only best-effort-after step.
- **Watch out:** the PDF templates must reproduce the exact text of both source documents; don't record a signature with a missing PDF under any circumstance.

### Step 7: `getWaiverDownloadUrl` + `getStudentWaiverFlags`
- **Files:** modify `functions/index.js`.
- **Modify details:** Per API Changes — short-lived (10-minute) signed URLs only, generated on demand; never a stored/long-lived URL anywhere.
- **Watch out:** both are owner/staff-gated (`getAuthorizedStaff`), not public.

### Step 8: Signing page UI
- **Files:** new `src/pages/SignWaiver.jsx`; modify `src/App.jsx`; new `src/services/waiverService.js`.
- **Modify details:** Per UI Changes.
- **Watch out:** this page has no `currentUser` in context at all.

### Step 9: Client Intake + Students admin UI
- **Files:** modify `src/pages/ClientIntake.jsx`, `src/pages/AdminPanel.jsx`.
- **Modify details:** Remove "Add to System Only"/"Mark Waiver Signed"; add "Resend Waiver Link" (ClientIntake); add the consent badge + on-demand download buttons (AdminPanel), per UI Changes.
- **Watch out:** the "Resend Waiver Link" button is the fix for a finding from the plan-challenge round — it must actually be reachable from both the `waiver_sent` and `tour_scheduled` buckets, not just one.

### Final Step: Lint + Build
- Run `npm run lint` — must pass.
- Run `npm run build` — must pass.

---

## Quality Criteria

- [ ] `getWaiverSigningContext`/`signWaiverByToken` perform NO PIN/owner/session check — the token is the sole authorization, verified server-side on every call.
- [ ] `getWaiverDownloadUrl`/`getStudentWaiverFlags` DO require owner/staff auth (`getAuthorizedStaff`) — verified against the actual code, not just the function name.
- [ ] No sensitive waiver field (health insurance, policy number, photo/video consent, PDF path) is ever written to the `students` document — only to `studentWaivers`.
- [ ] `studentWaivers` is `allow read, write: if false` in `firestore.rules`.
- [ ] No download URL is ever stored anywhere (Firestore or otherwise) — only Storage paths; download access is exclusively via `getWaiverDownloadUrl`'s freshly-generated, short-lived signed URL.
- [ ] `signWaiverByToken` generates and uploads BOTH PDFs successfully before writing `waiverSigned: true` or the `studentWaivers` doc — a PDF failure throws and records nothing.
- [ ] Email sending happens only after the studentWaivers/lead writes commit, and its failure does not roll those back.
- [ ] `sendWaiverEmail`'s send/resend path resets `waiverSentAt`/`reminderCount`/`lastReminderAt` every time, not just on the initial `new` → `waiver_sent` transition.
- [ ] A "Resend Waiver Link" (or equivalent) button is actually rendered and wired in both the `waiver_sent` and `tour_scheduled` lead-status buckets in `ClientIntake.jsx`.
- [ ] The student dedupe check in `createLead` compares DOB, not name alone, before reusing an existing student doc.
- [ ] The cursive signature font is loaded from a bundled local file, not a network fetch.
- [ ] `addLeadToSystemOnly`/`markWaiverSigned` (functions, wrappers, buttons) are fully removed with no dangling references.
- [ ] `npm run lint` and `npm run build` both pass with no new warnings introduced by this feature's files.
