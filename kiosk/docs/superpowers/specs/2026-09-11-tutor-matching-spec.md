# Tutor Matching Spec

## Executive Summary

This wires the already-merged "tutor availability & subjects" feature into the already-merged "Client Intake" lead pipeline so staff can actually find and book a real tutor during a call, instead of typing a freeform name. It centralizes the subject taxonomy onto the single `settings.tutorSubjects` list (adding a small owner-facing editor for it, since none exists today), adds a "Find a Tutor" lookup panel to the Client Intake screen, upgrades the "Mark Scheduled" action from a freeform tutor-name field to a real tutor picker (sorted by subject/grade/time match, with a non-blocking mismatch warning), and switches the lead form's Student Grade field from freeform text to the same fixed grade scale tutors use (via a type-to-filter `<datalist>`, not a plain dropdown). Touches ~7 files, no new Cloud Functions. The main risk — already checked — is that changing the subject allowlist could reject an existing tutor's already-saved subject on their next edit; the merged list is a strict superset of the current default, so nothing existing breaks, and a one-time production settings write is included so this actually takes effect for the live app (a code-only default change would not retroactively update the already-saved settings doc).

---

## Spec

### Feature Description

- **Find a Tutor panel** (new, on the Client Intake screen): staff pick a subject, day, and hour; see which active tutors are available, with their subjects/grade ranges, so they can quote a real slot to the family live on the phone.
- **Subject taxonomy is centralized**: the lead intake form's Subject dropdown and the tutor availability editor's subject list both read from the same `settings.tutorSubjects` list. An owner can add/remove subjects from one place (new "Manage Subjects" editor in Admin Settings) and both features reflect it immediately.
- **Student Grade** on the lead form is now a text input with type-to-filter suggestions from the same fixed grade scale tutors use (Pre-K, K, 1st–12th, College) — typing narrows the list instead of scrolling a long dropdown, but freeform entry is still allowed for an edge case.
- **Mark Scheduled** (existing action, upgraded): instead of typing a tutor's name, staff pick from a dropdown of real active tutors. Tutors whose subject/grade range/chosen day-time actually match the lead are sorted to the top. If the tutor picked doesn't have that day/time in their stored availability, a warning shows but doesn't block scheduling (staff can still override on purpose).

### Architecture Decisions

