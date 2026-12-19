# Live Tutor Booking & Confirmation Spec

**Supersedes the original "Tutor Search UX Overhaul" scope in this file's earlier revision.** After presenting that plan at GATE 1, the user described a materially different, more complete flow that merges what would have been two separate chunks (tutor-search UX, and a tutor-confirmation double-loop) plus a revision to the existing 24h-reminder escalation logic. This revision replaces the earlier plan rather than patching it — the fundamental shape changed (tutor pick happens *before* lead creation now, not after; the waiver auto-sends on creation; there's a whole new post-confirmation cancellation cadence).

## Executive Summary

Staff fill out the intake form; Find a Tutor updates live below it, same as before. Now staff can click a specific matching tutor's slot *while still composing the lead* — that pick travels with the lead when "Add Lead" is submitted. On success, the waiver email sends automatically (no separate click) and a confirm-with-tutor modal appears showing the picked tutor and slot. The owner calls the tutor to confirm by phone, then either confirms as-is or edits (different tutor and/or time) — the modal stays open until explicitly confirmed. On confirm, real emails go to both the client and the tutor (the first time this app emails anyone besides the owner about a specific lead) — the client email states the appointment is contingent on signing the waiver within 24 hours, and calls out explicitly if the confirmed time differs from what was originally discussed. A new escalation clock, separate from the existing pre-confirmation waiver reminder, starts at confirmation: at 24 hours unsigned, one reminder email goes to the client; at 48 hours still unsigned, the appointment is canceled and both the client and tutor get a cancellation email. This requires adding an email field to tutor accounts (none exists anywhere in this app today) and one new Cloud Function for the confirm step; the existing `markLeadScheduled` (used by the separate, already-shipped standalone Mark Scheduled modal) is untouched. Touches 3 files. Main risk: two independent reminder/escalation clocks (pre-confirmation "waiver sent" and post-confirmation "confirmed but unsigned") now exist — keyed off different status values so they can't double-fire on the same lead, but this needs to be verified carefully since it's new coupling between two Cloud Functions.

---

## Spec

### Feature Description

