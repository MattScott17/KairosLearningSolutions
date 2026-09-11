# Tutor Search UX Overhaul Spec

## Executive Summary

This reworks Client Intake's tutor-search flow so staff can go from "who's free?" straight to "booked" without leaving the intake form. The Find a Tutor panel moves below the New Lead form (full width) and its filters become derived from the form itself (subject + a new day/hour Availability picker) instead of separate standalone dropdowns, so results update live as staff fills out the call. Once a lead is created, each matching tutor's slot becomes clickable — a confirm modal shows the tutor, student, and computed date, and confirming both sends the waiver email and marks the lead scheduled in one action, exactly matching the existing pipeline (a fresh lead is in `'new'`, `sendWaiverEmail` claims `'new'`→`'waiver_sent'`, then `markLeadScheduled` moves it to `'scheduled'` — no new backend function, no bypass of the normal state machine). Touches one file (`ClientIntake.jsx`) plus one new small utility for weekday→next-date math that doesn't exist anywhere in this codebase yet. Main risk: computing the wrong calendar date from a recurring weekday pick — the confirm modal keeps the computed date editable so staff can correct it before confirming.

---

## Spec

### Feature Description

- **Layout:** "Find a Tutor" moves out of the left column into its own full-width card below the two-column (script+form) row.
- **Availability becomes a structured picker, not just free text.** The New Lead form's Availability field gets two new selects (Day, Hour) next to it. Picking both auto-fills the existing text field with a readable string (e.g. "Mon 4:00 PM - 5:00 PM") — the text field stays freely editable afterward for anything more nuanced ("Tues/Thurs after 4pm, flexible").
- **Find a Tutor becomes live and form-driven.** Its filters are no longer separate dropdowns — it reads the form's current Subject and the new Day/Hour picks directly, and results update as staff fills the form out. Empty state: "Fill in Subject and Availability above to see matching tutors."
- **After "Add Lead" succeeds, matching tutor results become clickable.** Each result gets a "Schedule this slot" button. Clicking opens a small confirm modal: "Schedule {studentName} with {tutorName}, {computed date/time}?" — the date is pre-computed (next occurrence of the picked weekday at the picked hour) but editable. Confirming calls `sendWaiverEmail` then `markLeadScheduled` for that lead, in sequence — the same two existing, unmodified Cloud Functions the rest of the app already uses, chained instead of requiring staff to separately click "Send Waiver" and then open the separate "Mark Scheduled" modal afterward.
- The New Lead form resets for the next call immediately after a successful "Add Lead" (as today); the just-created lead's quick-schedule affordance lives entirely in the Find a Tutor panel below, independent of the reset form.

### Architecture Decisions

- **No new Cloud Functions.** The quick-schedule confirm action is `sendWaiverEmail(leadId, user)` then `markLeadScheduled(leadId, tutorName, computedDateTime, user)` — both already exist, already handle their own claim-then-act correctness (confirmed in prior work on this branch), and need no modification. Chaining them client-side, sequentially, reuses tested code instead of writing a new combined backend action.
- **Find a Tutor's filter state changes from independent (`findSubject`/`findDay`/`findHour`) to derived from the form.** The existing `findTutorResults` `useMemo` (and its sibling `sortedTutorOptions` used by the separate Mark Scheduled modal) already follow this reactive-derivation pattern — this change is a dependency-source swap, not a new pattern. `findSubject` is replaced by reading `intakeForm.subject` directly; `findDay`/`findHour` are replaced by the new `availabilityDay`/`availabilityHour` state the Day/Hour selects write to.
- **`availabilityDay`/`availabilityHour` are new, form-local state — not new lead fields.** The lead's stored `availability` field stays exactly what it is today: a plain string, written by whatever's currently in the (now auto-fillable, still freely editable) text input. The new selects are a convenience for filling that text field and for driving the search — they don't change the `leads` schema.
- **A new `getNextWeekdayOccurrence(dayKey, hour)` utility is required — nothing in this codebase converts a recurring weekday+hour into a concrete calendar date.** Confirmed by search: `TutorAvailabilityEditor` only ever deals in abstract weekly-recurring slots (never a specific date), and `roomsService.js`'s day-of-week helpers deal with actual room-booking dates, not weekday recurrence→next-date conversion. This is genuinely new logic, not a reuse gap.
- **The quick-schedule confirm modal does NOT show the "waiver not signed" warning banner** (added in prior work on this branch for the separate Mark Scheduled modal). At the moment this modal is shown, the waiver hasn't been sent yet *by design* — showing a "not signed" warning here would incorrectly read as something being wrong, when it's simply not yet true because the very next step (on confirm) sends it. **Flagged assumption below.**
- **The just-created lead's quick-schedule state (`justCreatedLead`) is separate from the reset New Lead form.** Per the grilling decision, the form clears immediately for the next call (matching today's behavior — `handleCreateLead` already does this), while the Find a Tutor panel keeps showing clickable results for the lead that was just created, using the availability/subject values that were on-screen at creation time. This lets staff handle "create → immediately schedule" as one continuous motion without the form-reset interrupting it.

