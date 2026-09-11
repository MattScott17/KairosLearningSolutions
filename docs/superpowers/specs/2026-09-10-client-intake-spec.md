# Client Intake Spec

## Executive Summary

This adds an owner-only "Client Intake" screen to TimeKiosk that lets staff turn a phone call into a tracked lead: a phone-script reference, an intake form (contact info, student age/grade, subject, reason, availability), and a simple pipeline (New Lead → Waiver Sent → Scheduled, with a Tour Scheduled branch and a Lost terminal state). It's backed by a new `leads` Firestore collection, a new `leadsService.js`, a handful of new owner-gated Cloud Functions, and a new scheduled Cloud Function that auto-reminds leads stuck on the waiver every 24 hours (twice) before marking them Lost. When a lead's first session is scheduled, an email fires to a configurable notification address so the owner can personally call the family. This touches roughly 8 files (2 new, 6 modified) and does not touch Mailchimp, QuickBooks, e-signature, or tutor-availability data — those are explicitly out of scope and were split into separate future brain-dumps. The main risk is the scheduled reminder function racing with a owner manually advancing the same lead at the same time; the plan uses a conditional Firestore update to make that safe.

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

- `sendEmailViaResend({ toEmail, subject, htmlBody, fromEmail })` — **internal helper, not exported**, extracted from the body of `sendReportEmail`. Both `sendReportEmail` and the new scheduled function call it.
- `exports.sendWaiverEmail` (onCall) — owner-gated (`getAuthorizedOwner`). Input: `{ leadId, adminPin, ownerUserId, deviceId }`. Loads the lead, sends a waiver-notice email to `contactEmail` via `sendEmailViaResend`, then sets `status: 'waiver_sent'`, `waiverSentAt: now`, `reminderCount: 0` — guarded by a Firestore transaction that only applies if the lead's current `status` is still `'new'` (prevents a double-send if the owner double-clicks or two tabs are open).
- `exports.markLeadScheduled` (onCall) — owner-gated. Input: `{ leadId, scheduledTutor, scheduledAt, adminPin, ownerUserId, deviceId }`. Sets `status: 'scheduled'`, `scheduledTutor`, `scheduledAt`. Then, only if `firstSessionNotifiedAt` is not already set, sends the owner-notification email (to `settings.leadNotifyEmail || settings.ownerEmail`) via `sendEmailViaResend` and sets `firstSessionNotifiedAt: now`.
- `exports.markLeadTourScheduled` (onCall) — owner-gated. Input: `{ leadId, tourAt, adminPin, ownerUserId, deviceId }`. Sets `status: 'tour_scheduled'`, `tourAt`.
- `exports.markLeadLost` (onCall) — owner-gated. Input: `{ leadId, adminPin, ownerUserId, deviceId }`. Sets `status: 'lost'`, `lostAt: now`, `lostReason: 'manual'`.
- `exports.sendLeadWaiverReminders` (new `onSchedule`, `{ schedule: 'every 2 hours', timeZone: 'UTC' }`) — queries `leads` where `status == 'waiver_sent'`. For each:
  - if `reminderCount === 0` and `now - waiverSentAt >= 24h`: send reminder #1 via `sendEmailViaResend`, then a **conditional update** (`db.runTransaction`, re-reading the doc and only writing if `status` is still `'waiver_sent'` and `reminderCount` is still `0`) sets `reminderCount: 1`, `lastReminderAt: now`.
  - else if `reminderCount === 1` and `now - lastReminderAt >= 24h`: send reminder #2, same conditional-update pattern moving `reminderCount` 1→2.
  - else if `reminderCount === 2` and `now - lastReminderAt >= 24h`: no more reminders — conditional update (same pattern, guarding on `status === 'waiver_sent' && reminderCount === 2`) sets `status: 'lost'`, `lostAt: now`, `lostReason: 'no_waiver_response'`.
  This gives each lead ~72 hours total (24h to first reminder, 24h to second, 24h to auto-lost) — consistent with "after two reminder emails they are moved to lost." The per-document transaction guard is the concurrency-safety measure: if the owner calls `markLeadScheduled`/`markLeadLost` on the same lead in the same window, whichever write lands first wins and the other's conditional check fails silently (a no-op, not an error) rather than clobbering a valid manual transition.