- **Pick a tutor while composing the lead.** Find a Tutor (moved below the form, live-filtered by the form's Subject + a new Day/Hour Availability picker — unchanged from the prior revision of this spec) now has clickable slots even before the lead exists. Clicking one sets a local "picked" tutor+slot, visually highlighted; clicking a different slot changes the pick; it's optional (staff can still submit without picking one, same as today).
- **"Add Lead" becomes pick-aware.** If no tutor was picked, "Add Lead" behaves exactly as it does today (creates a bare `'new'` lead; staff separately chooses Send Waiver / Send Later / Add to System Only from the card, per existing behavior). If a tutor *was* picked, submitting immediately: creates the lead, sends the waiver email, and opens the confirm-with-tutor modal — one continuous action instead of two separate manual steps.
- **Confirm-with-tutor modal.** Shows the picked tutor, student, and slot. "Edit" lets staff change the tutor and/or time (still local, no backend call) and returns to this same modal. "Confirm" is the only action that writes anything — it marks the lead scheduled and sends the two real emails (client + tutor). The modal doesn't close until "Confirm" succeeds.
- **Client email says it's contingent on signing within 24 hours,** and — if the confirmed tutor/time differs from what was originally picked (i.e. staff used "Edit") — explicitly says so, states the new time, and says to call the office if it doesn't work.
- **Tutor email** confirms they're booked with the student at the given time.
- **New post-confirmation escalation clock**, separate from the existing pre-confirmation waiver-reminder clock: at 24 hours after confirmation, if still not signed, one reminder email to the client; at 48 hours after confirmation, if still not signed, the appointment is canceled (a new terminal state distinct from `'lost'`) and both the client and tutor get a cancellation email.

### Architecture Decisions

- **Tutors need an email address — none exists anywhere in this app today.** Confirmed by direct search: `CreateAccount.jsx` never collects one, and no `email` field exists on any `users` document. This spec adds an optional `email` field to `users`, collected at account creation and editable afterward for existing accounts (all current tutors), via a new owner-gated Cloud Function. This is a genuine, unavoidable prerequisite — the "email the tutor" requirement is otherwise impossible to satisfy.
- **The tutor pick lives in local component state until lead creation, not a separate Firestore write.** Since the lead doesn't exist yet while staff is composing the form, there's no document to attach a "tentative pick" to. `createLead` gains two new optional parameters (`tentativeTutor`, `tentativeAt`) that, if provided, are stored on the new lead doc directly at creation time — no new "set tentative slot" Cloud Function needed.
- **The waiver auto-send-on-creation only happens when a tutor was picked.** This is the specific fast path the user described ("staff found a real match live during the call") — it does not replace or change Chunk A's existing three-way choice (Send Waiver Now / Later / Add to System Only) for leads created without a pre-picked tutor, which stays exactly as shipped.
- **A NEW Cloud Function, `confirmLeadScheduling`, handles the confirm step — `markLeadScheduled` is untouched.** The confirm action's behavior (two real emails to new recipients, "was this edited from the original pick" comparison logic, setting a new `confirmedAt` timestamp that becomes the post-confirmation escalation clock's reference point) is materially different from `markLeadScheduled`'s existing behavior (a single owner-notification email, used by the separate, already-shipped standalone Mark Scheduled modal for leads scheduled the old way — e.g. from the Waiver Sent bucket). Reusing/modifying `markLeadScheduled` risks regressing that already-tested path; a new function keeps both flows independently correct. **Confirmed unchanged by reading the current function directly** (`functions/index.js:1934-1985`).
- **The post-confirmation escalation clock is a NEW scheduled function, not a modification of the existing `sendLeadWaiverReminders`.** The two clocks key off different states and have different cadences: the existing one applies to `status === 'waiver_sent'` leads (24h→reminder, 48h→reminder, 72h→lost — unchanged, still about getting the form signed at all) and can't apply to a lead that's already `'scheduled'`; the new one applies to `status === 'scheduled' && !waiverSigned` leads, keyed off `confirmedAt` (not `waiverSentAt`), with a different, simpler two-checkpoint cadence (24h→one reminder, 48h→cancel) because a confirmed appointment with a specific tutor lined up needs faster resolution than a lead that was never scheduled. Because the two functions filter on mutually exclusive `status` values, a single lead can never be processed by both in the same run.
- **Cancellation is a new terminal state, `'canceled'`, distinct from `'lost'`.** `'lost'` already means "never got scheduled/engaged"; a lead that WAS scheduled and fell through specifically because the waiver never came back is a materially different outcome worth distinguishing in the pipeline view and in reporting — a `'canceled'` bucket, not a repurposed `'lost'` with a different reason string.

### Data Model Changes

New field on `users` documents:
```
email: string | null   // optional, set at account creation or edited afterward
```

New fields on `leads` documents:
```
tentativeTutor: string | null      // the pick made before/at creation, if any
tentativeAt: string (ISO) | null
confirmedAt: string (ISO) | null   // set once, at confirmLeadScheduling — the new escalation clock's reference point
cancelReminderSentAt: string (ISO) | null   // tracks the single post-confirmation reminder, to avoid double-sending
```

`STATUS_ORDER`/`STATUS_LABELS` (client) gains a new terminal bucket: `canceled: 'Canceled'`.

### API Changes