### Data Model Changes

None. No changes to the `leads` collection schema — `availability` stays a plain string, written the same way it is today (from a text input, now sometimes pre-filled by the new pickers).

### API Changes

None. No new or modified Cloud Functions. The quick-schedule flow calls the existing `sendWaiverEmail` and `markLeadScheduled` client wrappers (`leadsService.js`) in sequence, exactly as they're already called individually elsewhere in this file.

### UI Changes

- `src/pages/ClientIntake.jsx`:
  - Remove the "Find a Tutor" card from the left column; add it as a new full-width card below the existing two-column row.
  - Add `availabilityDay`/`availabilityHour` state and two `<select>`s next to the Availability text input; on change, if both are set, auto-fill `intakeForm.availability` with a formatted string (reusing `formatHourLabel`), without locking the text field from further manual edits.
  - `findTutorResults`'s `useMemo` dependencies change from `findSubject, findDay, findHour` to `intakeForm.subject, availabilityDay, availabilityHour`; remove the now-unused `findSubject`/`findDay`/`findHour` state and their standalone selects.
  - Add `justCreatedLead` state, set on `handleCreateLead` success (in addition to existing reset behavior), cleared when the quick-schedule confirm action succeeds.
  - Each Find a Tutor result row gets a "Schedule this slot" button, shown only when `justCreatedLead` is set and that tutor is a genuine match (subject+grade+time) for it — opens the new quick-schedule confirm modal.
  - New quick-schedule confirm modal: shows student name, tutor name, and an editable `datetime-local` input pre-filled via the new `getNextWeekdayOccurrence` utility; on confirm, calls `sendWaiverEmail` then `markLeadScheduled` in sequence, shows a combined success/failure message, refreshes the lead list, and clears `justCreatedLead`.