- **`settings.tutorSubjects` becomes the single subject source for both features**, reusing the exact live-subscription pattern `TutorAvailabilityEditor.jsx:81` already uses (`subscribeToSettings`) rather than inventing a second read path. Confirmed via Reuse Finder: `getSettings`/`subscribeToSettings` already merge `DEFAULT_SETTINGS` under the stored doc (`settingsService.js:49,66`), so this is additive, not a rewrite.
- **The merged default list is a strict superset of the current default** (`Math, Reading, Writing, Science, Test Prep`) plus Client Intake's list (`Math, Science, Writing, Reading, SAT Prep, School Work, Executive Functioning, Other`), deduped: `['Math', 'Reading', 'Writing', 'Science', 'Test Prep', 'SAT Prep', 'School Work', 'Executive Functioning', 'Other']`. **Changed based on Conflict Detector finding:** the detector confirmed `isValidSubjects` (`functions/index.js:1595`) is a strict allowlist checked at write-time against the live list — dropping any of the old 5 values would reject an existing tutor's *next* save of an already-configured subject. A strict superset avoids this entirely; nothing needs a migration path because nothing existing becomes invalid.
- **A one-time production write is required, not just a code default change.** Reuse Finder confirmed: a field present in the stored settings doc always wins over `DEFAULT_SETTINGS` in the merge (`settingsService.js:49,66`). Since this app's settings doc almost certainly already has a `tutorSubjects` array saved (the tutor-availability feature was already deployed and exercised), changing `DEFAULT_SETTINGS.tutorSubjects` alone would have zero effect on the live app. Step 8 below performs one explicit `updateSettings` call against the live doc, merging (not overwriting) so any subjects an owner already added manually are preserved.
- **`GRADE_LEVELS` moves to a new shared constants file**, `src/constants/gradeLevels.js`. Confirmed via Reuse Finder: it's currently a local, unexported const in `TutorAvailabilityEditor.jsx:18`, duplicated separately server-side in `functions/index.js:1583`. The client-side duplicate is eliminated (Client Intake imports the same file); the server-side copy is left as-is per Architecture Scout's note that this codebase has no shared client/server module pattern (`functions/` and `src/` are separate Node packages, confirmed in the prior Client Intake work).
- **No new Cloud Functions.** Find a Tutor and the Mark Scheduled picker are both read-only lookups against already-public data (`tutorAvailability` reads are public per `firestore.rules`, confirmed by Architecture Scout). `markLeadScheduled`'s existing contract (`scheduledTutor` as a plain string) is kept as-is — the picker resolves the chosen tutor's `employeeId` to their `name` client-side before submitting, so no backend schema change is needed. **Flagged assumption below** covers the tradeoff of not switching to storing `employeeId`.
- **`getAllTutorAvailability()` is a new bulk read**, not N individual `getTutorAvailability` calls. Reuse Finder found no existing bulk-read function (a prior one was removed as unused before this had a real caller). Since `tutorAvailability` reads are public, a single `getDocs(collection(db, 'tutorAvailability'))` is simpler and cheaper than N per-tutor round trips for what's realistically a small tutor roster.
- **`createLead` gets subject-allowlist validation to match `updateTutorAvailability`'s.** Architecture Scout found `createLead` (`functions/index.js:~1792`) currently accepts any subject string with no validation against `settings.tutorSubjects` — inconsistent with how the tutor side is already validated (`isValidSubjects`, `functions/index.js:1595`). Adding parity validation (allow blank, otherwise must be in the list) keeps the "centralized taxonomy" promise enforced server-side, not just in the UI dropdown.
- **Grade matching is neutral (not exclusionary) for any grade value that isn't an exact `GRADE_LEVELS` match — including blank.** **Changed based on challenger finding:** the plan-challenger found that `studentGrade` stays an unenforced freeform field (no `required`, defaults to `''`), and `GRADE_LEVELS.indexOf('')` — or `.indexOf(...)` on any typo'd/non-canonical value — returns `-1` with undefined comparison behavior against `TutorAvailabilityEditor.jsx:115-117`'s min≤max check (which validates a tutor's own range, not "is X within [min,max]" — that comparison doesn't exist anywhere yet and must be written new). The shared match utility (Step 5/6) defines this explicitly: `gradeMatches(studentGrade, gradeMin, gradeMax)` returns `true` (neutral — grade doesn't exclude this tutor) whenever `GRADE_LEVELS.indexOf(studentGrade) === -1` (blank or non-canonical), and only does the real `indexOf(gradeMin) <= indexOf(studentGrade) <= indexOf(gradeMax)` range check when `studentGrade` is an exact canonical match. This means a lead with no/garbled grade data is matched on subject + time only, never silently mismatched or falsely excluded because of a blank field.

### Data Model Changes