Client-side wrapper functions for all of the above live in the new `src/services/leadsService.js` (`onSnapshot`-based `subscribeToLeads(callback)` for the list, `httpsCallable` wrappers for each mutation — mirroring `studentsService.js`'s and `customerEmailService.js`'s existing shape).

### UI Changes

- New file `src/pages/ClientIntake.jsx`: the full screen described above (script card, "New Lead" button + `Modal`-based intake form, status-grouped lead list with stage actions, each action opening a small `Modal` for its required inputs).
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
- Firestore composite-index format — `firestore.indexes.json` (e.g. the `students` `isActive ASC, name ASC` entry) — the `leads` query by `status` needs an equivalent entry.
- `getAppTimezone()` and Luxon `DateTime` — already imported/used in `functions/index.js` (e.g. `autoClockOutTimeEntries`) — reused for time-window math in `sendLeadWaiverReminders`.

Can extend:
- `src/services/settingsService.js` — add `leadNotifyEmail: ''` to `DEFAULT_SETTINGS`.
- `firestore.rules` — add a new `match /leads/{leadId} { allow read: if true; allow write: if false; }` block, following the existing `timeEntries`/`sessions` locked-down pattern and comment style.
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

### Step 3: Firestore rules and indexes for `leads`
- **Files:** modify `firestore.rules`, `firestore.indexes.json`.
- **Modify details:** In `firestore.rules`, add a new `match /leads/{leadId} { allow read: if true; allow write: if false; }` block after the `students` block (line 90), with a comment explaining every write goes through the owner-gated Cloud Functions added in Step 4 (matching the comment style already used for `timeEntries`/`sessions`). In `firestore.indexes.json`, add a composite index for `leads`: `status ASC, createdAt DESC` (matching the existing entry format used for `students`/`timeEntries`).
- **Reuse:** existing rule-block and index-entry structure/format.
- **Watch out:** confirm the exact JSON structure of `firestore.indexes.json` (field order, `queryScope`) before appending — copy an existing entry and only change collection/field names, don't hand-write from scratch.

### Step 4: Lead-mutating Cloud Functions
- **Files:** modify `functions/index.js`.
- **Modify details:** Add after `sendEmailViaResend`/`sendReportEmail` (near the other `onCall` exports, e.g. after `updateResendApiKey`):
  - `exports.sendWaiverEmail` — validates `leadId`, calls `getAuthorizedOwner`, reads the lead doc, builds and sends the waiver-notice email via `sendEmailViaResend` (recipient: lead's `contactEmail`; body escaped via `escapeHtml` from a new shared require, or duplicate the small require path used elsewhere in this file for consistency — check how `customerEmailService.js`-side escaping is handled server-side, since `emailUtils.js` in Step 1 is a `src/services/` browser module; the Cloud Function needs its own tiny inline `escapeHtml` or a `functions/`-local copy, since `functions/` and `src/` are separate Node packages that don't share modules in this repo — confirm this by checking whether `functions/index.js` already has its own `escapeHtml`; if not, add one inline in `functions/index.js`, not by requiring the client-side file), then runs a `db.runTransaction` that re-reads the lead and only writes `status: 'waiver_sent', waiverSentAt: now, reminderCount: 0` if current `status === 'new'`.
  - `exports.markLeadScheduled` — validates `leadId`, `scheduledTutor`, `scheduledAt`, calls `getAuthorizedOwner`, writes `status: 'scheduled'`, `scheduledTutor`, `scheduledAt`; then in the same transaction/read, if `firstSessionNotifiedAt` is not set, sends the notification email to `settings.leadNotifyEmail || settings.ownerEmail` (read `settings/appSettings` doc directly, same doc `settingsService.js` uses) via `sendEmailViaResend`, and sets `firstSessionNotifiedAt: now`.
  - `exports.markLeadTourScheduled` — validates `leadId`, `tourAt`, calls `getAuthorizedOwner`, writes `status: 'tour_scheduled'`, `tourAt`.
  - `exports.markLeadLost` — validates `leadId`, calls `getAuthorizedOwner`, writes `status: 'lost'`, `lostAt: now`, `lostReason: 'manual'`.
