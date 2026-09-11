# Client Intake Spec

## Executive Summary

This adds an owner-only "Client Intake" screen to TimeKiosk that lets staff turn a phone call into a tracked lead: a phone-script reference, an intake form (contact info, student age/grade, subject, reason, availability), and a simple pipeline (New Lead → Waiver Sent → Scheduled, with a Tour Scheduled branch and a Lost terminal state). It's backed by a new `leads` Firestore collection, a new `leadsService.js`, a handful of new owner-gated Cloud Functions, and a new scheduled Cloud Function that auto-reminds leads stuck on the waiver every 24 hours (twice) before marking them Lost. When a lead's first session is scheduled, an email fires to a configurable notification address so the owner can personally call the family. This touches roughly 8 files (2 new, 6 modified) and does not touch Mailchimp, QuickBooks, e-signature, or tutor-availability data — those are explicitly out of scope and were split into separate future brain-dumps. The main risk is the scheduled reminder function racing with an owner manually advancing the same lead at the same time; the plan uses an atomic Firestore transaction (claim-then-act, not a side effect inside the transaction) to make that safe. Because leads carry a child's age/grade and a family's contact info — the first PII this app has ever stored — the `leads` collection is fully locked down (no direct client reads at all, unlike every existing collection in this app); the owner-only screen reads leads through a new authorized Cloud Function instead of a live Firestore subscription.

**Changed based on challenger finding:** the executive summary, rules approach, and email-ordering description above were revised after a plan-challenge round found two real duplicate-email bugs and a PII-exposure gap — see the "Changed based on challenger finding" notes throughout this document.

---

## Spec

### Feature Description

An owner opens a new "Client Intake" screen (separate from the existing PIN-gated `AdminPanel`, but reusing the same owner-role check). They see:
- A static, always-visible **phone script** reference card to read from during the call.
- A **"New Lead"** button opening a form modal: contact name, phone, email, student name, student age, student grade, subject, reason for calling, availability, notes.
- A list of leads grouped by pipeline stage, each with stage-appropriate actions:
  - **New Lead** → "Send Waiver" (emails the family a waiver/placeholder-signing notice, moves to Waiver Sent, starts the 24-hour clock) or "Schedule Tour" (captures a tour date/time, moves to Tour Scheduled).
  - **Waiver Sent** → "Mark Scheduled" (owner enters tutor name + session date/time once the waiver is back and the tutor is confirmed by phone; this fires the owner-notification email and clears the hold) or "Mark Lost" (manual opt-out).
  - **Scheduled / Tour Scheduled / Lost** → read-only.
- Every new lead is flagged for the mailing list (`mailingListStatus: 'not_synced'`) so a future Mailchimp integration has something to pick up — no real Mailchimp API call is made in this pass.

### Architecture Decisions

- **Separate screen, not an `AdminPanel` tab** — the user explicitly asked for a separate screen. It's reached from a new owner-only button on `Dashboard.jsx` (same `isAdmin(user)` gate already used for the existing "Admin" button at `src/pages/Dashboard.jsx:788`), and rendered via a new `currentView === 'clientIntake'` branch in `src/App.jsx`, mirroring the existing `currentView === 'admin'` branch (`src/App.jsx:159-164`).
- **Owner-only enforced server-side, not just client-side** — confirmed via Architecture Scout: `AdminPanel` itself has no client-side role gate; every sensitive mutation instead calls `getAuthorizedOwner` (`functions/index.js:365`) inside its Cloud Function. All lead-mutating Cloud Functions in this feature do the same, so a non-owner can't bypass the client-side button by calling the function directly.
- **Leads stay a separate collection forever, never auto-promoted to `students`** — per grilling, a lead only becomes a real `students` record once the waiver/agreement is actually signed and the owner takes that separate, manual action (out of scope here — the existing "Add Student" flow in `studentsService.js` already covers that, unchanged).
- **No real Mailchimp/QuickBooks/e-signature calls** — per grilling, these are stubbed as a status field only (see Data Model). Building actual API stub *functions* with no real effect was considered and rejected — a no-op function is dead weight and would fail the "every function needs a caller that does something" bar; a plain field is enough to make the future integration visible and gives the UI something to show ("Not yet synced to Mailchimp").
- **Reminder emails bypass `sendReportEmail`'s owner-authorization check** — `sendReportEmail` (`functions/index.js:709`) calls `getAuthorizedOwner` first, which requires a live owner PIN session. The scheduled reminder function runs with no user session at all, so it cannot call `sendReportEmail` as-is. Instead, the Resend-calling body of `sendReportEmail` (`functions/index.js:734-770`) is extracted into an internal helper `sendEmailViaResend({ toEmail, subject, htmlBody, fromEmail })` that both `sendReportEmail` (after its existing auth check) and the new scheduled function (server-initiated, no client input, safe by construction) call. This was confirmed directly by reading `functions/index.js:709-771` — the Reuse Finder's suggestion to "add a dedicated internal helper" is correct and necessary, not just an optimization.
- **The first-session owner-notification email reuses `sendReportEmail` as-is** — this action is owner-triggered from the Client Intake screen (owner is already in an authenticated session), so it goes through the existing callable exactly like the billing-report email does in `customerEmailService.js`. No new email-sending Cloud Function is needed for this one.
- **Every email send happens AFTER its status transition is atomically claimed, never inside the transaction body, and never before it.** **Changed based on challenger finding:** the original plan had `sendWaiverEmail` send the email first and only transact the status change afterward (so two concurrent calls would both send the real email before either write landed — a duplicate-email bug), and had `markLeadScheduled` send the notification email *inside* its transaction body (Firestore transactions automatically retry their callback on write contention, so a retried transaction would re-send the email — a second duplicate-email bug, confirmed by reading actual transaction usage in `functions/index.js:1045-1100` and `studentsService.js:26`, none of which contain a network call inside the transaction body). The corrected pattern for every one of these functions is: (1) run a transaction that reads the current doc and, only if it's in the expected prior state, atomically writes the new status/flag — this transaction has no side effects, only Firestore reads/writes; (2) after the transaction resolves, if — and only if — it reports that THIS call actually made the change (not a no-op because the doc was already in the target state), send the email. A no-op transaction result means "someone else already did this" and the caller must not send anything.
- **`leads` is fully locked down in `firestore.rules` (`allow read, write: if false`), not the `read: true, write: false` pattern used elsewhere.** **Changed based on challenger finding:** this app has no Firebase Auth — Firestore rules can't check `request.auth` at all, so `read: true` on any collection means literally anyone with the app's public web config can read it with zero authentication. Every existing `read: true` collection exposes only employee-operational data (hours, names, roles); `leads` would be the first collection to expose third-party PII, including a minor's age and grade. Since the owner-only screen was already going to call Cloud Functions for every mutation, it now also calls a new owner-gated `listLeads` Cloud Function to read the list, instead of a direct client-side Firestore subscription — no legitimate caller needs direct read access at all.