- `settings.tutorSubjects` (existing field, `settingsService.js:32`): default value changes to the 9-item merged superset list above. Production doc gets a one-time merge write (Step 8) so the live app actually reflects it.
- `functions/index.js`'s `updateTutorAvailability` fallback array (~line 1647): updated to the same 9-item list, kept in lockstep with the client default (both are only a fallback for the rare case the settings doc doesn't exist at all).
- No changes to the `leads` or `tutorAvailability` collection schemas — `studentGrade` stays a plain string field (now suggested via datalist, not enforced), `scheduledTutor` stays a plain string field (now populated by resolving a picked tutor's name, not typed).

### API Changes

- `functions/index.js`'s `createLead`: add subject validation — if `subject` is provided and non-empty, it must appear in `settings.tutorSubjects` (same list/lookup `isValidSubjects` already uses), else `HttpsError('invalid-argument', ...)`. Blank/omitted subject stays allowed (matches current UI, which has an empty "Select a subject…" default option).
- No other Cloud Function changes. No new callables.

### UI Changes

- `src/pages/ClientIntake.jsx`:
  - `SUBJECT_OPTIONS` hardcoded const removed; subject dropdown (both the New Lead form and the new Find a Tutor panel) reads live from `settings.tutorSubjects` via `subscribeToSettings`.
  - Student Grade input becomes a text input with a `<datalist>` bound to the shared `GRADE_LEVELS` constant.
  - New "Find a Tutor" card added to the left column (Phone Script → What To Do → Find a Tutor), matching the existing card layout. Subject + day + hour filters; live-updating list of matching active tutors (name, their subjects, grade ranges) below.
  - "Mark Scheduled" modal: the freeform tutor-name `<input>` becomes a `<select>` of active tutors (loaded via `getAllAccounts` filtered `isTutor && isActive !== false`, the exact predicate `AdminTutorsTab.jsx:23` already uses), sorted so subject/grade/day-hour matches (once a date/time is picked) come first with a "✓ match" marker. A non-blocking warning line appears if the selected tutor's stored `weeklyAvailability` doesn't include the chosen day/hour.
- `src/pages/AdminPanel.jsx`: new "Manage Subjects" editor inside the existing Admin Settings modal — an add/remove chip list bound to `settings.tutorSubjects`, saved via the existing `updateSettings`. Structurally modeled on Client Intake's phone-script edit-toggle pattern (`editingScript`/`scriptDraft` state shape) since no existing "editable list" UI pattern exists in this codebase yet.
- `src/components/tutors/TutorAvailabilityEditor.jsx`: `GRADE_LEVELS` local const removed, imports from the new `src/constants/gradeLevels.js` instead — pure dedup, no behavior change.

### Out of Scope

- Changing `scheduledTutor` to store a real `employeeId` foreign key instead of a display-name string (see Flagged Assumptions).
- Real-time conflict prevention (two staff members scheduling the same tutor slot simultaneously) — this stays a soft, non-blocking warning, matching the grilling decision.
- Any change to the tutor's own availability-editing UI/flow (`TutorAvailabilityEditor.jsx`'s editing behavior) beyond the constant-extraction dedup.
- Migrating any already-saved lead's freeform `studentGrade`/`scheduledTutor` string data — only new entries go through the new UI.

### Flagged Assumptions

- **Assumption:** `scheduledTutor` keeps storing a plain display-name string (resolved from the picked tutor at submit time), not the tutor's `employeeId`.
  - **Reasoning:** Avoids a backend schema/migration change on `markLeadScheduled` and the `leads` collection for a feature whose actual ask was "pick a real tutor and see a mismatch warning," not "build a durable foreign-key relationship between leads and tutor accounts."
  - **Risk if wrong:** If a tutor is later renamed or deactivated, an already-scheduled lead's `scheduledTutor` string won't update or reflect that — it's a point-in-time snapshot, same as today. Low risk: this matches how `scheduledTutor` already behaves (freeform), just now populated from a real name instead of a typo-prone typed one.
- **Assumption:** The Find a Tutor panel and the Mark Scheduled picker both use the same match definition — subject match (exact string equality against `settings.tutorSubjects`), grade-in-range (neutral/non-exclusionary for blank or non-canonical grade values — see Architecture Decisions), and day/hour-in-availability (`weeklyAvailability[day].includes(hour)`), via one shared `matchesTutor` utility (Step 5b).
  - **Reasoning:** Grilling didn't specify a fuzzier matching rule; one shared utility keeps the two features' notion of "matches" consistent and avoids duplicated logic.
  - **Risk if wrong:** If the owner wants fuzzier subject matching (e.g. "Math" also matching a tutor whose only listed subject is "SAT Prep"), this would need a follow-up. Easy to adjust later — it's a pure client-side comparison function, not embedded in data.

### Research Discoveries

