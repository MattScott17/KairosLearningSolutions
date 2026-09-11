# Tutor Availability & Subjects Spec

## Executive Summary

This adds a way for owners to mark specific employees as tutors, and for those tutors to record their weekly recurring availability (hourly slots, 8am-8pm, every day) plus which subjects they teach and the grade range (K through college) they'll cover per subject. Owners get a new read-only tab in the admin panel showing all active tutors' availability and subjects at a glance, so they can match an incoming customer call to an available tutor without calling around. It touches ~7 files: one Cloud Function addition, one new Firestore collection, one new service file, one new admin tab component, and small edits to `AdminPanel.jsx`, `Dashboard.jsx`, and `firestore.rules`. The main risk is scope creep into an actual booking/calendar system — this is explicitly just a capability lookup table, not a scheduler.

---

## Spec

### Feature Description

- An owner can toggle an `isTutor` flag on any employee account (from the existing Accounts tab in `AdminPanel.jsx`).
- A tutor sees a new "My Availability" section from their own Dashboard, where they set:
  - A weekly grid of hourly availability slots (8am-8pm, all 7 days — 12 columns x 7 rows of toggleable cells).
  - A list of subjects they teach, each with a grade floor and ceiling (e.g. "Math: 3rd grade - 8th grade"), picked from a fixed, owner-editable subject list (seeded with Math, Reading, Writing, Science, Test Prep).
- An owner can also edit any tutor's availability/subjects on that tutor's behalf.
- Owners see a new "Tutors" tab in `AdminPanel.jsx` listing every active tutor with their weekly availability grid and subject/grade capabilities, so they can answer "who's free Tuesday at 4pm for 5th grade math?" during a customer call. Deactivated tutors are excluded automatically.

### Architecture Decisions