### Data Model Changes

New Firestore collection `leads`, one document per lead:

```
{
  contactName: string,
  contactPhone: string,
  contactEmail: string,
  studentName: string,
  studentAge: string,
  studentGrade: string,
  subject: string,           // e.g. "Math", "Science", "History", "Other"
  reason: string,
  availability: string,      // freeform text, e.g. "Tues/Thurs after 4pm"
  notes: string,
  status: 'new' | 'waiver_sent' | 'scheduled' | 'tour_scheduled' | 'lost',
  mailingListStatus: 'not_synced',   // fixed value in this pass; future Mailchimp work reads/updates it
  createdAt: string (ISO),
  createdBy: string (user id),
  waiverSentAt: string (ISO) | null,
  reminderCount: number,             // 0, 1, or 2 — how many waiver reminders have gone out
  lastReminderAt: string (ISO) | null,
  scheduledTutor: string | null,     // freeform, no tutor DB per grilling
  scheduledAt: string (ISO) | null,  // first session date/time
  firstSessionNotifiedAt: string (ISO) | null, // set once, prevents double-sending the owner notification
  tourAt: string (ISO) | null,
  lostAt: string (ISO) | null,
  lostReason: 'no_waiver_response' | 'manual' | null
}
```

Settings doc (`settings/appSettings`, via existing `settingsService.js`) gets one new field:
```
leadNotifyEmail: string   // defaults to '' ; falls back to ownerEmail if blank when sending
```

### API Changes (Cloud Functions, `functions/index.js`)