- **Reuse:** `getAuthorizedOwner`, `sendEmailViaResend` (Step 2), `getRateLimitKeyFromRequest` (used by every other owner-gated callable in this file for consistent rate-limiting).
- **Watch out:** every one of these needs the SAME `getAuthorizedOwner({ adminPin, ownerUserId, deviceId, rateLimitKey })` call signature already used by `sendReportEmail` and other callables — don't invent a different auth shape for these new functions.

### Step 5: Scheduled reminder function
- **Files:** modify `functions/index.js`.
- **Modify details:** Add `exports.sendLeadWaiverReminders = onSchedule({ schedule: 'every 2 hours', timeZone: 'UTC' }, async () => { ... })` near `autoClockOutTimeEntries` (line 827). Query `db.collection('leads').where('status', '==', 'waiver_sent').get()`. For each doc, compute hours elapsed since `waiverSentAt` (first reminder) or `lastReminderAt` (subsequent), using Luxon `DateTime` exactly like `autoClockOutTimeEntries` does. Apply the three-tier logic from the API Changes section, each tier's write wrapped in a `db.runTransaction` that re-reads the doc and checks `status === 'waiver_sent'` AND the expected `reminderCount` before writing — this is the concurrency guard against a simultaneous owner-triggered `markLeadScheduled`/`markLeadLost` call on the same lead.
- **Reuse:** `getAppTimezone()`, Luxon `DateTime`, `sendEmailViaResend` (Step 2), the `onSchedule`/`db.collection().where().get()` pattern from `autoClockOutTimeEntries`.
- **Watch out:** this is a new scheduled function — confirm its name (`sendLeadWaiverReminders`) doesn't collide with anything and its schedule (`every 2 hours`) doesn't need to coordinate with the other two existing schedules (`0 5 * * *` and `every 5 minutes`) — confirmed by Conflict Detector there's no overlap risk since they touch different collections.

### Step 6: `leadsService.js` (client-side data layer)
- **Files:** create `src/services/leadsService.js`.
- **Modify details:** Mirror `src/services/studentsService.js`'s shape: `subscribeToLeads(callback)` (onSnapshot on `leads` collection, `orderBy('createdAt', 'desc')`), `createLead(fields, createdBy)` (client-side `addDoc`/`doc(collection())` write is NOT allowed per the locked-down rules in Step 3 — so lead creation itself must ALSO go through a Cloud Function; add `exports.createLead` to Step 4's list, owner-gated, taking all the intake-form fields plus `adminPin`/`ownerUserId`/`deviceId`, writing the full doc with `status: 'new'`, `mailingListStatus: 'not_synced'`, `createdAt: now`, `createdBy`). Add `httpsCallable` wrappers in `leadsService.js` for `createLead`, `sendWaiverEmail`, `markLeadScheduled`, `markLeadTourScheduled`, `markLeadLost` — same `httpsCallable(functions, 'fnName')` pattern as `customerEmailService.js`'s `sendReportEmailCallable`.
- **Reuse:** `db`, `functions` from `../firebase/config`; `getCurrentDeviceId` from `authService.js` (needed to pass `deviceId` to each callable, same as `customerEmailService.js` does at line 282-283); the `onSnapshot`/`query`/`where`/`orderBy` import shape from `studentsService.js`.
- **Watch out:** this step retroactively adds `exports.createLead` to Step 4 — call it out explicitly when implementing Step 4 so it isn't missed.