- **Discovery:** A settings doc field always wins over `DEFAULT_SETTINGS` in the merge (`settingsService.js:49,66`), and the live settings doc almost certainly already has `tutorSubjects` saved from the tutor-availability feature's own deployment/testing.
  - **Impact:** A code-only default change would silently do nothing in production. Step 8 adds an explicit one-time `updateSettings` call to actually update the live doc, merging rather than overwriting so any owner customization already made isn't lost.
- **Discovery:** `isValidSubjects` (`functions/index.js:1595`) is a strict write-time allowlist with no retroactive re-validation of already-saved docs (confirmed by Conflict Detector) — but a tutor's *next* save of an existing subject would be rejected if that subject were dropped from the list.
  - **Impact:** The merged subject list is designed as a strict superset of the current default specifically to avoid this — no subject currently in the default list is removed, only new ones are added.
- **Discovery:** `createLead` currently has no subject validation at all, unlike the tutor side.
  - **Impact:** Added parity validation (see API Changes) so the "one centralized taxonomy" claim is actually enforced everywhere, not just in the two UI dropdowns.
- **Discovery:** No bulk "all tutors' availability" read function currently exists (one was removed as dead code before Client Intake existed to call it).
  - **Impact:** `getAllTutorAvailability()` is added as new, justified code — it now has a real caller (the Find a Tutor panel and the Mark Scheduled picker), unlike its predecessor.

---

## Reuse Inventory (from Reuse Finder)

Must reuse — do not recreate:
- `getAllAccounts()` — `src/services/authService.js:278` — returns all users with `isTutor`/`isActive`/`name`; already used this way by `AdminPanel.jsx:257`.
- Active-tutor filter predicate — `src/components/tutors/AdminTutorsTab.jsx:23` (`account.isTutor && account.isActive !== false`) — reused verbatim for both the Find a Tutor panel and the Mark Scheduled picker.
- `subscribeToSettings` — `src/services/settingsService.js:63` — live settings subscription, already used by `TutorAvailabilityEditor.jsx:81` for `tutorSubjects`; reused for Client Intake's subject dropdown and the new subjects-admin UI.
- Grade-range validity check — `TutorAvailabilityEditor.jsx:115-117` (`GRADE_LEVELS.indexOf` comparison) and its server mirror `isValidSubjects` (`functions/index.js:1595`) — reused for match-scoring logic, not reinvented.
- `Modal` — the Mark Scheduled tutor-picker upgrade stays inside the existing `Modal isOpen={!!scheduleLead}` block in `ClientIntake.jsx` — no new modal.
- `markLeadScheduled(leadId, scheduledTutor, scheduledAt, currentUser)` — `src/services/leadsService.js:37` — kept as-is; the picker resolves to a name string before calling it.
- `getTutorAvailability(employeeId)` — `src/services/tutorAvailabilityService.js:30` — single-doc shape reused as the basis for the new bulk `getAllTutorAvailability()`.

Can extend:
- `settingsService.js`'s `DEFAULT_SETTINGS.tutorSubjects` — value updated to the merged superset list.
- `functions/index.js`'s `updateTutorAvailability` fallback array (~line 1647) — updated in lockstep.
- `functions/index.js`'s `createLead` — add subject-allowlist validation.
- `TutorAvailabilityEditor.jsx` — `GRADE_LEVELS` extraction to shared file.
- `ClientIntake.jsx` — `SUBJECT_OPTIONS` const removed, Student Grade input, Mark Scheduled modal.
- `AdminPanel.jsx` — new Manage Subjects editor added to the existing Admin Settings modal.

---

## Implementation Plan

### Step 1: Extract shared `GRADE_LEVELS` constant
- **Files:** create `src/constants/gradeLevels.js`; modify `src/components/tutors/TutorAvailabilityEditor.jsx`.
- **Modify details:** Move the `GRADE_LEVELS` array (currently `TutorAvailabilityEditor.jsx:18`) into the new file as a named export. Update `TutorAvailabilityEditor.jsx` to `import { GRADE_LEVELS } from '../../constants/gradeLevels';` and delete the local const.
- **Reuse:** the existing array verbatim — pure relocation, no value changes.
- **Watch out:** confirm the relative import path resolves correctly from `src/components/tutors/` (two levels up to `src/`, then into `constants/`).