- **`isTutor` lives on the `users` doc, written via a new owner-only Cloud Function.** The `users` collection is Cloud-Functions-only for writes (`firestore.rules:14-17`), and `isTutor` is a role-like flag no more sensitive than the existing public `role`/`isActive` fields already on that doc — it doesn't need its own collection. A new callable `setTutorStatus` reuses the existing `getAuthorizedOwner({ adminPin, ownerUserId, deviceId, rateLimitKey })` owner-auth helper (already used identically in `reactivateAccount`, `functions/index.js:1512-1519`) and does a plain `userRef.update({ isTutor })` (verified: `reactivateAccount` at `functions/index.js:1527` uses `.update()`, never `.set()`, on `USERS_COLLECTION` docs — no risk of an existing write wiping the new field).
- **Availability + subjects live in a NEW `tutorAvailability/{employeeId}` collection, not on the `users` doc.** The Reuse Finder initially suggested embedding this on the user doc, but the Conflict Detector found `firestore.rules:15` makes `users` publicly readable (`allow read: if true`), used by `AdminPanel.jsx:138` and `authService.js:278` for the employee list and login lookup — piling schedule/subject data onto that doc would make it unnecessarily large and conflate two different read audiences. A separate collection, doc-per-employee (mirroring `ratesService.js:9` — `doc(db, RATES_COLLECTION, employeeId)`), keeps availability data independent and avoids touching the public users-read path at all.
- **`tutorAvailability` writes are Cloud-Functions-only, reads are public — mirroring `sessions`/`timeEntries`, not `rates`/`students`.** *(Changed based on challenger finding — see below.)* `tutorAvailability` is the first collection in this plan with a per-document "only this specific user or an owner may write" identity requirement. `rates`/`students`/`settings` all use `allow read, write: if true`, but none of them carry that identity semantic — they're plain business records anyone with admin access edits, not "this doc belongs to user X." Enforcing "self-or-owner" purely in the UI over an open `allow write: if true` rule is bypassable by any browser calling the Firestore SDK directly with an arbitrary `employeeId` — exactly the "self-promote"/unauthorized-write failure mode `firestore.rules:4-16`'s own comments describe as the reason `users` writes were moved server-side. So `tutorAvailability` follows the `users`/`sessions`/`timeEntries` pattern instead: `allow read: if true; allow write: if false;`, with all writes going through a new `updateTutorAvailability` Cloud Function that verifies the caller is genuinely either (a) the tutor themself, via `assertActiveEmployeeSession(employeeId, deviceId)` (`functions/index.js:980`, the same helper `clockIn`/`clockOut`/`editTimeEntry` already use to verify "this device is currently signed in as this employee" against the `sessions` collection — the app's actual self-identity check, not a UI-only convention), or (b) an owner, via the existing `getAuthorizedOwner` helper. Reads stay public (`allow read: if true`), matching `rates`/`students`/`settings` — the owner-only aggregate *view* is a UI-level restriction (same convention as every other admin-only tab in this app, none of which are backed by owner-only Firestore rules either).
- **The owner-editable subject list lives in the existing `settings` doc**, not a new collection. `settingsService.js` already exposes a generic `getSettings`/`subscribeToSettings`/`updateSettings` trio against a single public `appSettings` doc (`settingsService.js:6,24,53`) — adding a `tutorSubjects: string[]` field reuses this exactly, with no new collection, rules, or service functions needed for the list itself.
- **Availability grid encoding:** each `tutorAvailability` doc stores `weeklyAvailability: { mon: number[], tue: number[], ..., sun: number[] }` where each array holds the available hours (8-19, inclusive, 24-hour) for that day. This mirrors the `startHour`/hour-based encoding already used in `roomsService.js` (`OPERATING_HOURS = { start: 7, end: 21 }`, `formatHourLabel` at `roomsService.js:56`) — `formatHourLabel` is reused directly for rendering hour labels in both the tutor's edit grid and the owner's view.

### Data Model Changes

- **`users/{userId}`** — add `isTutor: boolean` (default `false`, absent = false). Written only via the new `setTutorStatus` Cloud Function.
- **New collection `tutorAvailability/{employeeId}`**:
  ```
  {
    employeeId: string,
    weeklyAvailability: { mon: number[], tue: number[], wed: number[], thu: number[], fri: number[], sat: number[], sun: number[] }, // hours 8-19
    subjects: [{ subject: string, gradeMin: string, gradeMax: string }], // gradeMin/gradeMax from a fixed ordered grade list
    updatedAt: string (ISO)
  }
  ```
- **`settings/appSettings`** — add `tutorSubjects: string[]` (default `['Math', 'Reading', 'Writing', 'Science', 'Test Prep']`).

### API Changes

- New Cloud Function `setTutorStatus` (`functions/index.js`): `onCall(async (request) => { const { userId, isTutor, adminPin, ownerUserId, deviceId } = request.data || {}; ... })`. Owner-only via `getAuthorizedOwner`, same shape as `reactivateAccount`.
- New Cloud Function `updateTutorAvailability` (`functions/index.js`): `onCall(async (request) => { const { employeeId, weeklyAvailability, subjects, deviceId, adminPin, ownerUserId } = request.data || {}; ... })`. *(Changed based on challenger finding.)* Authorizes via `assertActiveEmployeeSession(employeeId, deviceId)` (self-edit) OR `getAuthorizedOwner({ adminPin, ownerUserId, deviceId, rateLimitKey })` (owner-edit-on-behalf-of), then `.set(tutorAvailabilityRef, { employeeId, weeklyAvailability, subjects, updatedAt }, { merge: true })`.
- `tutorAvailability` reads go directly through the client SDK (public read, matching `rates`/`students`/`settings`) — only writes are Cloud-Functions-gated.

### UI Changes

- **`AdminPanel.jsx`**: Accounts tab (~line 1580-1600) gets a "Tutor" toggle button next to each employee row (excluding owners), calling the new `setTutorStatus`. A new `'tutors'` entry added to the tab list at line 814, with a new block (mirroring the `'rooms'` tab wiring at line 1623) rendering a new `AdminTutorsTab` component.
- **New `src/components/tutors/AdminTutorsTab.jsx`**: owner-only view listing all `isTutor === true && isActive !== false` employees, each showing their weekly availability grid (read-only, reusing `formatHourLabel`) and subject/grade list.
- **`Dashboard.jsx`**: for a logged-in user with `isTutor === true`, a new option added alongside the existing `currentView` state (`Dashboard.jsx:59`, currently `useState('clockIn')`) — a `'availability'` view value — with a nav entry to reach it. Renders a new `src/components/tutors/TutorAvailabilityEditor.jsx`, an editable version of the same weekly grid plus a subjects/grade-range form, editable by the tutor themself or an owner viewing on their behalf.
- **New grade range control**: no existing range picker exists in the codebase (confirmed by Reuse Finder's exhaustive search) — build a simple two-`<select>` (floor/ceiling) control using a fixed ordered grade array (`['Pre-K', 'K', '1st', ..., '12th', 'College']`), validating floor ≤ ceiling.

### Out of Scope

- No booking/scheduling calendar, no appointment conflict checking against actual bookings — this is availability/capability *display* only.
- No customer-facing UI — this is staff/tutor-only.
- No new `admin` role — "owner" is the only privileged role, matching existing system.
- No changes to time-tracking/payroll behavior.
- No SMS/email notifications tied to availability changes.

### Flagged Assumptions

- **Assumption:** Availability is a single, non-dated recurring weekly pattern (no date-specific overrides, no "unavailable next week" exceptions).
  - **Reasoning:** The user only described "recurring weekly time blocks," never mentioned exceptions or specific-date overrides.
  - **Risk if wrong:** If tutors need one-off exceptions (e.g. a single day off), this data model can't represent it — would need a follow-up feature for date-specific overrides layered on top of the weekly pattern.
- **Assumption:** All 7 days share the same 8am-8pm hourly slot range (no day-specific hour ranges, e.g. shorter hours on weekends).
  - **Reasoning:** User explicitly said "every day of the week" for 8am-8pm.
  - **Risk if wrong:** Low — the grid still lets a tutor leave weekend cells unchecked, so a day-specific range isn't actually needed even if real-world hours differ per day.

### Research Discoveries

- **Discovery:** The `users` collection is publicly readable end-to-end (`firestore.rules:15`), consumed by both the employee list (`AdminPanel.jsx:138`) and login/PIN lookup (`authService.js:278`).
  - **Impact:** Availability and subject data were moved out of the `users` doc into a dedicated `tutorAvailability` collection, so schedule details aren't unnecessarily exposed via a document whose read audience/purpose is unrelated (employee listing and login), and so the doc doesn't grow with unrelated feature data.
- **Discovery:** `rates`, `students`, and `settings` collections all use `allow read, write: if true` at the rules level, relying entirely on in-app UI gating for who edits what — there is no per-collection server-side authorization pattern for non-payroll, non-auth data anywhere in this codebase.
  - **Impact:** `tutorAvailability` follows this same convention rather than introducing a new Cloud-Functions-only write model (like `rooms`) that would be inconsistent with how every structurally similar collection in this app already works. Self-or-owner edit enforcement for availability is UI-level, not rules-level.
- **Discovery:** `Dashboard.jsx` already has a `currentView` state variable (`Dashboard.jsx:59`, `useState('clockIn')`) used to switch between dashboard views.
  - **Impact:** Adding tutor self-service reuses this existing view-switching mechanism instead of introducing a second, parallel view-state variable.

---

## Reuse Inventory (from Reuse Finder, verified)

Must reuse — do not recreate:
- `getAuthorizedOwner({ adminPin, ownerUserId, deviceId, rateLimitKey })` owner-auth helper, used identically by `reactivateAccount` (`functions/index.js:1512-1519`) — reuse for `setTutorStatus` and as the owner-fallback path in `updateTutorAvailability`.
- `assertActiveEmployeeSession(employeeId, deviceId)` (`functions/index.js:980`), already used by `clockIn`/`clockOut`/`editTimeEntry` — reuse as the self-edit authorization check in `updateTutorAvailability`. *(Added based on challenger finding — do not invent a new self-identity check.)*
- `doc(db, COLLECTION, employeeId)` per-employee-doc pattern from `ratesService.js:9-10` (`getEmployeeRates`) — template for `tutorAvailabilityService.js`'s read structure.
- `formatHourLabel` from `roomsService.js:56` — reuse directly for rendering hour labels (8am-8pm) in both the tutor's edit grid and the owner's view; do not write a new hour-formatting function.
- `getSettings` / `subscribeToSettings` / `updateSettings` from `settingsService.js:24,41,53` — reuse directly for reading/writing the owner-editable `tutorSubjects` list; no new service functions needed for the subject list.
- Accounts tab active/inactive filtering logic, `AdminPanel.jsx:1568` (`a.isActive !== false` / `a.isActive === false`) — reuse this exact filter condition so `AdminTutorsTab` excludes deactivated tutors.
- `AdminRoomsTab` wiring pattern at `AdminPanel.jsx:1623-1631` (`{activeTab === 'rooms' && (<AdminRoomsTab ... />)}` mounted as an extracted component receiving `user`) — template for wiring `AdminTutorsTab` the same way.

Can extend:
- `functions/index.js` — add `setTutorStatus` alongside `reactivateAccount`/`deactivateAccount` (same file, same pattern).
- `firestore.rules` — add a `match /tutorAvailability/{employeeId}` block mirroring the `rates` block at lines 92-95.
- `settings/appSettings` doc shape — add `tutorSubjects` field; no service changes needed since `updateSettings` already does a merge `setDoc`.

---

## Implementation Plan

### Step 1: Cloud Function — `setTutorStatus`
- **Files:** Modify `functions/index.js`.
- **Modify details:** Add a new `exports.setTutorStatus = onCall(...)` near `reactivateAccount` (~line 1512). Signature: `{ userId, isTutor, adminPin, ownerUserId, deviceId }`. Validate `userId` is a non-empty trimmed string, `isTutor` is a boolean. Call `getAuthorizedOwner({ adminPin, ownerUserId, deviceId, rateLimitKey })` first (rate limit key via `getRateLimitKeyFromRequest(request)`, matching `reactivateAccount`'s first two lines). Then `await userRef.update({ isTutor: !!isTutor })` — `.update()`, not `.set()`, to avoid touching unrelated fields.
- **Reuse:** `getAuthorizedOwner`, `getRateLimitKeyFromRequest`, `getUserRefFn` — all already used by `reactivateAccount`/`deactivateAccount` in this file.
- **Watch out:** `functions/index.js` was recently touched by an overlapping time-entry-validation commit — re-read the current file before editing to avoid stale line numbers.

### Step 1b: Cloud Function — `updateTutorAvailability`
- **Files:** Modify `functions/index.js`.
- **Modify details:** *(Added based on challenger finding.)* Add `exports.updateTutorAvailability = onCall(...)` near `clockIn`/`editTimeEntry`. Signature: `{ employeeId, weeklyAvailability, subjects, deviceId, adminPin, ownerUserId }`. Validate `employeeId` non-empty, `weeklyAvailability` is an object keyed by the 7 expected day codes with number arrays (hours 8-19 only), `subjects` is an array of `{ subject, gradeMin, gradeMax }` with `subject` in the current `tutorSubjects` list and `gradeMin`/`gradeMax` valid `GRADE_LEVELS` entries with floor's index ≤ ceiling's index. Authorize via `assertActiveEmployeeSession(employeeId, deviceId)` (self-edit — succeeds only if this device is currently signed in as `employeeId`, per the `sessions` collection) OR, if that throws, fall back to `getAuthorizedOwner({ adminPin, ownerUserId, deviceId, rateLimitKey })` (owner editing on behalf of another tutor). Reject if neither succeeds. Then `await tutorAvailabilityRef.set({ employeeId, weeklyAvailability, subjects, updatedAt: nowISO }, { merge: true })`.
- **Reuse:** `assertActiveEmployeeSession` (`functions/index.js:980`, already used by `clockIn`/`clockOut`/`editTimeEntry` to verify server-side that a device is genuinely signed in as a given employee), `getAuthorizedOwner`, `getRateLimitKeyFromRequest`.
- **Watch out:** This replaces the originally-planned direct-client-write model for `tutorAvailability` (see Architecture Decisions changelog) — do not also allow direct client `setDoc`/`updateDoc` calls against this collection from `tutorAvailabilityService.js`.

### Step 2: Firestore rules for `tutorAvailability`
- **Files:** Modify `firestore.rules`.
- **Modify details:** *(Changed based on challenger finding — was `allow read, write: if true`.)* Add, near the `sessions`/`timeEntries` blocks: `match /tutorAvailability/{employeeId} { allow read: if true; allow write: if false; }` with a comment noting writes are Cloud-Functions-only (`updateTutorAvailability`), which verifies self-or-owner server-side via `assertActiveEmployeeSession`/`getAuthorizedOwner` — an open `allow write: if true` here would let any browser overwrite or spoof any tutor's schedule with no identity check, the same failure mode `users` writes were already hardened against.
- **Watch out:** `firestore.rules` was recently touched by a PIN-hardening commit — verify the `sessions`/`timeEntries` blocks are still at the expected location before inserting.

### Step 3: `tutorAvailabilityService.js`
- **Files:** Create `src/services/tutorAvailabilityService.js`.
- **Reuse:** Reads (`getTutorAvailability`, `getAllTutorAvailability`, `subscribeToTutorAvailability`) follow `ratesService.js`'s plain `getDoc`/`getDocs`/`onSnapshot` pattern directly against `doc(db, 'tutorAvailability', employeeId)` — reads stay public per Step 2. Writes do NOT use `setDoc` directly (*(changed based on challenger finding)* — this collection is now `allow write: if false`); `updateTutorAvailability` in this service is instead a thin `httpsCallable(functions, 'updateTutorAvailability')` wrapper, matching how `authService.js:26-27` declares `deactivateAccountCallable`/`reactivateAccountCallable`.
- **Functions to export:** `getTutorAvailability(employeeId)` (direct read, default empty shape `{ employeeId, weeklyAvailability: {mon:[],tue:[],wed:[],thu:[],fri:[],sat:[],sun:[]}, subjects: [], updatedAt: null }` if doc doesn't exist), `updateTutorAvailability(employeeId, { weeklyAvailability, subjects, deviceId, adminPin, ownerUserId })` (calls the Cloud Function from Step 1b), `subscribeToTutorAvailability(employeeId, callback)` (onSnapshot, mirrors `studentsService.js`'s live-subscription pairing — reads are still direct/public), `getAllTutorAvailability()` (one-shot `getDocs` over the whole collection, for the owner's aggregate view — joins with the `users` list by `employeeId` on the caller side, not inside this service; bounded to a single collection read at this business's expected scale, under ~50 employees).
- **Watch out:** This is a brand-new file with no existing callers yet — Steps 4 and 5 must both import it, or it's dead code.

### Step 4: Tutor self-service UI on Dashboard
- **Files:** Create `src/components/tutors/TutorAvailabilityEditor.jsx`. Modify `src/pages/Dashboard.jsx`.
- **Modify details (Dashboard.jsx):** Add a nav/menu entry visible only when `user.isTutor === true` (or when an owner is viewing another tutor's dashboard, if that flow exists — otherwise owners edit via Step 5's admin tab instead, per the grilling answer that owners edit "for them," which the admin tab already covers). Clicking it sets `currentView` (existing state, `Dashboard.jsx:59`) to `'availability'`, rendering `<TutorAvailabilityEditor employeeId={user.id} />` alongside the other `currentView === '...' && (...)` blocks.
- **`TutorAvailabilityEditor.jsx` contents:** A 7 (days) x 12 (hours, 8-19) toggleable grid using the same `grid`/`gridTemplateColumns` CSS approach as `CalendarView.jsx:109-132`, labeling hours with `formatHourLabel` from `roomsService.js`. Below it, a repeatable subject row: a `<select>` sourced from `settings.tutorSubjects` (via `getSettings`/`subscribeToSettings`), plus two grade `<select>`s (floor/ceiling) from a fixed `GRADE_LEVELS = ['Pre-K','K','1st',...,'12th','College']` array, validating floor's index ≤ ceiling's index before allowing save. Save button calls `updateTutorAvailability` from Step 3.
- **Reuse:** `formatHourLabel` (`roomsService.js:56`), `getSettings`/`subscribeToSettings` (`settingsService.js`), grid CSS pattern from `CalendarView.jsx`.
- **Watch out:** Must work on mobile per grilling answer — use the same responsive breakpoint variables already computed in `Dashboard.jsx` (`isMobile`, `isTablet`, `isDesktop`, lines ~76-77) to collapse the grid to a scrollable/stacked layout on narrow screens, rather than introducing a new breakpoint system.

### Step 5: Owner aggregate view — `AdminTutorsTab.jsx`
- **Files:** Create `src/components/tutors/AdminTutorsTab.jsx`. Modify `src/pages/AdminPanel.jsx`.
- **Modify details (AdminPanel.jsx):** Add `'tutors'` to the tab array at line 814 (with a display label, e.g. "Tutors"). Add a new render block after the `'rooms'` block (~line 1623): `{activeTab === 'tutors' && (<AdminTutorsTab user={user} />)}`, importing the component the same way `AdminRoomsTab` is imported at line 6.
- **`AdminTutorsTab.jsx` contents:** On mount, load `getAllAccounts`-equivalent employee list (reuse whatever the existing Accounts tab already loads — check `allAccounts` state in `AdminPanel.jsx`, pass it down as a prop rather than re-fetching) filtered to `isTutor === true && isActive !== false` (exact filter condition reused from `AdminPanel.jsx:1568`'s inactive check), then for each, call `getTutorAvailability`/`getAllTutorAvailability` (Step 3) to render a read-only version of the same weekly grid plus the subject/grade list. Also render, per tutor, an "Edit" affordance that reuses `TutorAvailabilityEditor` (Step 4) in an owner-editing mode (pass `employeeId={tutor.id}` — the editor is already generic on `employeeId`, not hardcoded to the logged-in user, so this is reuse, not a fork).
- **Modify details (Accounts tab, AdminPanel.jsx ~line 1580-1600):** Add an "Is Tutor" toggle button next to each non-owner account row, calling a new `setTutorStatus` wrapper added to `authService.js` (a thin `httpsCallable(functions, 'setTutorStatus')` wrapper, matching how `deactivateAccountCallable`/`reactivateAccountCallable` are declared at `authService.js:26-27`).
- **Reuse:** `TutorAvailabilityEditor` (Step 4) in read-only/owner-edit mode — do not build a second grid-rendering component. `AdminRoomsTab` wiring pattern (`AdminPanel.jsx:1623-1631`) for how the tab is mounted.
- **Watch out:** `AdminPanel.jsx` was recently touched by the search-filter fix commit — re-verify current line numbers for the tab array and Accounts tab block before editing, since this spec's line numbers may have shifted slightly.

### Step 6: Seed default subjects
- **Files:** Modify `src/services/settingsService.js`'s `DEFAULT_SETTINGS` (line 15-19).
- **Modify details:** Add `tutorSubjects: ['Math', 'Reading', 'Writing', 'Science', 'Test Prep']` to `DEFAULT_SETTINGS`. No new function needed — existing `getSettings`/`updateSettings` already read/write the whole settings object.
- **Reuse:** `getSettings`, `updateSettings`, `subscribeToSettings` — unchanged, just consumed with the new field.
- **Watch out:** None — purely additive to an existing object literal.

### Final Step: Lint + Build
- Run `npm run lint` — must pass.
- Run `npm run build` — must pass.
- Fix any issues and rerun until both pass.

---

## Quality Criteria

- [ ] `isTutor` is only ever written via the new `setTutorStatus` Cloud Function — no direct client `updateDoc`/`setDoc` call touches `isTutor` on a `users` doc (grep `isTutor` across `src/` should show only reads and the `httpsCallable` invocation).
- [ ] `setTutorStatus` calls `getAuthorizedOwner` before any write, matching `reactivateAccount`'s pattern exactly (same params: `adminPin, ownerUserId, deviceId, rateLimitKey`).
- [ ] `tutorAvailability` writes use `.update()`/merge semantics where partial updates are possible (e.g. updating only `subjects` shouldn't wipe `weeklyAvailability`), not a bare `setDoc` without `{ merge: true }` unless the full object is always written together.
- [ ] `firestore.rules`'s `tutorAvailability` block is `allow read: if true; allow write: if false;` — no direct client `setDoc`/`updateDoc` call anywhere in `src/` writes to the `tutorAvailability` collection; all writes go through the `updateTutorAvailability` Cloud Function. *(Added based on challenger finding.)*
- [ ] `updateTutorAvailability` (Cloud Function) rejects the request unless `assertActiveEmployeeSession(employeeId, deviceId)` succeeds (self-edit) or `getAuthorizedOwner(...)` succeeds (owner override) — verify both paths are actually reachable in the code, not just one. *(Added based on challenger finding.)*
- [ ] No new helper, utility, or component duplicates functionality that already exists in the codebase — every item from the Reuse Inventory (`getAuthorizedOwner`, `formatHourLabel`, `getSettings`/`subscribeToSettings`/`updateSettings`, the Accounts-tab inactive filter condition, the `AdminRoomsTab` mounting pattern) is imported, not recreated.
- [ ] `AdminTutorsTab` excludes any account where `isActive === false`, using the exact same filter condition already used in the Accounts tab (`a.isActive !== false` for the active set) — not a re-derived or subtly different condition.
- [ ] The weekly availability grid and subject/grade list are rendered by a single shared component (`TutorAvailabilityEditor`) in both the tutor's self-service view (Dashboard) and the owner's view/edit affordance (AdminTutorsTab) — no duplicated JSX grid implementation between the two.
- [ ] Grade floor/ceiling validation (floor's index ≤ ceiling's index in the fixed `GRADE_LEVELS` array) is enforced before save, both for a tutor editing their own subjects and an owner editing on their behalf.
- [ ] `TutorAvailabilityEditor` and `AdminTutorsTab` both render correctly at the `isMobile` breakpoint already defined in `Dashboard.jsx` (or an equivalent local check) — verified by manual test on a narrow viewport, not just present in code.
- [ ] Every new function created in `tutorAvailabilityService.js` has at least one real caller in `TutorAvailabilityEditor.jsx` or `AdminTutorsTab.jsx` — no unused exports.
- [ ] `npm run lint` and `npm run build` both pass with no new warnings introduced by this feature's files.

---

### Minor Notes from Challenger

- The challenger's Finding 2 (convention axis) restated the same underlying issue as Finding 1 (`rates`/`students` aren't real precedent for identity-scoped access control) — no separate action needed beyond the Finding 1 fix already applied above (Cloud-Functions-only writes via `assertActiveEmployeeSession`/`getAuthorizedOwner`).