- `sendEmailViaResend({ toEmail, subject, htmlBody, fromEmail })` — **internal helper, not exported**, extracted from the body of `sendReportEmail`. Called only OUTSIDE any transaction — never from within a `db.runTransaction` callback, and never before the transaction that gates whether it should be called at all (see Architecture Decisions).
- `exports.listLeads` (onCall) — owner-gated (`getAuthorizedOwner`). Input: `{ adminPin, ownerUserId, deviceId }`. Reads all `leads` docs ordered by `createdAt` descending and returns them as an array. **Changed based on challenger finding:** added because `leads` is now fully locked down in `firestore.rules` (no direct client reads) — this replaces what would have been a client-side `onSnapshot` subscription.
- `exports.createLead` (onCall) — owner-gated. Input: the full intake-form fields plus `{ adminPin, ownerUserId, deviceId }`. Writes a new `leads` doc with `status: 'new'`, `mailingListStatus: 'not_synced'`, `createdAt: now`, `createdBy: <the authorized owner's id>`. A plain `db.collection('leads').add(...)` — no transaction needed, there's no prior state to race against.
- `exports.sendWaiverEmail` (onCall) — owner-gated. Input: `{ leadId, adminPin, ownerUserId, deviceId }`. **Changed based on challenger finding — corrected ordering:** (1) run `db.runTransaction` that reads the lead; if `status !== 'new'`, the transaction makes no write and returns `{ claimed: false }`; otherwise it writes `status: 'waiver_sent'`, `waiverSentAt: now`, `reminderCount: 0` and returns `{ claimed: true }`. (2) Only if `claimed === true`, send the waiver-notice email to `contactEmail` via `sendEmailViaResend` (after the transaction, not inside it, and not before it). If `claimed === false` (a concurrent duplicate call already handled this lead), return a no-op success with no email sent.
- `exports.markLeadScheduled` (onCall) — owner-gated. Input: `{ leadId, scheduledTutor, scheduledAt, adminPin, ownerUserId, deviceId }`. **Changed based on challenger finding — corrected ordering:** (1) run `db.runTransaction` that reads the lead, writes `status: 'scheduled'`, `scheduledTutor`, `scheduledAt` unconditionally (this part isn't gated — the owner can update the tutor/time on an already-scheduled lead), and additionally checks `firstSessionNotifiedAt`: if unset, the SAME transaction sets `firstSessionNotifiedAt: now` and the transaction returns `{ shouldNotify: true }`; if already set, it returns `{ shouldNotify: false }` — this is the atomic claim, with no network call inside it. (2) After the transaction resolves, only if `shouldNotify === true`, read `settings/appSettings` and send the owner-notification email (to `settings.leadNotifyEmail || settings.ownerEmail`) via `sendEmailViaResend`. If Firestore retries the transaction body internally on contention, only the final successful attempt's `shouldNotify` value is acted on — the email send happens once, outside and after the transaction, never inside it.
- `exports.markLeadTourScheduled` (onCall) — owner-gated. Input: `{ leadId, tourAt, adminPin, ownerUserId, deviceId }`. Sets `status: 'tour_scheduled'`, `tourAt`. No email side effect, so a plain `.update()` is fine here — no transaction needed.
- `exports.markLeadLost` (onCall) — owner-gated. Input: `{ leadId, adminPin, ownerUserId, deviceId }`. Sets `status: 'lost'`, `lostAt: now`, `lostReason: 'manual'`. No email side effect, plain `.update()`.
- `exports.sendLeadWaiverReminders` (new `onSchedule`, `{ schedule: 'every 2 hours', timeZone: 'UTC' }`) — queries `leads` where `status == 'waiver_sent'`. For each doc, compute which tier applies (reminder #1 at 24h, reminder #2 at 48h, auto-lost at 72h, using `waiverSentAt`/`lastReminderAt` as today). **Changed based on challenger finding — corrected ordering, same claim-then-act pattern as above:** for whichever tier applies, (1) run `db.runTransaction` that re-reads the doc and, only if `status` and `reminderCount` still match what triggered this tier, atomically writes the tier's new `reminderCount`/`lastReminderAt` (or `status: 'lost'`, `lostAt`, `lostReason` for the final tier) and returns `{ claimed: true }`; otherwise returns `{ claimed: false }` (someone else — the owner, or a previous run of this same scheduled function — already moved this lead). (2) Only if `claimed === true` and the tier is a reminder (not the final auto-lost tier), send the reminder email via `sendEmailViaResend` after the transaction. The auto-lost tier sends no email.
  This gives each lead ~72 hours total (24h to first reminder, 24h to second, 24h to auto-lost) — consistent with "after two reminder emails they are moved to lost." The per-document transaction claim is the concurrency-safety measure: if the owner calls `markLeadScheduled`/`markLeadLost` on the same lead in the same window, whichever write lands first wins the claim and the other's transaction returns `claimed: false` — a no-op, not an error, and critically, no email is sent for the losing side either.

Client-side wrapper functions for all of the above live in the new `src/services/leadsService.js` (`httpsCallable` wrappers for `listLeads`, `createLead`, `sendWaiverEmail`, `markLeadScheduled`, `markLeadTourScheduled`, `markLeadLost` — mirroring `customerEmailService.js`'s existing `httpsCallable(functions, 'sendReportEmail')` shape). **Changed based on challenger finding:** there is no `onSnapshot`-based live subscription — see Architecture Decisions and Data flow note in UI Changes for how the list refreshes instead.

### UI Changes

- New file `src/pages/ClientIntake.jsx`: the full screen described above (script card, "New Lead" button + `Modal`-based intake form, status-grouped lead list with stage actions, each action opening a small `Modal` for its required inputs). **Changed based on challenger finding:** the lead list is fetched via the `listLeads` callable on mount and re-fetched after every mutating action (create/send-waiver/schedule/tour/lost) resolves — there is no live Firestore subscription, since `leads` has no direct client read access. This is an owner-only, low-traffic internal screen, so a fetch-on-mount-and-after-action refresh (no polling needed) is sufficient; a manual "Refresh" button is added for the case where two staff members might use it from different devices.
- `src/App.jsx`: add a `currentView === 'clientIntake'` branch rendering `ClientIntake`, mirroring the `'admin'` branch at lines 159-164; also add the same owner-only guard used at line 60 (`if (currentView === 'clientIntake' && user.role !== 'owner') setCurrentView('dashboard')`).
- `src/pages/Dashboard.jsx`: add a new owner-only button next to the existing "Admin" button (same `isAdmin(user)` conditional block at line 788) that calls a new `onNavigateClientIntake` prop / `setCurrentView('clientIntake')`, following the exact pattern of the existing admin-navigation button.
- `src/pages/AdminPanel.jsx`: add one new field, "Lead Notification Email," to the existing "Admin Settings" modal (same form as the `ownerEmail` field at lines 1646-1661), wired through the existing `settings`/`handleSaveSettings` state already present in this file — no new settings UI surface, just one more input in the existing form.

### Out of Scope

- Website funnel form (phone-only intake in this pass).
- Real Mailchimp, QuickBooks, or e-signature/DocuSign API integration — `mailingListStatus` is a static placeholder field, waiver "signing" is tracked only via the owner's manual "Mark Scheduled" action, no card-on-file collection.
- Tutor database / tutor-availability tracking — tutor is a freeform text field on the lead, no conflict-checking.
- Calendar/room-reservation integration — a "Scheduled" lead does not appear on the existing room/calendar views.
- Auto-promoting a lead into the `students` collection — that remains a fully separate, manual action via existing `studentsService.js`.

### Flagged Assumptions

- **Assumption:** The "Send Waiver" action sends a real email now (via Resend) containing placeholder waiver instructions ("we'll be in touch with a link to sign" / "please call us to complete your waiver"), since there's no real e-signature link to include yet.
  - **Reasoning:** Grilling confirmed automatic emails for reminders but didn't specify exact waiver-email copy, and the e-sign integration itself is explicitly out of scope.
  - **Risk if wrong:** If the owner actually wants no email sent until e-signature is wired up, this sends a premature/confusing email to a family. Low risk to fix — it's one email template string to change or remove later.
- **Assumption:** `leadNotifyEmail` falls back to the existing `ownerEmail` setting when blank, rather than being a required field.
  - **Reasoning:** Minimizes new required setup for a first-time deploy of this feature; grilling said "configurable somewhere maybe in settings," not "must always be filled in."
  - **Risk if wrong:** If the owner wants the notification to always go to a different address than billing reports, they must remember to fill in the new field — a one-time setup step, not a functional bug.
- **Assumption:** The reminder cadence is exactly 24h → 24h → 24h (three checkpoints, first two send emails, third marks Lost), evaluated by a function running every 2 hours.
  - **Reasoning:** User said "every 2 hourly cron is good" and "after two reminder emails they are moved to lost," without specifying the exact hour count between reminder #2 and Lost.
  - **Risk if wrong:** If the owner actually wanted Lost to fire immediately after reminder #2 (not 24h later), a lead stays in "Waiver Sent" up to 24h longer than expected before disappearing into Lost. Easy one-line schedule change if wrong.

### Research Discoveries

- **Discovery:** `sendReportEmail` (the only existing email-sending Cloud Function) requires `getAuthorizedOwner`, which needs an active owner PIN session — something a scheduled (cron) function never has.
  - **Impact:** The plan extracts the Resend-calling logic into an internal, unexported helper (`sendEmailViaResend`) so the scheduled reminder function can send email without an owner session, while `sendReportEmail` keeps its existing auth check for client-triggered sends. Without this, the reminder feature would be impossible to build without either weakening `sendReportEmail`'s auth (a security regression) or duplicating the Resend-calling code (tech debt).
- **Discovery:** There is no client-side role gate on `AdminPanel.jsx` itself — all owner-only enforcement in this codebase happens server-side, inside Cloud Functions, via `getAuthorizedOwner`.
  - **Impact:** Every new lead-mutating Cloud Function must call `getAuthorizedOwner` itself; a client-side-only check on the new `ClientIntake` screen would be cosmetic, not a real access control (consistent with how the rest of the app already works, so no new pattern is introduced).
- **Discovery:** `escapeHtml` is duplicated verbatim across `src/services/resendService.js` and `src/services/customerEmailService.js` — there's no shared email-utils module.
  - **Impact:** Rather than adding a third copy for the new lead emails, this plan extracts `escapeHtml` into a small shared `src/services/emailUtils.js` and updates the two existing files to import from it, then uses it in the new `leadsService.js` as well. This is a small, low-risk dedup that the feature would otherwise make worse by adding a third copy.
- **Discovery:** `firestore.rules` locks down all sensitive collections (`timeEntries`, `sessions`, `roomReservations`) to `read: true, write: false`, forcing every write through an authorized Cloud Function; only low-sensitivity collections (`students`, `rates`) are `read: true, write: true`.
  - **Impact:** Since leads carry PII (phone, email, child's age/grade) and every mutation already has a dedicated owner-gated Cloud Function in this plan, `leads` gets the locked-down pattern (`read: true, write: false`) rather than the open one — consistent with how the codebase already treats sensitive data, and it costs nothing extra since no client code needs direct writes.
- **Discovery:** One unrelated in-progress local branch, `claude/tutor-availability-subjects-39e948`, exists but has no open PR and wasn't confirmed merged.
  - **Impact:** No file overlap was found with this feature's file list, so no plan change — noted here only so execution can double-check `git log` right before starting in case that branch lands first.

---

## Reuse Inventory (from Reuse Finder)

Must reuse — do not recreate:
- `isAdmin(user)` — `src/services/authService.js:272` — owner-role check, used for the new screen's client-side nav gate (cosmetic, matching existing pattern).
- `getAuthorizedOwner` — `functions/index.js:365` — server-side owner authorization; every new lead-mutating Cloud Function calls this first.
- `sendReportEmail` — `functions/index.js:709` — reused as-is for the client-triggered first-session owner-notification email.
- Resend-calling body of `sendReportEmail` (`functions/index.js:734-770`) — extracted into new internal helper `sendEmailViaResend`, reused by both `sendReportEmail` and the new scheduled reminder function.
- `escapeHtml` (currently duplicated in `src/services/resendService.js` and `src/services/customerEmailService.js`) — consolidated into new `src/services/emailUtils.js`, imported everywhere it's needed including the new lead emails.
- Settings doc pattern — `src/services/settingsService.js` (`SETTINGS_DOC`, `DEFAULT_SETTINGS`, `getSettings`/`subscribeToSettings`/`updateSettings`) — `leadNotifyEmail` is added as one more field on the existing doc, not a new collection.
- Scheduled-function pattern — `functions/index.js:819` (`syncRoomBlockInstancesDaily`) and `:827` (`autoClockOutTimeEntries`), both using `onSchedule` from `firebase-functions/v2/scheduler` — the new `sendLeadWaiverReminders` follows the same shape.
- `Modal` — `src/components/Modal.jsx` — used for the intake form and every stage-action mini-form.
- `getAppTimezone()` and Luxon `DateTime` — already imported/used in `functions/index.js` (e.g. `autoClockOutTimeEntries`) — reused for time-window math in `sendLeadWaiverReminders`.
- Firestore transaction pattern with NO side effects inside the callback — `functions/index.js:1045-1100` (`clockIn`/`clockOut`) and `src/services/studentsService.js:26` (`addStudent`) — confirmed by reading these directly; every new claim-then-act transaction in this feature follows this same shape (reads/writes only inside the transaction, network calls only after it resolves). **Added based on challenger finding.**

Can extend:
- `src/services/settingsService.js` — add `leadNotifyEmail: ''` to `DEFAULT_SETTINGS`.
- `firestore.rules` — add a new `match /leads/{leadId} { allow read, write: if false; }` block. **Changed based on challenger finding:** fully locked down (not `read: true, write: false` like `timeEntries`/`sessions`) — see Architecture Decisions for why.
- `src/pages/AdminPanel.jsx` — add one input field to the existing "Admin Settings" modal.
- `src/pages/Dashboard.jsx` — add one new owner-only nav button next to the existing "Admin" button.
- `src/App.jsx` — add one new `currentView` branch mirroring the existing `'admin'` branch.

---

## Implementation Plan

### Step 1: Extract shared email helpers
- **Files:** create `src/services/emailUtils.js`; modify `src/services/resendService.js`, `src/services/customerEmailService.js`.
- **Modify details:** Move the `escapeHtml` function (identical in both files) into `emailUtils.js` as a named export. In `resendService.js` and `customerEmailService.js`, delete the local definition and `import { escapeHtml } from './emailUtils';` instead. Also move `escapeCsvCell` from `customerEmailService.js` into `emailUtils.js` since it's a general-purpose text-safety helper the new `leadsService.js` may also want later (no behavior change, just relocation).
- **Reuse:** the existing `escapeHtml`/`escapeCsvCell` implementations verbatim — no logic changes, pure extraction.
- **Watch out:** both source files were touched in `customerEmailService.js`'s own recent history (CSV formula-injection fix, commit `a407ae8`) — diff carefully to confirm the extracted function is byte-for-byte identical to both existing copies before deleting either.

### Step 2: Extract `sendEmailViaResend` helper in Cloud Functions
- **Files:** modify `functions/index.js`.
- **Modify details:** Above `exports.sendReportEmail` (line 709), add an unexported async function `sendEmailViaResend({ toEmail, subject, htmlBody, fromEmail, pdfBase64, pdfFilename })` containing the exact body currently at lines 728-770 (secure-settings lookup, Resend fetch, error handling, return `result || {}`). Update `sendReportEmail` (lines 709-771) to keep its existing input validation and `getAuthorizedOwner` call, then delegate to `sendEmailViaResend(...)` for everything after validation.
- **Reuse:** the Resend-calling logic is moved, not rewritten — same error handling (`HttpsError('unavailable', ...)`, `HttpsError('internal', ...)`), same secure-settings read pattern.
- **Watch out:** `functions/index.js` was recently changed (commit `9f436a5`, part of just-merged PR #6) — re-read the current file before editing since line numbers may have shifted slightly since research was done.

### Step 3: Firestore rules for `leads`
- **Files:** modify `firestore.rules`.
- **Modify details:** Add a new `match /leads/{leadId} { allow read, write: if false; }` block after the `students` block (line 90), with a comment explaining that leads carry family/child PII and are Cloud-Functions-only in both directions (no direct client read, unlike every other collection in this file) — every read and write goes through the owner-gated Cloud Functions added in Step 4. **Changed based on challenger finding:** fully locked down, not the `read: true, write: false` pattern — this app has no `request.auth`, so `read: true` would mean unauthenticated public read access to children's ages/grades and parents' contact info. **No `firestore.indexes.json` change is needed:** the two server-side queries this feature adds (`listLeads`'s `orderBy('createdAt', 'desc')` alone, and `sendLeadWaiverReminders`'s `where('status', '==', 'waiver_sent')` alone) are each single-field, which Firestore auto-indexes — confirmed by checking that every existing entry in `firestore.indexes.json` only covers queries that combine an equality filter with a *differently*-ordered field, which nothing in this feature does.
- **Reuse:** existing rule-block structure/comment style.
- **Watch out:** `firestore.rules` was recently changed (commit `b23b59c`, "Harden PIN auth") — re-read the current file before editing.

### Step 4: Lead-mutating Cloud Functions
- **Files:** modify `functions/index.js`.
- **Modify details:** Add after `sendEmailViaResend`/`sendReportEmail` (near the other `onCall` exports, e.g. after `updateResendApiKey`). Add a small inline `escapeHtml` helper local to `functions/index.js` if one doesn't already exist there (confirm first — `functions/` and `src/` are separate Node packages that don't share modules in this repo, so the new `src/services/emailUtils.js` from Step 1 is NOT reachable from here; do not attempt to require it). Then:
  - `exports.listLeads` — validates nothing beyond auth, calls `getAuthorizedOwner`, reads all `leads` docs ordered by `createdAt` descending, returns them as a plain array. **Added based on challenger finding** (replaces client-side `onSnapshot`, since `leads` has no direct read access per Step 3).
  - `exports.createLead` — validates required intake fields, calls `getAuthorizedOwner`, writes a new `leads` doc via `db.collection('leads').add({...fields, status: 'new', mailingListStatus: 'not_synced', createdAt: now, createdBy: authorizedOwner.id})`. Plain write, no transaction — there's no prior lead state to race against.
  - `exports.sendWaiverEmail` — validates `leadId`, calls `getAuthorizedOwner`. **Changed based on challenger finding — claim-then-act, not send-then-write:** runs `db.runTransaction` that reads the lead; if `status !== 'new'` the transaction does no write and the function returns without sending anything; if `status === 'new'` the transaction writes `status: 'waiver_sent', waiverSentAt: now, reminderCount: 0` and the transaction's return value signals success. Only after the transaction resolves successfully does the function call `sendEmailViaResend` to send the waiver-notice email to the lead's `contactEmail` (body escaped via the new inline `escapeHtml`). The transaction contains no network call.
  - `exports.markLeadScheduled` — validates `leadId`, `scheduledTutor`, `scheduledAt`, calls `getAuthorizedOwner`. **Changed based on challenger finding — claim-then-act:** runs `db.runTransaction` that reads the lead, writes `status: 'scheduled'`, `scheduledTutor`, `scheduledAt` (unconditional — always applied), and additionally checks `firstSessionNotifiedAt`: if unset, the same transaction (still no network call) sets `firstSessionNotifiedAt: now` and returns `{ shouldNotify: true }`; if already set, returns `{ shouldNotify: false }`. After the transaction resolves, only if `shouldNotify === true`, read `settings/appSettings` directly and send the notification email (to `settings.leadNotifyEmail || settings.ownerEmail`) via `sendEmailViaResend`.
  - `exports.markLeadTourScheduled` — validates `leadId`, `tourAt`, calls `getAuthorizedOwner`, plain `.update()` setting `status: 'tour_scheduled'`, `tourAt` — no transaction needed, no email side effect.
  - `exports.markLeadLost` — validates `leadId`, calls `getAuthorizedOwner`, plain `.update()` setting `status: 'lost'`, `lostAt: now`, `lostReason: 'manual'` — no transaction needed, no email side effect.
- **Reuse:** `getAuthorizedOwner`, `sendEmailViaResend` (Step 2), `getRateLimitKeyFromRequest` (used by every other owner-gated callable in this file for consistent rate-limiting), the no-side-effects-inside-a-transaction pattern confirmed in `clockIn`/`clockOut` (`functions/index.js:1045-1100`).
- **Watch out:** every one of these needs the SAME `getAuthorizedOwner({ adminPin, ownerUserId, deviceId, rateLimitKey })` call signature already used by `sendReportEmail` and other callables — don't invent a different auth shape for these new functions. Do not put `sendEmailViaResend` calls inside any `db.runTransaction` callback — Firestore retries transaction callbacks on contention, which would re-send the email.

### Step 5: Scheduled reminder function
- **Files:** modify `functions/index.js`.
- **Modify details:** Add `exports.sendLeadWaiverReminders = onSchedule({ schedule: 'every 2 hours', timeZone: 'UTC' }, async () => { ... })` near `autoClockOutTimeEntries` (line 827). Query `db.collection('leads').where('status', '==', 'waiver_sent').get()` (single-field equality, no index needed). For each doc, compute which tier applies from hours elapsed since `waiverSentAt` (first reminder) or `lastReminderAt` (subsequent), using Luxon `DateTime` exactly like `autoClockOutTimeEntries` does. **Changed based on challenger finding — claim-then-act, not send-then-write:** for whichever tier applies, run `db.runTransaction` that re-reads the doc and, only if `status`/`reminderCount` still match what triggered this tier, atomically writes the tier's outcome (incremented `reminderCount` + `lastReminderAt`, or the final tier's `status: 'lost'`/`lostAt`/`lostReason`) with no network call inside the transaction, returning whether the claim succeeded. Only after the transaction resolves, and only if it succeeded AND the tier is a reminder (not the final auto-lost tier), call `sendEmailViaResend` to send that tier's reminder email.
- **Reuse:** `getAppTimezone()`, Luxon `DateTime`, `sendEmailViaResend` (Step 2), the `onSchedule`/`db.collection().where().get()` pattern from `autoClockOutTimeEntries`, the no-side-effects-inside-a-transaction pattern from Step 4.
- **Watch out:** this is a new scheduled function — confirm its name (`sendLeadWaiverReminders`) doesn't collide with anything and its schedule (`every 2 hours`) doesn't need to coordinate with the other two existing schedules (`0 5 * * *` and `every 5 minutes`) — confirmed by Conflict Detector there's no overlap risk since they touch different collections. Do not send the reminder email before or during the transaction — only after a successful claim.

### Step 6: `leadsService.js` (client-side data layer)
- **Files:** create `src/services/leadsService.js`.
- **Modify details:** **Changed based on challenger finding:** no `onSnapshot` subscription — `leads` has no direct client read access (Step 3), so this file is a thin `httpsCallable` wrapper layer only, mirroring `customerEmailService.js`'s `sendReportEmailCallable` shape: `listLeadsCallable = httpsCallable(functions, 'listLeads')` exposed as `async function listLeads({ adminPin, ownerUserId, deviceId })`, and the same wrapper shape for `createLead`, `sendWaiverEmail`, `markLeadScheduled`, `markLeadTourScheduled`, `markLeadLost` (all defined as Cloud Functions in Step 4).
- **Reuse:** `functions` from `../firebase/config`; `getCurrentDeviceId` from `authService.js` (needed to pass `deviceId` to each callable, same as `customerEmailService.js` does at line 282-283); the `httpsCallable` wrapper pattern from `customerEmailService.js`.
- **Watch out:** this file has no Firestore imports at all (`db`, `onSnapshot`, `query`, etc. are unused here) since every operation goes through a callable — don't import them out of habit from copying `studentsService.js`.

### Step 7: Settings — `leadNotifyEmail` field
- **Files:** modify `src/services/settingsService.js`, `src/pages/AdminPanel.jsx`.
- **Modify details:** In `settingsService.js`, add `leadNotifyEmail: ''` to `DEFAULT_SETTINGS` (no other change needed — `getSettings`/`updateSettings` already pass the whole object through). In `AdminPanel.jsx`, add a `leadNotifyEmail` state variable initialized the same way `ownerEmail` is (~line 35, ~line 125), and add one more input field to the "Admin Settings" modal form (~line 1646-1661), copying the existing `ownerEmail` field's markup/label/style and changing the label to "Lead Notification Email" with helper text "Where first-session notifications are sent (defaults to Owner Email if blank)." Ensure `handleSaveSettings` (the function backing this form, defined near line 389) includes `leadNotifyEmail` in the object it writes.
- **Reuse:** the entire existing `ownerEmail` field pattern in this modal — copy its structure exactly.
- **Watch out:** `AdminPanel.jsx` was very recently changed (commit `cfc596d`, PR #8) — re-read the current file before editing, the exact line numbers here are from research and may have drifted slightly.

### Step 8: `ClientIntake` screen
- **Files:** create `src/pages/ClientIntake.jsx`; modify `src/App.jsx`, `src/pages/Dashboard.jsx`.
- **Modify details:**
  - `ClientIntake.jsx`: a static phone-script card (plain text, e.g. greeting → ask reason/subject → ask student age/grade → ask availability → set expectations about next steps), a "New Lead" button opening a `Modal` with the intake form (all fields from the Data Model section, basic required-field validation), and a status-grouped list of leads with per-stage action buttons opening small `Modal`s for the extra inputs each action needs (`Modal`s for: nothing extra for "Send Waiver"/"Mark Lost" beyond a confirm; tutor name + datetime for "Mark Scheduled"; datetime for "Schedule Tour"). **Changed based on challenger finding:** the lead list is loaded by calling `leadsService.listLeads(...)` on mount (component-local `useState`/`useEffect`, not a subscription) and re-fetched after every mutating action resolves, plus a manual "Refresh" button. Every action calls the corresponding `leadsService.js` wrapper and passes `adminPin`/`ownerUserId`/`deviceId` the same way `AdminPanel.jsx`'s existing owner actions do (check `getCurrentDeviceId()` usage pattern at `customerEmailService.js:282-283` and mirror how `AdminPanel.jsx` sources `adminPin`/`ownerUserId` for its own owner-gated calls before wiring this up).
  - `src/App.jsx`: add `import ClientIntake from './pages/ClientIntake';` and a new block after the `'admin'` block (lines 159-164): `{currentView === 'clientIntake' && currentUser && (<ClientIntake user={currentUser} onBack={() => setCurrentView('dashboard')} />)}`. Add the owner-only redirect guard alongside the existing one at line 60: `if (currentView === 'clientIntake' && user.role !== 'owner') setCurrentView('dashboard');`.
  - `src/pages/Dashboard.jsx`: add a new button inside the existing `isAdmin(user) &&` block (line 788), calling a new prop (e.g. `onNavigateClientIntake`) that `App.jsx` passes down as `() => setCurrentView('clientIntake')`, matching how the existing Admin button is wired.
- **Reuse:** `Modal` (`src/components/Modal.jsx`), `isAdmin` (`authService.js:272`), the exact `currentView` state-machine pattern already in `App.jsx`, `leadsService.js` (Step 6).
- **Watch out:** `Dashboard.jsx` already has an `isAdmin(user) &&` block at line 788 with an existing button inside it — add the new button alongside the existing one inside that same conditional rather than adding a second separate conditional block.

### Final Step: Lint + Build
- Run `npm run lint` — must pass.
- Run `npm run build` — must pass.
- Fix any issues and rerun until both pass.

---

## Quality Criteria

- [ ] No new helper, utility, or component duplicates functionality that already exists in the codebase — every item from the Reuse Finder's "Must Reuse" list (`isAdmin`, `getAuthorizedOwner`, `sendReportEmail`, `Modal`, the settings doc pattern, the `onSchedule` pattern, `getAppTimezone`/`DateTime`) is imported, not recreated.
- [ ] `escapeHtml` and `escapeCsvCell` exist in exactly one place in `src/` (`src/services/emailUtils.js`) — `grep -rn "const escapeHtml" src/` returns exactly one hit, and `resendService.js`/`customerEmailService.js` both import it.
- [ ] Every new Cloud Function that mutates a `leads` document (`createLead`, `sendWaiverEmail`, `markLeadScheduled`, `markLeadTourScheduled`, `markLeadLost`) calls `getAuthorizedOwner` before any write — verifiable by reading each function body in `functions/index.js`.
- [ ] `sendEmailViaResend` is not exported from `functions/index.js` (it's an internal helper, not a client-callable) — `grep -n "exports.sendEmailViaResend"` returns nothing.
- [ ] No `db.runTransaction` callback in `functions/index.js` for this feature (`sendWaiverEmail`, `markLeadScheduled`, `sendLeadWaiverReminders`) contains a call to `sendEmailViaResend`, `fetch`, or any other network call — read each transaction callback body directly and confirm it contains only `transaction.get`/`transaction.set`/`transaction.update`, matching the existing `clockIn`/`clockOut` transactions' shape. **Added based on challenger finding** (a transaction retried on contention would otherwise re-send the email).
- [ ] For each of `sendWaiverEmail`, `markLeadScheduled`, and every tier of `sendLeadWaiverReminders`, the call to `sendEmailViaResend` appears textually AFTER the `db.runTransaction(...)` call resolves in the function body, and is conditioned on that transaction's return value indicating the claim succeeded (not sent unconditionally, and not sent before the transaction runs). **Added based on challenger finding** (the original ordering would send duplicate emails on a double-click/concurrent-call race).
- [ ] `markLeadScheduled` only sends the first-session notification email once per lead — verifiable by confirming the transaction checks `firstSessionNotifiedAt` is unset before flagging `shouldNotify: true`, sets it in that same transaction, and the email send is gated on the transaction's returned `shouldNotify` value.
- [ ] `firestore.rules` has a `match /leads/{leadId}` block with `allow read, write: if false` — fully locked down, not the `read: true, write: false` pattern used by `timeEntries`/`sessions`. **Changed based on challenger finding:** verify it is NOT `read: true`, since this app has no `request.auth` and a `read: true` collection here means unauthenticated public read access.
- [ ] `firestore.indexes.json` is NOT modified by this feature — both new server-side queries (`listLeads`'s `orderBy` alone, `sendLeadWaiverReminders`'s `where` alone) are single-field and need no composite index. **Changed based on challenger finding** (the original plan added an index with no query that used it).
- [ ] No client-side code anywhere in `src/` calls `onSnapshot`, `getDocs`, `getDoc`, `addDoc`, `setDoc`, or `updateDoc` against the `leads` collection directly — every lead read and write goes through a `listLeads`/`createLead`/`sendWaiverEmail`/`markLeadScheduled`/`markLeadTourScheduled`/`markLeadLost` callable in `leadsService.js`. **Added based on challenger finding.**
- [ ] The `ClientIntake` screen is reachable only via a button gated by `isAdmin(user)` in `Dashboard.jsx`, and `App.jsx` has a matching non-owner redirect guard for `currentView === 'clientIntake'` — grep both files to confirm the guard exists in both places, not just one.
- [ ] No dead code: every new exported function in `functions/index.js` and every new export in `leadsService.js` has at least one caller inside this PR — verify `listLeads`, `createLead`, `sendWaiverEmail`, `markLeadScheduled`, `markLeadTourScheduled`, `markLeadLost` are each called from `ClientIntake.jsx`.
- [ ] `npm run lint` and `npm run build` both pass with no new warnings introduced by this feature's files.

### Minor Notes from Challenger

- The original plan's `leads` composite index (`status ASC, createdAt DESC`) was unused by any query the plan actually describes — resolved above by dropping the index change entirely rather than adding an unused one.
