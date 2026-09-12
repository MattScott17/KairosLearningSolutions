# Real E-Signature Waiver Spec

## Executive Summary

This replaces the current honor-system "waiver" tracking (a generic follow-up email plus a manual "Mark Waiver Signed" toggle with no actual signature) with a real, legally meaningful e-signature flow for the two documents Kairos actually needs signed: a Liability Release Waiver and a Photo/Video Consent form. Every lead creation now always creates a linked student record (not just the currently-separate "Add to System Only" action, which this spec removes as redundant). "Send Waiver" becomes a real action: it generates a 15-day signing link with no login required — the first unauthenticated entry point this app has ever had — that a parent opens to see both documents' full legal text, fill in a few new fields (health insurance company/policy number, a photo/video yes/no choice), and sign each by typing their name. On submission, two PDFs are generated server-side (mirroring the exact text of the two source documents), emailed to both the owner and the parent, and permanently stored — for the first time in this app — in Firebase Storage, linked to and downloadable from the student's record, where a photo/video consent badge is also shown. Touches ~8 files plus new Storage configuration. Main risk: this is the first time this codebase has ever needed to authenticate a request without a PIN, and the first time it's ever written to Firebase Storage — both are new, unproven infrastructure for this app, done carefully rather than bolted on.

---

## Spec

### Feature Description

- **Every lead creation now always creates a linked student record.** Confirmed by reading `addLeadToSystemOnly` (functions/index.js:2952-2996) — its entire job (split the student name, dedupe-or-create a `students` doc, link it back to the lead) gets folded directly into `createLead` and runs unconditionally, every time. The separate "Add to System Only" button and its Cloud Function are removed — there is nothing left for them to do once every lead already has a linked student from the moment it's created.
- **"Send Waiver" becomes a real signing-link send, not a generic email.** Staff still choose when to send it (this doesn't change — a lead can sit in `new` status indefinitely if the family isn't ready), but clicking it now generates a random token with a 15-day expiry and emails the parent a link to `/sign-waiver?token=...` — a page with no login of any kind.
- **The signing page shows both documents, in full, one after another** — the exact text of the Liability Release Waiver and the Photo/Video Consent form, pre-filled with the student/parent info already on file (name, DOB, grade, contact info) so the parent isn't re-typing anything already captured at intake. Each document has its own new fields to fill in (health insurance company + policy number for the waiver; a Yes/No choice for photo/video use) and its own typed-name signature — two signatures in one session, one link.
- **A declined photo/video consent doesn't block anything** — scheduling proceeds exactly the same either way. It's simply recorded, and shown as a visual flag on the student's record so staff know without opening a PDF.
- **On submission**, two PDFs are generated (one per document, exact text of the source documents, with the filled-in fields and the typed name rendered as the signature), emailed as attachments to both the owner and the parent, and uploaded to Firebase Storage — a new capability for this app — linked from the student record for later download. `waiverSigned` becomes true only at this point; the manual "Mark Waiver Signed" button is removed.
- **Staff can resend** a fresh link (new token, new 15-day clock) at any point before signing, from any status the current "Send Waiver"/"Mark Waiver Signed" buttons already appear in today (`new`, `waiver_sent`, `tour_scheduled`).

### Architecture Decisions