### Step 2: Merge the subject taxonomy default (client + server)
- **Files:** modify `src/services/settingsService.js`, `functions/index.js`.
- **Modify details:** In `settingsService.js`, change `DEFAULT_SETTINGS.tutorSubjects` (line 32) to `['Math', 'Reading', 'Writing', 'Science', 'Test Prep', 'SAT Prep', 'School Work', 'Executive Functioning', 'Other']`. In `functions/index.js`, update the matching fallback array (~line 1647, inside `updateTutorAvailability`) to the exact same list.
- **Reuse:** existing field/fallback pattern — value-only change.
- **Watch out:** these two arrays must stay byte-identical (same order doesn't matter, same values do) — a mismatch would mean the client accepts a subject value the server then rejects.

### Step 3: `createLead` subject validation
- **Files:** modify `functions/index.js`.
- **Modify details:** In `exports.createLead`, after loading `settingsSnap`/before writing the lead doc, if `subject` is non-empty, validate it's in `settings.tutorSubjects` (same list `isValidSubjects` reads), throwing `HttpsError('invalid-argument', 'subject is not a recognized subject.')` if not. Blank subject stays allowed.
- **Reuse:** `isValidSubjects` (`functions/index.js:1595`) or the same lookup logic inline — don't reimplement grade-range checking here, this is subject-only.
- **Watch out:** `createLead` doesn't currently fetch `settingsSnap` — confirm whether it needs a new `getSettingsRef().get()` call, and that this doesn't turn a previously side-effect-free-on-failure function into one with a new failure mode existing callers (the Client Intake form) don't expect. The client's subject dropdown will already only offer valid values (Step 5), so this should only ever reject a malformed direct API call, not a normal user flow.

### Step 4: Bulk tutor-availability read
- **Files:** modify `src/services/tutorAvailabilityService.js`.
- **Modify details:** Add `getAllTutorAvailability()`: a single `getDocs(collection(db, TUTOR_AVAILABILITY_COLLECTION))`, returning an array of `{employeeId, weeklyAvailability, subjects}` (doc id as `employeeId`, matching `getTutorAvailability`'s return shape). Follows the existing file's error-handling convention (rethrow on failure, per the file's own comment about not silently treating a failed read as "no availability").
- **Reuse:** `getTutorAvailability`'s return shape and doc-id convention — this is the bulk sibling of that function, not a divergent pattern.
- **Watch out:** this function has zero callers until Step 5 wires it in — call it out explicitly so it isn't flagged as dead code mid-review.

### Step 5a: Client Intake — live subjects + grade datalist (refactor of existing fields)
- **Files:** modify `src/pages/ClientIntake.jsx`.
- **Modify details:** Remove the hardcoded `SUBJECT_OPTIONS` const; load `settings.tutorSubjects` via `subscribeToSettings` (component-level state, subscribed on mount, unsubscribed on unmount) and use it everywhere the old const was used (New Lead form's subject `<select>`; `SUBJECTS_NEEDING_NOTES_DETAIL` stays a fixed `['Math', 'Other']` check — those two values are guaranteed present in the new list). Replace the Student Grade `<input>` with a text input wired to a `<datalist>` populated from the shared `GRADE_LEVELS` (Step 1).
- **Reuse:** `subscribeToSettings` pattern from `TutorAvailabilityEditor.jsx:81`.
- **Watch out:** this is the first `<datalist>` in the codebase (confirmed by Reuse Finder) — keep it a plain native `<input list="...">` + `<datalist>`.
- **Changed based on challenger finding:** split out from the original single Step 5, which bundled this low-risk refactor of two existing fields together with net-new panel UI (now Step 5b) — reviewing/reverting either independently is now possible.

### Step 5b: Client Intake — shared tutor-match utility + Find a Tutor panel
- **Files:** modify `src/pages/ClientIntake.jsx`. Depends on Step 4 and Step 5a.
- **Modify details:** Add one shared match utility used by both this panel and Step 6's picker — e.g. `matchesTutor({ tutor, availability, subject, gradeLevel, day, hour })` returning `{ subjectMatch, gradeMatch, timeMatch }` booleans (or similar), where:
  - `subjectMatch`: `subject` (if provided) is in the tutor's `subjects` list (exact string match against `subject` field of each row).
  - `gradeMatch`: **always `true` if `gradeLevel` is blank or `GRADE_LEVELS.indexOf(gradeLevel) === -1`** (neutral — see Architecture Decisions); otherwise `GRADE_LEVELS.indexOf(gradeMin) <= GRADE_LEVELS.indexOf(gradeLevel) <= GRADE_LEVELS.indexOf(gradeMax)` for at least one of the tutor's subject rows.
  - `timeMatch`: `true` if `day`/`hour` aren't provided (no time picked yet); otherwise `weeklyAvailability[day]?.includes(hour)`.
  Add a new "Find a Tutor" card in the left column (below "What To Do"): subject `<select>` (from live `tutorSubjects`, Step 5a), day `<select>` (Mon–Sun), hour `<select>` (8am–7pm, reuse `formatHourLabel` from `roomsService.js`), and a results list from `getAllAccounts()` (filtered by the `isTutor && isActive !== false` predicate from `AdminTutorsTab.jsx:23`) cross-referenced with `getAllTutorAvailability()` (Step 4), using the shared match utility to filter/sort.
- **Reuse:** `getAllAccounts`/active-tutor predicate from `AdminTutorsTab.jsx:23`; `formatHourLabel` from `roomsService.js`.
- **Watch out:** this is genuinely new UI/data-flow surface (not a refactor) — the shared match utility is the piece Step 6 also depends on, so get its exact signature right here since Step 6 builds on it rather than duplicating it.

### Step 6: Mark Scheduled — real tutor picker
- **Files:** modify `src/pages/ClientIntake.jsx`. Depends on Step 5b's shared match utility.
- **Modify details:** Inside the existing `Modal isOpen={!!scheduleLead}` block, replace the freeform tutor-name `<input>` with a `<select>` populated from the same active-tutor list Step 5b loads (reuse the same in-memory `getAllAccounts`/`getAllTutorAvailability` data rather than re-fetching). Sort tutors so matches bubble to the top using Step 5b's shared `matchesTutor` utility: subject match against `scheduleLead.subject`, grade match against `scheduleLead.studentGrade` (neutral per the grade-matching rule above if blank/non-canonical), and — once `scheduleAt`'s date/time is picked — time match derived from the `datetime-local` value's day-of-week/hour. Show a "✓ match" marker on matching tutors. If the currently-selected tutor's availability doesn't cover the chosen day/hour, show an inline warning below the select — non-blocking, submit still works. On submit, resolve the selected tutor's `employeeId` to their `name` and pass that string to `markLeadScheduled` (existing signature, unchanged).
- **Reuse:** `Modal` (no new modal), `markLeadScheduled` (`leadsService.js:37`, signature unchanged), Step 5b's shared `matchesTutor` utility — do not write a second matching implementation.
- **Watch out:** the sort/match recomputation must react to `scheduleAt` changing (day/hour availability check only applies once a datetime is picked) — this needs to be a derived value recomputed on each render/state change, not computed once when the modal opens.

### Step 7: Manage Subjects admin UI
- **Files:** modify `src/pages/AdminPanel.jsx`.
- **Modify details:** Add a "Manage Subjects" section to the existing Admin Settings modal: a chip list rendering `settings.tutorSubjects`, each with a remove "×"; a text input + "Add" button appends a new subject (trimmed, deduped, non-empty). Saved via the existing `updateSettings` call already used by the rest of that modal's form (`handleSaveSettings`). Structurally modeled on Client Intake's phone-script edit-toggle state shape (`editingScript`/`scriptDraft`) for consistency, though this is a list editor, not a textarea.
- **Reuse:** `updateSettings` (`settingsService.js`), the existing Admin Settings modal's form/save flow.
- **Watch out:** removing a subject an existing tutor has already saved doesn't retroactively break their saved doc (per Research Discoveries) but WOULD block their next save of that subject and exclude their existing entry from Step 5/6's matching (since matching filters by the CURRENT list) — this is expected/acceptable per the grilling decision that this is a normal, owner-controlled list edit, not a data-integrity operation requiring extra guardrails.

### Step 8: One-time production settings migration
- **Files:** none (data operation, not a code change) — performed once during execution against the live `kairostimetracker` Firestore project.
- **Modify details:** Read the current live `settings/appSettings` doc's `tutorSubjects` array, compute the union with the new merged default list from Step 2 (preserving any subject an owner already added manually), and write it back via a single `updateSettings`-equivalent call (or directly through the app's existing settings UI once deployed). This is what actually makes the centralized list take effect in production — per Research Discoveries, a code-only default change has zero effect on an already-saved settings doc.
- **Reuse:** the existing `settings/appSettings` doc and `updateSettings` write path — no new mechanism.
- **Watch out:** do this AFTER Steps 2–7 are deployed, not before, so the new UI (Step 7) is available to verify the result live rather than editing raw Firestore data blind.

### Final Step: Lint + Build
- Run `npm run lint` — must pass.
- Run `npm run build` — must pass.
- Fix any issues and rerun until both pass.

---

## Quality Criteria

- [ ] No new helper, utility, or component duplicates functionality that already exists — `getAllAccounts`, the active-tutor predicate, `subscribeToSettings`, the grade-range comparison logic, and `Modal` are all imported/reused, not recreated.
- [ ] `GRADE_LEVELS` is defined in exactly one client-side location (`src/constants/gradeLevels.js`) — `grep -rn "const GRADE_LEVELS" src/` returns exactly one hit, and `TutorAvailabilityEditor.jsx` imports it.
- [ ] `settingsService.js`'s `DEFAULT_SETTINGS.tutorSubjects` and `functions/index.js`'s `updateTutorAvailability` fallback array contain the exact same 9 values (order-independent) — no drift between client and server fallback.
- [ ] The merged subject list is a strict superset of `['Math', 'Reading', 'Writing', 'Science', 'Test Prep']` — verify by reading the new list directly, confirming none of the original 5 were dropped.
- [ ] `createLead`'s new subject validation allows a blank/omitted subject and rejects only a non-empty value not present in `settings.tutorSubjects`.
- [ ] `getAllTutorAvailability()` has at least one real caller in this diff (the Find a Tutor panel and/or the Mark Scheduled picker in `ClientIntake.jsx`) — not dead code.
- [ ] The Mark Scheduled tutor-match sort/warning recomputes when `scheduleAt` changes, not just once when the modal opens — verify by reading the component logic, not just that a warning element exists somewhere.
- [ ] `markLeadScheduled`'s call signature is unchanged (`leadId, scheduledTutor: string, scheduledAt, currentUser`) — the picker resolves a tutor object to a name string client-side before calling it, no backend schema change.
- [ ] No duplicated match-scoring logic — the Find a Tutor panel (Step 5b) and the Mark Scheduled picker (Step 6) share one `matchesTutor` (or equivalently-named) utility, not two separate implementations of "does this tutor match this subject/grade/time."
- [ ] The shared match utility's grade check returns neutral (a match, not an exclusion) whenever the lead's grade value is blank or not an exact `GRADE_LEVELS` entry — verify by reading the grade-comparison branch directly, not just that a grade field exists. **Added based on challenger finding.**
- [ ] `npm run lint` and `npm run build` both pass with no new warnings introduced by this feature's files.