- `functions/index.js`'s `createLead`: accepts optional `tentativeTutor`/`tentativeAt`, stored as-is on the new lead doc (no validation beyond existing field trimming — these are informational until confirmed).
- New `exports.updateAccountEmail` (onCall) — owner-gated. Input: `{ userId, email, adminPin, ownerUserId, deviceId }`. Validates `email` looks like an email address (reuse the same regex `createLead` already uses) or is blank (clearing it). Plain `.update()` on `users/{userId}`.
- New `exports.confirmLeadScheduling` (onCall) — owner-gated. Input: `{ leadId, scheduledTutor, scheduledTutorEmail, scheduledAt, adminPin, ownerUserId, deviceId }`. Claim-then-act: a transaction (Firestore reads/writes only) claims the transition **only from an exact-match source status, `status === 'new' || status === 'waiver_sent'`** (**changed based on challenger finding** — the original "only if not already `'scheduled'`" guard was strictly weaker than the exact-match pattern `sendWaiverEmail` actually uses, and would have let a stale-open confirm modal revive a lead that independently became `'lost'` or `'canceled'` in the meantime back into `'scheduled'`), setting `status: 'scheduled', scheduledTutor, scheduledAt, confirmedAt: now`. After the transaction resolves, if claimed: sends the client email (contingent-on-signing language; if `scheduledAt !== lead.tentativeAt` or `scheduledTutor !== lead.tentativeTutor`, prepend "this is a different time/tutor than originally discussed" messaging with the new details and "call the office if this doesn't work"). **Changed based on challenger finding — explicit handling for the tutor email specifically, not an unaddressed gap:** the tutor email (if `scheduledTutorEmail` is provided) is sent in its OWN try/catch, separate from the client email — if it throws, the function does NOT fail the whole call (the transaction already committed and the client was already notified; there's no email to "roll back"), it catches the error, logs it, and returns `{ success: true, tutorNotified: false }` instead of `{ success: true, tutorNotified: true }`. This is a genuinely new failure-mode design for this function, not a reuse of any existing pattern (no prior code in this app sends two independent emails from one action) — see Step 3.
- New `exports.sendConfirmedSessionEscalation` (new `onSchedule`, `{ schedule: 'every 2 hours', timeZone: 'UTC' }`) — queries `leads` where `status === 'scheduled' && waiverSigned !== true`. For each, using the same claim-then-act-with-rollback-on-email-failure shape already established for `sendLeadWaiverReminders`: at 24h since `confirmedAt` with no `cancelReminderSentAt` yet, claim + send one reminder email to the client, set `cancelReminderSentAt`; at 48h since `confirmedAt` (with a reminder already sent), claim + set `status: 'canceled', canceledAt: now, cancelReason: 'no_signature_after_confirmation'`, then send cancellation emails to both the client and (if on file) the tutor.

### UI Changes

- `src/pages/ClientIntake.jsx`:
  - (Unchanged from the prior revision) Find a Tutor moves below the form, full width; Availability gets a Day/Hour picker that auto-fills the existing text field; Find a Tutor's filters derive from `intakeForm.subject`/`availabilityDay`/`availabilityHour` live as the form is filled.
  - Each Find a Tutor result's slot becomes clickable at all times (not gated on lead creation, since the pick now happens beforehand) — clicking sets local `pickedTutor`/`pickedAt`, visually highlighted; clicking another slot changes it; a small "Clear pick" affordance removes it.
  - `handleCreateLead`: if `pickedTutor` is set, pass `tentativeTutor`/`tentativeAt` to `createLead`, then (on success) call `sendWaiverEmail` for the new lead, then open the confirm-with-tutor modal (new state) instead of just resetting the form as today.
  - New confirm-with-tutor modal: shows student, picked tutor, picked time; "Edit" switches the modal into an inline tutor/time picker (reusing the same `<select>` shape as the existing Mark Scheduled modal); "Confirm" calls `confirmLeadScheduling` with whatever tutor/time is currently shown (possibly edited), then closes and refreshes on success.
  - `STATUS_ORDER` gains `'canceled'`; the status-grouped lead list renders a new "Canceled" bucket, read-only (matching the existing `'lost'` bucket's read-only treatment).
- `src/pages/CreateAccount.jsx`: add an optional Email field to the account-creation form, passed through to `createAccount`.
- `src/pages/AdminPanel.jsx` (Accounts tab): add an inline-editable email field per account row, saved via the new `updateAccountEmail`. **Changed based on challenger finding:** the Accounts tab today is display-text-plus-action-buttons only (`name`, created date, `Reset PIN`/`Make Tutor`/`Deactivate` buttons — no inputs, no inline-edit state of any kind); there is no existing inline-edit pattern in that tab to extend. The closest real precedent in this file is the Rates tab's `editingRates` controlled-input-plus-save/cancel pattern — this feature introduces the Accounts tab's first inline-edit field, modeled on that Rates tab shape (a small local edit-state per row, an input, a save action), not a reuse of something already in Accounts.
- `src/services/authService.js`: `createAccount` wrapper passes the new optional `email` through; new `updateAccountEmail(userId, email, currentUser)` wrapper.
- `src/services/leadsService.js`: `createLead` wrapper passes through `tentativeTutor`/`tentativeAt`; new `confirmLeadScheduling(leadId, scheduledTutor, scheduledTutorEmail, scheduledAt, currentUser)` wrapper.

### Out of Scope

- Changing the standalone Mark Scheduled modal or `markLeadScheduled` in any way — untouched, still used for leads scheduled the pre-existing way.
- Retroactively backfilling emails for existing tutor accounts — the new field is simply blank until an owner fills it in via the new editable field; the tutor email in `confirmLeadScheduling` is skipped (not sent) if blank, not an error.
- SMS or any non-email notification channel.
- A real calendar/schedule view — separate, already-planned chunk.
- Recurring/multi-week booking.

### Flagged Assumptions

- **Assumption:** The 24h/48h post-confirmation escalation clock is measured from `confirmedAt` (when the owner confirms with the tutor), not from the original waiver-send time at lead creation.
  - **Reasoning:** The client email that states the 24-hour contingency is the confirmation email, not the earlier waiver email — the concrete promise ("you're booked, contingent on signing within 24h") is made at confirmation, so that's the most natural clock start.
  - **Risk if wrong:** If the owner actually wants the clock to start at the original waiver send (i.e., total time-to-sign is capped regardless of how long confirmation took), a lead where confirmation took a while would get less real time to sign than intended. Low-risk to adjust later — it's one field reference (`confirmedAt` vs `waiverSentAt`) in one new scheduled function.
- **Assumption:** Cancellation emails only go to the tutor if an email is on file for them (silently skipped otherwise, not an error) — since no tutor has one yet today.
  - **Reasoning:** Matches the "Out of Scope" decision not to force a data-backfill as a prerequisite for this feature working at all.
  - **Risk if wrong:** A tutor with no email on file won't be notified of a cancellation and would need a phone call instead — same real-world gap that already exists for every notification in this app before this feature.

### Research Discoveries

- **Discovery:** No tutor (or any user) has an email address stored anywhere in this codebase.
  - **Impact:** Adding this field is a genuine prerequisite, not an optional nice-to-have — without it, "email the tutor" cannot be implemented at all. Scoped as a small, additive change (new optional field + one new small Cloud Function + one new editable UI field) rather than a larger identity/profile overhaul.
- **Discovery:** `markLeadScheduled`'s existing behavior (read directly: `functions/index.js:1934-1985`) sends exactly one email, to the owner-notification address, with different copy than what this feature needs.
  - **Impact:** Confirms the decision to add a new function rather than modify this one — the existing, already-shipped standalone Mark Scheduled flow's behavior must not change.

---

## Reuse Inventory

Must reuse — do not recreate:
- `getAuthorizedOwner`, `getLeadRef`, `sendEmailViaResend`, `escapeHtml` (functions/index.js) — every new Cloud Function reuses these exactly as the existing lead functions do.
- The claim-then-act-with-rollback-on-email-failure shape from `sendWaiverEmail`/`sendLeadWaiverReminders` — reused for both `confirmLeadScheduling` and `sendConfirmedSessionEscalation`, not a new pattern.
- `matchesTutor`, `formatHourLabel`, `Modal`, `getNextWeekdayOccurrence`-style day/hour picker (from the prior revision of this spec, still valid) — all reused as already planned.
- `createLead`'s existing email-format validation regex — reused for `updateAccountEmail`'s validation.
- The existing "Mark Scheduled" modal's tutor `<select>` markup — reused for the confirm-modal's "Edit" mode, not a new picker UI.

Can extend:
- `functions/index.js`'s `createLead` — two new optional params.
- `src/pages/ClientIntake.jsx` — new pick state, pick-aware submit, new confirm modal, new Canceled bucket.
- `src/pages/CreateAccount.jsx`, `src/pages/AdminPanel.jsx`, `src/services/authService.js` — new email field, collected and editable.

---

## Implementation Plan

### Step 1: Tutor email field
- **Files:** modify `functions/index.js`, `src/pages/CreateAccount.jsx`, `src/pages/AdminPanel.jsx`, `src/services/authService.js`.
- **Modify details:** Add an optional Email input to `CreateAccount.jsx`'s form, passed through `createAccount` (client wrapper + the existing `exports.createAccount` Cloud Function, which needs one new optional field accepted and stored — validate with the same email regex `createLead` uses, or allow blank). Add `exports.updateAccountEmail` (owner-gated, plain update, validates email format or blank) and its `authService.js` wrapper. In `AdminPanel.jsx`'s Accounts tab, add an inline-editable email field per row (matching the existing inline-edit affordances already in that tab), saved via the new function.
- **Reuse:** the email-format regex already used by `createLead`; the Rates tab's `editingRates` controlled-input-plus-save pattern as the model for this new Accounts-tab inline edit (not an existing Accounts-tab pattern — see UI Changes).
- **Watch out:** `createAccount`'s existing required-field validation must not start requiring email — it stays optional.

### Step 2: `leads` schema additions + `createLead` tentative pick
- **Files:** modify `functions/index.js`.
- **Modify details:** Add `tentativeTutor: null, tentativeAt: null, confirmedAt: null, cancelReminderSentAt: null` to `createLead`'s default lead object; accept optional `tentativeTutor`/`tentativeAt` from `request.data` and use them instead of `null` if provided (trimmed, same as other string fields).
- **Reuse:** existing `lead` object construction pattern.
- **Watch out:** none — purely additive.

### Step 3: `confirmLeadScheduling` Cloud Function
- **Files:** modify `functions/index.js`.
- **Modify details:** New function per API Changes above — claim-then-act transaction (no network calls inside it, matching every other lead-mutating transaction in this file, claiming only from exact-match `status === 'new' || status === 'waiver_sent'`), then, gated on the claim succeeding: send the client email (required — if this throws, the function itself throws, surfacing a clear error to the UI, since the lead is now `'scheduled'` with nobody told and that's a real problem the owner needs to know about immediately, not silently swallow); then, in a SEPARATE try/catch, send the tutor email if an address was provided — **changed based on challenger finding:** if this second send throws, catch it, `console.error` it, and return `{ success: true, tutorNotified: false }` rather than letting the exception propagate — the primary outcome (lead scheduled, family told) already succeeded and shouldn't be reported as a failure; the client-side handler (Step 5) surfaces `tutorNotified: false` as a distinct, visible note ("Scheduled and the family was notified — but the tutor email failed to send, call them directly") so this failure mode is never silent. Compare `scheduledAt`/`scheduledTutor` against the lead's `tentativeAt`/`tentativeTutor` (read from the lead snapshot inside the transaction, returned alongside the claim result) to decide whether to include the "this is a different time/tutor than discussed" language in the client email.
- **Reuse:** `sendEmailViaResend`, `escapeHtml`, the claim-then-act shape from `sendWaiverEmail` (for the transaction only — the two-email-with-independent-failure-handling shape after it is new, not reused from anywhere, since no prior function in this app sends two emails from one action).
- **Watch out:** don't put either email send inside the transaction — same rollback-safety reasoning as every other email-sending function in this file already documents. Keep the client-email failure and tutor-email failure handling genuinely separate (different try/catch blocks) — don't let one shared catch block swallow both, which would hide a client-notification failure behind the "tutor email is best-effort" reasoning that only applies to the tutor email.

### Step 4: `sendConfirmedSessionEscalation` scheduled function
- **Files:** modify `functions/index.js`.
- **Modify details:** New `onSchedule`, `{ schedule: 'every 2 hours', timeZone: 'UTC' }`, querying `status === 'scheduled'` leads (single-field, no composite index needed) and filtering `!waiverSigned` in-memory (matching `sendLeadWaiverReminders`'s existing style). Two tiers, both claim-then-act with rollback-on-email-failure: 24h-since-`confirmedAt` reminder (claims by checking `cancelReminderSentAt` is still unset), 48h-since-`confirmedAt` cancellation (claims by checking `cancelReminderSentAt` IS set and `status` is still `'scheduled'`) — sends cancellation emails to client and, if present, tutor.
- **Reuse:** the exact tier/claim/rollback shape from `sendLeadWaiverReminders` — a new function with a different cadence and target status, not a new pattern.
- **Watch out:** confirm the query (`status === 'scheduled'`) can never overlap with `sendLeadWaiverReminders`'s query (`status === 'waiver_sent'`) for the same lead at the same time — they're mutually exclusive status values by construction, but verify this explicitly since it's the core safety argument for having two independent scheduled functions instead of one.

### Step 5: Client Intake — pick-before-creation + confirm modal
- **Files:** modify `src/pages/ClientIntake.jsx`.
- **Modify details:** Add `pickedTutor`/`pickedAt` state, set by clicking a Find a Tutor slot (available at all times, not gated on lead creation). `handleCreateLead`: pass `tentativeTutor`/`tentativeAt` to `createLead` if picked; on success, if a tutor was picked, call `sendWaiverEmail` for the new lead and open the new confirm modal (state: `confirmLead`, `confirmTutor`, `confirmAt`) instead of the plain success/reset path. Confirm modal: "Edit" toggles an inline tutor/time picker (reusing the Mark Scheduled modal's `<select>` markup); "Confirm" calls `confirmLeadScheduling` with the current (possibly edited) tutor/time plus that tutor's email (looked up from `activeTutors`). **Changed based on challenger finding — this function's own result shape (Step 3) drives the UI outcome, not a reused error-handling pattern:** on success, close the modal and refresh; if the response has `tutorNotified: false`, show a distinct, visible note ("Scheduled and the family was notified — but the tutor email failed to send, call them directly") rather than a generic success message; if the call itself throws (the transaction claim failed, or the client email failed), show the actual thrown error and leave the modal open so staff can retry.
- **Reuse:** `matchesTutor`, `Modal`, the existing Mark Scheduled modal's tutor-select markup, `leadsService.js`'s wrapper pattern.
- **Watch out:** if a tutor was NOT picked, `handleCreateLead` must behave exactly as it does today (no auto-waiver-send, no confirm modal) — this is a pure addition on the picked-tutor branch, not a change to the unpicked-tutor path.

### Step 6: Canceled bucket
- **Files:** modify `src/pages/ClientIntake.jsx`.
- **Modify details:** Add `canceled: 'Canceled'` to `STATUS_LABELS` and `'canceled'` to `STATUS_ORDER`; render it the same read-only way `'lost'` already renders (no actions, just a list).
- **Reuse:** the existing `'lost'` bucket's render branch as the template.
- **Watch out:** none.

### Final Step: Lint + Build
- Run `npm run lint` — must pass.
- Run `npm run build` — must pass.
- Fix any issues and rerun until both pass.

---

## Quality Criteria

- [ ] `markLeadScheduled` is byte-for-byte unchanged in this diff — verify with `git diff` on that specific function.
- [ ] `confirmLeadScheduling`'s transaction claims only from exact-match `status === 'new' || status === 'waiver_sent'`, not a weaker "not already scheduled" check — verify directly against the actual condition in the code. **Added based on challenger finding.**
- [ ] `confirmLeadScheduling`'s transaction contains no network calls (no `sendEmailViaResend` inside it) — both emails are sent after the transaction resolves, gated on the claim succeeding.
- [ ] The client email and tutor email in `confirmLeadScheduling` are sent in SEPARATE try/catch blocks — a tutor-email failure is caught and reported via `tutorNotified: false` in the response, not thrown; a client-email failure DOES throw (surfaced as a real error), since it's the primary outcome. **Added based on challenger finding.**
- [ ] `sendConfirmedSessionEscalation` and `sendLeadWaiverReminders` query mutually exclusive `status` values (`'scheduled'` vs `'waiver_sent'`) — verify directly, confirming a lead can never be double-processed by both in the same run.
- [ ] The "different time/tutor than discussed" client-email language only appears when `scheduledAt`/`scheduledTutor` actually differ from `tentativeAt`/`tentativeTutor` — not unconditionally.
- [ ] Tutor emails (confirmation and cancellation) are skipped, not errored, when no tutor email is on file.
- [ ] `handleCreateLead`'s existing no-tutor-picked path is unchanged — no auto-waiver-send, no confirm modal, when `pickedTutor` is unset.
- [ ] `updateAccountEmail` validates email format (or accepts blank) — doesn't accept arbitrary strings.
- [ ] The new `'canceled'` status is rendered read-only, matching the existing `'lost'` bucket's treatment — no actions available on a canceled lead.
- [ ] `npm run lint` and `npm run build` both pass with no new warnings introduced by this feature's files.