- **Student creation moves from `addLeadToSystemOnly` into `createLead`, unconditionally.** Confirmed by reading `addLeadToSystemOnly` in full (functions/index.js:2952-2996): it splits `studentName` on the last space (careful single-word-name handling — no trailing space/dash, per this exact codebase's own prior bug fix), dedupes against an existing active student by slug, and links `linkedStudentId`/`addedToSystemAt` onto the lead. This exact logic is reused as-is inside `createLead`, run every time a lead is created, not as a separate later action. `addLeadToSystemOnly` (function, callable wrapper, and its one caller — the "Add to System Only" button in `ClientIntake.jsx:406-419`/947-953) is deleted; there is nothing left for it to do once every lead already has a linked student from creation.
- **The signing link needs the first-ever unauthenticated access path in this app — solved the same way SdGeneral solves it, adapted to this app's PIN-based model.** Confirmed: every existing Cloud Function is `onCall` with PIN-derived authorization (`getAuthorizedOwner`/`getAuthorizedStaff`); there is no `onRequest` function, no token/expiry field anywhere in this schema, and `firestore.rules` treats `leads`/`students` as fully Cloud-Functions-gated. This spec adds a random token (`crypto.randomUUID()`, no new dependency needed) plus an expiry timestamp stored directly on the lead doc, checked by a new `onCall` function that anyone can call with no PIN — the function itself does the "is this token valid and not expired" check in place of `getAuthorizedOwner`. This mirrors SdGeneral's "DB-stored token + expiry check, no third-party e-signature SDK" pattern exactly, just translated from Supabase RLS-bypass to this app's Cloud-Functions-gate-everything model.
- **PDF generation uses `@react-pdf/renderer` (new dependency, Cloud Functions side only), not the client-side `jsPDF` already in this repo.** Confirmed: `jsPDF`/`jspdf-autotable` exist only in the root `package.json` (client-side, used by `resendService.js`/`customerEmailService.js` for existing exports) — a fundamentally different, lower-level canvas-drawing API, not a fit for laying out two multi-paragraph legal documents. `@react-pdf/renderer` (SdGeneral's own choice for the identical problem) builds a PDF from a React component tree and runs in plain Node — confirmed compatible with this app's Cloud Functions runtime (`functions/package.json`'s `"engines": { "node": "22" }`, no other native/restricted-runtime concerns).
- **The typed-name signature is rendered directly as styled text in the PDF — no canvas/PNG conversion step, deliberately simpler than SdGeneral's approach.** SdGeneral converts a typed name into a PNG via an off-screen `<canvas>` (`SignatureCanvas.tsx`) because its live web preview needs to *display* the signature before submission, and the PDF then embeds that same image. This app doesn't need a live canvas preview — it only needs the final PDF to show the name in a signature-like font. `@react-pdf/renderer` can register and use a cursive web font (e.g. "Dancing Script" or "Great Vibes", the same font family SdGeneral uses) directly on a `<Text>` element, so the typed name renders as a stylized signature in the PDF with no canvas, no PNG, no image upload step for the signature itself — only the final PDF gets uploaded.
- **Firebase Storage is genuinely new to this app — needs setup, not just usage.** Confirmed: no `"storage"` block in `firebase.json`, no `storage.rules` file, zero uses of `admin.storage()` anywhere in `functions/`, zero uses of `getStorage`/`uploadBytes` anywhere in `src/`. This spec adds a `storage.rules` file (Cloud-Functions-only, matching the `leads`/`calendarEvents` pattern — no direct client read/write, since these are legal documents), a `"storage"` block in `firebase.json` pointing at it, and `admin.storage()` usage in the signing Cloud Function to upload the two generated PDFs and produce download URLs.
- **Signed PDFs and the new fields (health insurance, policy number, photo/video consent) live on the `students` document, not the lead** — per your explicit instruction, since a family's waiver status should follow the *student*, not a specific intake conversation. The `leads` document keeps only `waiverSigned`/`waiverSignedAt` (booking-pipeline status, as today) plus the token/expiry fields (which are send-mechanics, not signed content).
- **Resending loosens `sendWaiverEmail`'s claim guard from "only from `status === 'new'`" to "from `new`, `waiver_sent`, or `tour_scheduled`, as long as `waiverSigned` isn't already true."** Confirmed by reading the current guard (functions/index.js:2618-2684, claims only from `'new'`) against where "Send Waiver"/"Mark Waiver Signed" buttons already appear in `ClientIntake.jsx` today (`waiver_sent` and `tour_scheduled` buckets both already show a manual "Mark Waiver Signed" button, meaning staff already expect to be able to act on the waiver from those statuses) — a resend must work from all three, not just `new`. Resending from `waiver_sent`/`tour_scheduled` doesn't change `status` at all (it's already correct); only `new` triggers the `new` → `waiver_sent` transition.

### Data Model Changes

New fields on `leads` documents:
```
waiverSignToken: string | null           // random token, current active link
waiverSignTokenExpiresAt: string (ISO) | null   // 15 days from send/resend
```
(`waiverSigned`/`waiverSignedAt` already exist and keep their current meaning — now set only by an actual completed signature, not a manual toggle.)

New fields on `students` documents (currently just `{ name, firstName, lastName, addedBy, isActive, createdAt }` — confirmed via `studentsService.js:15-22` and `addLeadToSystemOnly`'s transaction):
```
healthInsuranceCompany: string | null
healthInsurancePolicyNumber: string | null
photoVideoConsent: boolean | null        // null = not yet signed; true = granted; false = declined
liabilityWaiverPdfUrl: string | null     // Storage download URL
liabilityWaiverSignedAt: string (ISO) | null
photoConsentPdfUrl: string | null
photoConsentSignedAt: string (ISO) | null
```

New Firebase Storage layout: `waivers/{studentId}/liability-{timestamp}.pdf`, `waivers/{studentId}/photo-consent-{timestamp}.pdf`.

### API Changes

- `createLead`: after its existing field-validation, now also runs `addLeadToSystemOnly`'s exact student-creation logic (dedupe-or-create by slug) inline, setting `linkedStudentId`/`addedToSystemAt` directly on the new lead doc at creation time — not as a later `.update()`.
- `addLeadToSystemOnly`: removed entirely (function, client wrapper, and its one caller/button in `ClientIntake.jsx`).
- `sendWaiverEmail`: claim guard widened to `new`/`waiver_sent`/`tour_scheduled` (rejecting only if `waiverSigned` is already true or the lead doesn't exist). On success, generates `waiverSignToken`/`waiverSignTokenExpiresAt` (now + 15 days) and emails the parent a link to `/sign-waiver?token=...` instead of today's generic "we'll follow up" email. No longer requires `linkedStudentId` to be newly-created here — every lead already has one from `createLead`.
- New `exports.getWaiverSigningContext` (`onCall`, **no auth check at all** — the token itself is the authorization) — `{ token }`. Looks up the lead by `waiverSignToken`, checks `waiverSignTokenExpiresAt` hasn't passed and `waiverSigned` isn't already true; returns only what the signing page needs to render and pre-fill (student name/DOB/grade, parent name/email/phone) — never the full lead document. Returns a clear "expired"/"already signed"/"not found" result rather than throwing, so the page can render a friendly state instead of an error screen.
- New `exports.signWaiverByToken` (`onCall`, **no auth check** — same token-is-the-authorization model) — `{ token, healthInsuranceCompany, healthInsurancePolicyNumber, photoVideoConsent, liabilitySignedName, photoConsentSignedName }`. Re-validates the token/expiry server-side (never trusts a client claim that it's valid). On success: generates both PDFs via `@react-pdf/renderer`, uploads them to Storage, updates the linked `students` doc with the new fields + PDF URLs, and updates the lead (`waiverSigned: true`, `waiverSignedAt`, clears the token fields). Emails both PDFs as attachments to the owner and to `lead.contactEmail` via the existing `sendEmailViaResend` (already supports attachments — no changes needed there). PDF generation/upload/email are best-effort *after* the students/lead writes commit — a PDF or email hiccup must not undo an already-recorded signature (matching this app's established "commit first, best-effort side-effects after" convention), but is logged loudly since a failed PDF/email here is a real problem for a legal document, not routine.
- `markWaiverSigned`: removed (the manual honor-system toggle is fully replaced by real signing).

### UI Changes

- New `src/pages/SignWaiver.jsx`: a public page (rendered outside the PIN-login gate entirely — a new top-level route in `App.jsx` keyed off a URL path/query param, checked before the existing `currentView` state machine takes over). Reads `?token=`, calls `getWaiverSigningContext`, and either shows an "expired"/"already signed"/"not found" message or the two documents in full with their fields and typed-name signature inputs, submitting via `signWaiverByToken`.
- `src/pages/ClientIntake.jsx`: remove the "Add to System Only" button/handler entirely (student creation is now automatic); remove "Mark Waiver Signed" buttons (both places they appear today).
- `src/pages/AdminPanel.jsx`'s Students tab (`~1508-1572`): add a small photo/video consent badge next to the existing "Archived" label when `photoVideoConsent === false`, and "Download Waiver"/"Download Photo Consent" links (using the stored Storage URLs) next to the existing Archive/Reactivate button, when present.
- `src/services/leadsService.js`: remove `addLeadToSystemOnly`/`markWaiverSigned` wrappers.
- `src/services/studentsService.js` or a new `src/services/waiverService.js`: wrappers for `getWaiverSigningContext`/`signWaiverByToken` (no auth args needed — these are the app's first-ever unauthenticated callables).

### Out of Scope

- Annual/recurring re-signing — explicitly not in this chunk, per your answer.
- Drawn (canvas) signatures — typed name only, matching what's actually needed here.
- Any UI for viewing/downloading waivers from anywhere other than the Students admin tab.
- Changing anything about Mailchimp/QuickBooks — separately blocked on real credentials.
- A general-purpose "manage multiple documents" system — this spec is scoped to exactly these two named documents; adding a third document type later is a follow-up, not designed for generically here.

### Flagged Assumptions

- **Assumption:** "Mark Waiver Signed" is removed entirely, with no manual owner-override fallback for an edge case like a parent signing on paper in person.
  - **Reasoning:** Your answer to "should this replace that button entirely" was a direct "yes."
  - **Risk if wrong:** If a family genuinely can't use the digital flow (no email, no smartphone), staff would have no way to mark them signed without a manual database edit. If this turns out to matter, it's a small, easy follow-up (re-add a manual override, now clearly labeled as an exception path rather than the default).
- **Assumption:** The signing link's token is not strictly single-use — once signed, revisiting the same link shows an "already signed, thank you" state (via checking `waiverSigned`) rather than the token being deleted/invalidated outright.
  - **Reasoning:** Matches SdGeneral's precedent exactly (a `status` field gates re-display, not token deletion) and is friendlier if a parent re-opens the email link after already signing.
  - **Risk if wrong:** Negligible — this is strictly more permissive than a hard single-use token, not less secure in any meaningful way for this use case.
- **Assumption:** The owner's notification email address for the "send a copy to the owner" requirement is whatever `sendReportEmail`/existing settings already use for owner notifications (`leadNotifyEmail`/`ownerEmail` in `settings`, per `markLeadScheduled`'s existing pattern) — not a new, separate configuration.
  - **Reasoning:** Reuses an existing, already-configured setting rather than inventing a new one.
  - **Risk if wrong:** If the owner wants signed waivers to go to a different address than other notifications, that's a one-field addition to `settings` later.

### Research Discoveries

- **Discovery:** This app has never had an unauthenticated Cloud Function or route before — every single existing callable requires a PIN.
  - **Impact:** The signing link needed a genuinely new authorization model (token-in-the-document, checked inside the function itself), not a variant of the existing PIN/session helpers. Directly modeled on SdGeneral's proven equivalent instead of inventing a new pattern from scratch.
- **Discovery:** `addLeadToSystemOnly`'s entire purpose becomes redundant once every lead always gets a linked student at creation.
  - **Impact:** Rather than keeping a now-pointless button/function around, this spec removes it outright and folds its logic into `createLead` — avoiding dead code and confusing "wait, don't we always add them to the system now?" UI.
- **Discovery:** Firebase Storage has never been used in this app — no config, no rules, no dependency.
  - **Impact:** This chunk has to set up Storage from scratch (rules file, `firebase.json` block), not just add a new usage of already-configured infrastructure — a genuine new piece of app infrastructure, called out explicitly rather than treated as a routine addition.
- **Discovery:** `sendEmailViaResend` already fully supports PDF attachments (`pdfBase64`/`pdfFilename` params, already wired to Resend's `attachments` field) — just unused by the waiver path today.
  - **Impact:** No new email-sending code is needed at all for the "email the signed PDF" requirement — this spec reuses that helper exactly as `sendReportEmail` already does.

---

## Reuse Inventory

Must reuse — do not recreate:
- `addLeadToSystemOnly`'s exact student dedupe-or-create logic (functions/index.js:2952-2996), including its single-word-name-safe `fullName` construction — folded into `createLead`, not rewritten.
- `sendEmailViaResend` (functions/index.js:910-968) — already supports PDF attachments; reused as-is for both the signing-link email and the signed-PDF-copy emails.
- `getAuthorizedOwner`/`getAuthorizedStaff` — reused for every *staff-facing* action in this spec (sending/resending the waiver, viewing student records); explicitly NOT used for `getWaiverSigningContext`/`signWaiverByToken`, which are intentionally public.
- `settings`'s existing `leadNotifyEmail`/`ownerEmail` — reused as the owner's copy destination, not a new setting.
- The claim-then-act transaction shape already established throughout this file — reused for `sendWaiverEmail`'s widened guard and for `signWaiverByToken`'s student/lead updates.

Can extend:
- `createLead` (functions/index.js) — inline student creation.
- `sendWaiverEmail` (functions/index.js) — widened claim guard, new token-based email instead of the generic one.
- `src/pages/AdminPanel.jsx`'s Students tab — new badge + download links.
- `firebase.json` — new `"storage"` block.

Nothing found for (built new):
- Any unauthenticated Cloud Function pattern in this app — genuinely new, modeled on SdGeneral.
- Firebase Storage usage anywhere in this app — genuinely new.
- Server-side PDF generation — genuinely new (client-side `jsPDF` exists but isn't reused, per Architecture Decisions).

---

## Implementation Plan

### Step 1: Dependencies + Firebase Storage setup
- **Files:** `functions/package.json`, `firebase.json`, new `storage.rules`.
- **Modify details:** Add `@react-pdf/renderer` to `functions/package.json`. Add a `"storage"` block to `firebase.json` pointing at a new `storage.rules` file. Write `storage.rules`: `allow read, write: if false` under `waivers/{studentId}/{fileName}` — Cloud-Functions-only (via `admin.storage()`, which bypasses rules), matching the `leads`/`calendarEvents` Firestore lockdown pattern for the same reason (legal documents, no direct client access).
- **Watch out:** confirm `npm run build`/`node -c functions/index.js` still succeed after install before touching anything else.

### Step 2: Fold student creation into `createLead`; remove `addLeadToSystemOnly`
- **Files:** modify `functions/index.js`; modify `src/pages/ClientIntake.jsx`, `src/services/leadsService.js`.
- **Modify details:** Move `addLeadToSystemOnly`'s dedupe-or-create-student logic into `createLead`, run unconditionally, setting `linkedStudentId`/`addedToSystemAt` directly on the new lead doc. Delete `exports.addLeadToSystemOnly`. Remove the "Add to System Only" button/handler from `ClientIntake.jsx` and its wrapper from `leadsService.js`.
- **Reuse:** the exact fullName/slug logic from the current `addLeadToSystemOnly`.
- **Watch out:** the dedupe check (reuse an existing active student by slug) must still work correctly when running inside `createLead`'s flow — don't accidentally lose the "safely re-clickable" property, even though `createLead` itself isn't re-clicked for the same lead the way the old button was.

### Step 3: Widen `sendWaiverEmail`'s guard; add token generation
- **Files:** modify `functions/index.js`.
- **Modify details:** Change the claim guard to accept `new`/`waiver_sent`/`tour_scheduled` (reject only if `waiverSigned === true` or lead not found). Generate `waiverSignToken`/`waiverSignTokenExpiresAt` (`crypto.randomUUID()`, now + 15 days) on every successful send/resend. Replace the current generic email body with one containing the `/sign-waiver?token=...` link.
- **Reuse:** the existing claim-then-act transaction shape.
- **Watch out:** a resend from `waiver_sent`/`tour_scheduled` must NOT change `status` — only the `new` → `waiver_sent` transition actually changes status; resends from the other two statuses just refresh the token fields.

### Step 4: `getWaiverSigningContext` + `signWaiverByToken`
- **Files:** modify `functions/index.js`; add `@react-pdf/renderer` document/template code (can live in `functions/index.js` or a new `functions/waiverPdf.js` module, implementor's choice for file organization).
- **Modify details:** Per API Changes above. PDF templates reproduce the exact text of both source documents (Liability Release Waiver, Photo/Video Consent) with filled-in fields and the typed name rendered in a registered cursive font as the signature line. Upload both PDFs to `waivers/{studentId}/...` via `admin.storage()`, get download URLs, write them plus the new fields onto the `students` doc, update the lead (`waiverSigned: true`, clear token fields), then email both PDFs to the owner and `lead.contactEmail`.
- **Reuse:** `sendEmailViaResend`'s attachment support; `settings`'s existing owner-notification email field.
- **Watch out:** PDF generation/Storage upload/email sending must all be best-effort AFTER the students/lead writes commit — a failure here must not undo an already-recorded signature, but must be logged loudly (this is a legal document, not a routine notification).

### Step 5: Signing page UI
- **Files:** new `src/pages/SignWaiver.jsx`; modify `src/App.jsx` for routing; new `src/services/waiverService.js` (or extend `studentsService.js`).
- **Modify details:** Public page (no PIN gate), reads `?token=` from the URL, calls `getWaiverSigningContext`, renders both documents' full text with pre-filled data + new fields + typed-name inputs, submits via `signWaiverByToken`, shows a clear success/expired/already-signed state.
- **Reuse:** none of the existing page components apply directly (this is the app's first public-facing, non-kiosk page) — new, self-contained.
- **Watch out:** this page must render correctly with NO `currentUser` in context at all — don't assume any of the existing auth/session machinery is available here.

### Step 6: Students admin UI
- **Files:** modify `src/pages/AdminPanel.jsx`.
- **Modify details:** Add the photo/video consent badge and download links to the Students tab row, per UI Changes above.
- **Reuse:** the existing row's inline-style conventions (no shared Badge component exists in this app — match the surrounding style directly, don't introduce a new component for one badge).
- **Watch out:** none.

### Final Step: Lint + Build
- Run `npm run lint` — must pass.
- Run `npm run build` — must pass.
- Fix any issues and rerun until both pass.

---

## Quality Criteria

- [ ] `getWaiverSigningContext`/`signWaiverByToken` perform NO PIN/owner/session check of any kind — the token itself is the sole authorization, verified server-side against the stored token+expiry on every call.
- [ ] `signWaiverByToken` never trusts a client claim that the token is valid — it re-validates token/expiry/not-already-signed itself before writing anything.
- [ ] `addLeadToSystemOnly` (function, wrapper, and button) is fully removed — no dangling references anywhere.
- [ ] `createLead`'s inline student-creation reuses the exact dedupe-by-slug logic `addLeadToSystemOnly` used — verified against the actual code, not just by description.
- [ ] `storage.rules` denies direct client read/write on the `waivers/` path — verified against the actual rules file content.
- [ ] A failure generating/uploading/emailing the PDFs does not roll back or fail the underlying signature-recording writes (students/lead updates) — verified against the actual code's try/catch structure.
- [ ] `sendWaiverEmail`'s widened guard correctly allows resend from `new`/`waiver_sent`/`tour_scheduled` but rejects when `waiverSigned` is already true.
- [ ] `photoVideoConsent === false` renders a visible badge on the student's row in AdminPanel — verified against the actual render condition.
- [ ] `markWaiverSigned` (function, wrapper, and both buttons) is fully removed.
- [ ] `npm run lint` and `npm run build` both pass with no new warnings introduced by this feature's files.