### Step 7: Settings — `leadNotifyEmail` field
- **Files:** modify `src/services/settingsService.js`, `src/pages/AdminPanel.jsx`.
- **Modify details:** In `settingsService.js`, add `leadNotifyEmail: ''` to `DEFAULT_SETTINGS` (no other change needed — `getSettings`/`updateSettings` already pass the whole object through). In `AdminPanel.jsx`, add a `leadNotifyEmail` state variable initialized the same way `ownerEmail` is (~line 35, ~line 125), and add one more input field to the "Admin Settings" modal form (~line 1646-1661), copying the existing `ownerEmail` field's markup/label/style and changing the label to "Lead Notification Email" with helper text "Where first-session notifications are sent (defaults to Owner Email if blank)." Ensure `handleSaveSettings` (the function backing this form, defined near line 389) includes `leadNotifyEmail` in the object it writes.
- **Reuse:** the entire existing `ownerEmail` field pattern in this modal — copy its structure exactly.
- **Watch out:** `AdminPanel.jsx` was very recently changed (commit `cfc596d`, PR #8) — re-read the current file before editing, the exact line numbers here are from research and may have drifted slightly.

### Step 8: `ClientIntake` screen
- **Files:** create `src/pages/ClientIntake.jsx`; modify `src/App.jsx`, `src/pages/Dashboard.jsx`.
- **Modify details:**
  - `ClientIntake.jsx`: a static phone-script card (plain text, e.g. greeting → ask reason/subject → ask student age/grade → ask availability → set expectations about next steps), a "New Lead" button opening a `Modal` with the intake form (all fields from the Data Model section, basic required-field validation), and a status-grouped list of leads (subscribed via `subscribeToLeads`) with per-stage action buttons opening small `Modal`s for the extra inputs each action needs (`Modal`s for: nothing extra for "Send Waiver"/"Mark Lost" beyond a confirm; tutor name + datetime for "Mark Scheduled"; datetime for "Schedule Tour"). Every action calls the corresponding `leadsService.js` wrapper and passes `adminPin`/`ownerUserId`/`deviceId` the same way `AdminPanel.jsx`'s existing owner actions do (check `getCurrentDeviceId()` usage pattern at `customerEmailService.js:282-283` and mirror how `AdminPanel.jsx` sources `adminPin`/`ownerUserId` for its own owner-gated calls before wiring this up).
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
- [ ] `sendLeadWaiverReminders`'s three write paths (reminder #1, reminder #2, auto-lost) each use a transaction that re-checks `status`/`reminderCount` before writing, not a bare `.update()` — this is the concurrency guard against a same-lead race with `markLeadScheduled`/`markLeadLost`.
- [ ] `markLeadScheduled` only sends the first-session notification email once per lead — verifiable by confirming it checks `firstSessionNotifiedAt` is unset before sending, and sets it in the same write.
- [ ] `firestore.rules` has a `match /leads/{leadId}` block with `allow write: if false` (all writes are Cloud-Functions-only, matching the `timeEntries`/`sessions` pattern, not the open `students`/`rates` pattern).
- [ ] `firestore.indexes.json` includes a composite index for `leads` on `status` + `createdAt` matching the existing entry format.
- [ ] The `ClientIntake` screen is reachable only via a button gated by `isAdmin(user)` in `Dashboard.jsx`, and `App.jsx` has a matching non-owner redirect guard for `currentView === 'clientIntake'` — grep both files to confirm the guard exists in both places, not just one.
- [ ] No dead code: every new exported function in `functions/index.js` and every new export in `leadsService.js` has at least one caller inside this PR — verify `createLead`, `sendWaiverEmail`, `markLeadScheduled`, `markLeadTourScheduled`, `markLeadLost` are each called from `ClientIntake.jsx`.
- [ ] `npm run lint` and `npm run build` both pass with no new warnings introduced by this feature's files.