- New `getNextWeekdayOccurrence(dayKey, hour)` — a small pure function (e.g. defined alongside the other date/day utilities already in this file, or as a local helper) computing the next date (today included, if the hour hasn't passed yet) matching the given weekday and hour, returned as a `datetime-local`-compatible string.

### Out of Scope

- Showing a tutor's *other* available slots beyond the one matching the form's current subject/day/hour pick — only the one relevant computed slot per matching tutor is shown as clickable.
- Any change to the standalone Mark Scheduled modal (still used for leads already past `'new'` status — e.g. Waiver Sent, Tour Scheduled) — it's untouched by this chunk.
- A real calendar/schedule view — separate, already-planned chunk.
- Recurring/multi-week booking (e.g. "every Monday going forward") — a single scheduled session, same as the existing Mark Scheduled flow.

### Flagged Assumptions

- **Assumption:** The quick-schedule confirm modal doesn't show the "not signed" warning banner from the existing Mark Scheduled modal.
  - **Reasoning:** At the point this modal is shown, "not yet signed" is the expected, about-to-be-resolved state (the very next click sends the waiver) — showing a warning here would read as an error condition when it isn't one.
  - **Risk if wrong:** If the owner wants the same visual consistency regardless of context, this is a one-line addition later — the banner component/styling already exists from prior work on this branch.
- **Assumption:** `getNextWeekdayOccurrence` computes the *next* occurrence of the picked weekday (today if the hour hasn't passed yet, otherwise the coming week), and the confirm modal's date field stays editable so staff can correct it if a different week is actually intended.
  - **Reasoning:** Grilling didn't specify which week; "next occurrence" is the least-surprising default, and keeping the field editable avoids needing to ask "which week" in a modal at all.
  - **Risk if wrong:** Staff would need to manually adjust the date for anything beyond "the very next occurrence," which they already can via the editable field — no functional gap, just a possible extra click.

### Research Discoveries

- **Discovery:** `findTutorResults` and `sortedTutorOptions` (used by the pre-existing Mark Scheduled modal) already follow the exact "derive matches via `useMemo` over `activeTutors`/`tutorAvailability` plus some filter state" shape.
  - **Impact:** Converting Find a Tutor's filter source from independent state to form-derived state is a pure dependency swap on an existing pattern, not a new one — confirms this change is additive/low-risk to the existing tutor-matching logic built in prior work on this branch.
- **Discovery:** No existing utility anywhere in this codebase converts a recurring weekday into a concrete next calendar date.
  - **Impact:** `getNextWeekdayOccurrence` is new, justified code — not a reuse gap.

---

## Reuse Inventory

Must reuse — do not recreate:
- `sendWaiverEmail`, `markLeadScheduled` (`leadsService.js`) — called in sequence, unmodified, for the quick-schedule confirm action.
- `matchesTutor` (`src/utils/tutorMatching.js`) — same shared match utility already used by both the existing Find a Tutor panel and the Mark Scheduled picker; the derived-filter version of Find a Tutor still calls this, just with different input sources.
- `formatHourLabel` (`roomsService.js`) — reused for both the new Day/Hour select labels and the auto-filled Availability string.
- `Modal` — the quick-schedule confirm modal reuses the existing `Modal` component, same as every other modal in this file.
- The existing `activeTutors`/`tutorAvailability` state (loaded once via `loadTutorRoster`) — no new data fetch needed.

Can extend:
- `src/pages/ClientIntake.jsx` — layout restructure, new form state, new modal, new small date utility.

---

## Implementation Plan

### Step 1: `getNextWeekdayOccurrence` utility
- **Files:** modify `src/pages/ClientIntake.jsx` (add as a local function near the top, alongside `DAYS`/`HOURS`).
- **Modify details:** `getNextWeekdayOccurrence(dayKey, hour)` — find the target day-of-week index from `DAYS` (already defined in this file, Monday-first), compute the offset from today's `getDay()` (remapped the same way `scheduleAtDayHour` already does — reuse that exact remap, `(dt.getDay() + 6) % 7`), add days until reaching the target weekday (0 if today and the hour hasn't passed, otherwise the next occurrence up to 7 days out), set the resulting date's hour, and format as a `datetime-local`-compatible string (`YYYY-MM-DDTHH:mm`, matching what the existing `scheduleAt`/`tourAt` inputs already produce/consume).
- **Reuse:** the exact day-index remap logic already used by `scheduleAtDayHour` (`useMemo` derivation from a `datetime-local` value) — same weekday numbering convention, applied in reverse.
- **Watch out:** get the "has the hour already passed today" boundary right — if today is Monday and the picked hour is 2 hours from now, the result should be today, not a week from now; if picked hour has already passed today, roll to next Monday (7 days out), not today.

### Step 2: Availability day/hour picker
- **Files:** modify `src/pages/ClientIntake.jsx`.
- **Modify details:** Add `availabilityDay`/`availabilityHour` state (mirrors `findDay`/`findHour`'s current shape, which this step replaces). Add two `<select>`s next to the existing Availability text input (Day: `DAYS` options; Hour: `HOURS` options via `formatHourLabel`). On either changing, if both are set, set `intakeForm.availability` to a formatted string like `${dayLabel} ${formatHourLabel(hour)}` — but only overwrite if the field doesn't already contain manually-typed content the picker didn't just set (track the last auto-filled value and only overwrite when the current field still equals it, so a manual edit afterward isn't silently clobbered on a later day/hour change).
- **Reuse:** `formatHourLabel`, the `DAYS` constant already in this file.
- **Watch out:** don't make the text field read-only — it must stay editable for the "flexible"/nuanced cases the field already supports today.

### Step 3: Move Find a Tutor, derive its filters from the form
- **Files:** modify `src/pages/ClientIntake.jsx`.
- **Modify details:** Move the "Find a Tutor" card's JSX out of the left column into a new full-width card placed after the two-column row (before the status-grouped lead list). Remove `findSubject`/`findDay`/`findHour` state and their three standalone selects. Change `findTutorResults`'s `useMemo` to read `intakeForm.subject`, `availabilityDay`, `availabilityHour` instead, updating its dependency array accordingly. Update the empty-state copy to "Fill in Subject and Availability above to see matching tutors."
- **Reuse:** `matchesTutor`, the existing `findTutorResults` computation shape — only the filter *source* changes.
- **Watch out:** the existing empty-state branching (`!findSubject && !findDay` vs. zero results) needs the same two-state logic with the new variable names (`!intakeForm.subject && !availabilityDay`) — don't collapse it into a single "no results" message, the two cases mean different things to staff ("you haven't searched yet" vs. "searched, nothing matched").

### Step 4: Quick-schedule after lead creation
- **Files:** modify `src/pages/ClientIntake.jsx`.
- **Modify details:** Add `justCreatedLead` state, set it in `handleCreateLead`'s success path (in addition to the existing form-reset/refresh behavior) using the lead object `createLead` already returns. Add a "Schedule this slot" button to each Find a Tutor result row, shown only when `justCreatedLead` is set and that result is a genuine match (reuse the same `isMatch` the row's existing rendering already computes via `matchesTutor`). Clicking opens the new confirm modal (new state: `quickScheduleTutor`, `quickScheduleAt` pre-filled via `getNextWeekdayOccurrence(availabilityDay, availabilityHour)`). On confirm: `await sendWaiverEmail(justCreatedLead.id, user)` then `await markLeadScheduled(justCreatedLead.id, quickScheduleTutor.name, quickScheduleAt, user)`, in a try/catch that reports which of the two steps failed if either does (they're not atomic — the waiver could send successfully while scheduling fails, or vice versa is impossible since sendWaiverEmail runs first — report clearly which succeeded), then `refresh()` and clear `justCreatedLead`.
- **Reuse:** `sendWaiverEmail`, `markLeadScheduled`, `Modal`, the existing action-handler try/catch/refresh shape used throughout this file.
- **Watch out:** if `sendWaiverEmail` succeeds but `markLeadScheduled` then fails (e.g. a transient network error), the lead is now in `'waiver_sent'` with no schedule — the error message must make this clear ("Waiver sent, but scheduling failed — the lead is in Waiver Sent, use Mark Scheduled to finish.") rather than a generic failure that leaves staff unsure whether anything happened.

### Final Step: Lint + Build
- Run `npm run lint` — must pass.
- Run `npm run build` — must pass.
- Fix any issues and rerun until both pass.

---

## Quality Criteria

- [ ] No new Cloud Functions or backend changes — `grep` the diff for `exports\.` in `functions/index.js` returns nothing new.
- [ ] `getNextWeekdayOccurrence` correctly handles the "hour already passed today" boundary — verify by reading the exact date-math branch, not just that a date is returned.
- [ ] The Availability text field remains manually editable after being auto-filled by the Day/Hour pickers — verify the auto-fill only overwrites when the field still equals the last auto-filled value, not unconditionally.
- [ ] Find a Tutor's results are driven by `intakeForm.subject`/`availabilityDay`/`availabilityHour`, not any leftover independent filter state — `grep` for `findSubject`/`findDay`/`findHour` in the diff returns no remaining declarations (only their replacements).
- [ ] The quick-schedule confirm action's error handling distinguishes "waiver sent but scheduling failed" from "nothing happened" — verify by reading the actual catch logic, not just that an error message exists.
- [ ] "Schedule this slot" only appears for genuine matches (subject+grade+time), reusing the same `matchesTutor` result the row already computes — not a separate/looser check.
- [ ] `justCreatedLead` is cleared after a successful quick-schedule, so the affordance doesn't linger pointing at an already-scheduled lead.
- [ ] No duplicated day-index/weekday-remap logic — `getNextWeekdayOccurrence` reuses the same remap approach as the existing `scheduleAtDayHour` derivation, not a second independent implementation.
- [ ] `npm run lint` and `npm run build` both pass with no new warnings introduced by this feature's files.
