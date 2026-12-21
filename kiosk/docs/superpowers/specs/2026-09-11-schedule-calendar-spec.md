# Company Schedule/Calendar Spec

## Executive Summary

This adds a new, company-wide Schedule page — the business's central calendar — built on `react-big-calendar` (rendering) and `rrule` (recurrence), reading from a new `calendarEvents` Firestore collection. That collection mirrors three existing sources (tutoring sessions and tours from `leads`, and nothing else automatically — room bookings stay separate per your answer) plus owner-created freeform one-off/recurring events, so the calendar is always a live, read-mostly view of what's already happening in the app rather than a second place things get scheduled. The one write action available directly from the calendar to ALL staff is reserving/changing/removing a room for any event (session, tour, or freeform) — this reuses the existing `roomReservations` collection and its exact conflict-check logic, so a room held from the calendar shows up as unavailable in the pre-existing Room Availability screens with zero changes needed there, and vice versa. Owners can additionally create, edit, and delete freeform events (including editing a single occurrence of a recurring series without touching the rest). Staff see their own tutoring sessions plus every company-wide event; owners see everything. Touches ~10 files, adds 2 new npm dependencies. Main risk: this is the first place two Cloud-Function-side auth patterns (owner-only, and now "any active staff session") and three independent data sources (leads, room reservations, freeform events) all have to stay consistent with each other — mitigated by mirroring this codebase's existing, already-proven `roomBlockRules`/`roomBlockInstances` idempotent-materialization pattern for everything new here, rather than inventing a different approach.

---

## Spec

### Feature Description

- A new **Schedule** page, visible to every logged-in staff member (not gated to owners, unlike Admin Panel/Client Intake), showing a `react-big-calendar` view (Month/Week/Day/Agenda toggle, defaulting to Week for iPad-sized screens) of:
  - **Tutoring sessions** — mirrored automatically from `leads` once `confirmLeadScheduling`/`markLeadScheduled` fires. Color: session color. Assigned to the scheduled tutor.
  - **Tours** — mirrored automatically from `leads` once `markLeadTourScheduled` fires. Color: tour color. Company-wide (no single tutor owns a tour).
  - **Freeform events** — created directly by an owner, one-off or recurring (daily/weekly/custom days, with an end date or occurrence count — using `rrule` under the hood). Color: owner-chosen, defaulting to a company-event color.
- **Visibility filtering:** staff see their own tutoring sessions (`assignedUserId === current user`) plus every event, regardless of type, that isn't tied to a different specific tutor (tours, freeform events — both company-wide by default). Owners see everything, unfiltered.
- **The calendar itself is read-only for regular staff** — no drag-to-reschedule, no creating/editing/deleting events. The ONE interactive action available to any staff member is: click an event → **Reserve/Change/Remove Room**, which reserves that room for the event's time (rounded up to whole hours to match the existing room system's granularity), reuses the existing room-conflict check, and can later be changed or removed by the person who reserved it (or by an owner).
- **Owners additionally get:** a "+ New Event" action to create freeform events (one-off or recurring), and Edit/Delete on any freeform event — including editing or deleting a single occurrence of a recurring series independently of the rest.
- Room reservations, once made from the calendar, are visible in — and block the same slot in — the existing Room Availability screens (`FloorPlan.jsx`), because they're written into the exact same `roomReservations` collection those screens already read from. No changes needed to those screens at all.

### Architecture Decisions

- **`calendarEvents` is a mirror, not a second source of truth for sessions/tours.** Confirmed by reading `functions/index.js` directly: `confirmLeadScheduling` (line 2077), `markLeadScheduled` (line 2001), and `markLeadTourScheduled` (line 2172) are the only places a lead becomes "scheduled" today. Each of these gets one additional write — upserting a `calendarEvents/lead_${leadId}` doc — inside the same flow, immediately after the existing transaction/email logic (not replacing any of it). `leads` remains the system of record; `calendarEvents` is what the UI actually renders.
- **A lead's tutor NAME is not enough — the calendar needs the tutor's actual user ID for per-staff filtering.** Confirmed by reading `confirmLeadScheduling`: it only accepts/stores `scheduledTutor` as a free-text name string (copied from whatever name was on the tutor's account at scheduling time), never a user ID. This is a real, necessary prerequisite gap: this spec adds an optional `scheduledTutorId` parameter to `confirmLeadScheduling` and `markLeadScheduled`, populated from the tutor's actual account ID (which `ClientIntake.jsx` already has in hand at both call sites — the picked-tutor object and the Mark Scheduled modal's `activeTutors` select). This is an additive, backward-compatible field on an already-shipped function from the prior (unmerged) chunk, not a breaking change.
- **Recurring freeform events reuse this codebase's existing recurring-materialization pattern, not a new one.** Confirmed by reading `roomBlockRules`/`roomBlockInstances`/`syncRoomBlockInstancesDaily`/`buildBlockInstancesForRule` (functions/index.js:376-437, 837-843): recurring "rules" are stored once, then a daily scheduled function materializes concrete dated instances into a rolling window, using a **deterministic instance ID** so re-running the sync is naturally idempotent and never overwrites an instance that already exists. This spec's `calendarEventSeries` + `calendarEvents` occurrence docs follow the identical shape: a series doc holds an `rrule` string (from the `rrule` npm library, chosen at GATE 1) plus the event template; a daily `syncCalendarEventSeriesDaily` function expands it into occurrence docs at deterministic IDs (`${seriesId}_${occurrenceDate}`) for the same -1 month/+4 months window you specified, skipping any ID that already exists — which is also exactly how a single-occurrence edit or delete survives the next day's sync without any separate "exceptions list": editing an occurrence writes real content to that deterministic ID with `isOverride: true`; deleting one writes a `isCanceled: true` tombstone at that same ID. Both are simply "already exists → skip" as far as the sync is concerned.
- **Room reservation from the calendar reuses `roomReservations` and its exact conflict-check — it does not introduce a second concept of "is this room free."** Confirmed by reading `reserveRoomSlot` (functions/index.js:503-572) and `cancelRoomReservation` (574-598) in full: the existing conflict check is simply "does a doc exist at the deterministic ID `${roomId}_${date}_${startHour}`" — there is no separate "room status" computation to duplicate elsewhere. The new `reserveEventRoomSlot` function writes into this exact collection with this exact ID scheme (one doc per hour, for events spanning more than one hour), which means `FloorPlan.jsx`, `AdminRoomsTab.jsx`, and `Login.jsx` (all of which already subscribe to this collection) show the new reservations correctly with **zero changes** — this is the single most important reuse point in this spec, per the conflict detector's explicit recommendation.
- **A new, generic (non-owner) session-auth helper is needed and is a minimal, additive extension.** Confirmed by reading `getActiveOwnerSessionUser` (functions/index.js:335-368): it's role-restricted to `'owner'`. **Changed based on challenger finding:** the codebase already has a generic active-session check, `assertActiveEmployeeSession(employeeId, deviceId)` (functions/index.js:998-1011, used by `clockIn`/`clockOut`) — but it's a *verify-this-claimed-identity* function (throws or returns nothing; the caller already knows/passes the employeeId) not a *look-up-and-return-who-this-is* function. The new room-reservation functions need the latter shape, since `roomReservations` docs must be stamped with a server-determined `employeeId`/`employeeName`, not a client-asserted one. So this spec still adds `getActiveSessionUser({ userId, deviceId })` — identical to `getActiveOwnerSessionUser` minus the `role !== 'owner'` check — but the Reuse Inventory now explicitly notes `assertActiveEmployeeSession` as the considered-and-correctly-not-reused precedent, so the next person to touch this area doesn't have to rediscover the shape mismatch. This helper is used by the new room-reservation functions (and layered into `cancelRoomReservation` as an additional fallback, alongside its existing owner-session/PIN paths) so a logged-in staff member never has to re-enter their PIN just to toggle a room on an event they're already viewing.
- **"Room follows the event if it's rescheduled" only applies where a reschedule path actually exists.** Confirmed by reading `confirmLeadScheduling`'s claim guard (`status === 'new' || status === 'waiver_sent'`): once a lead reaches `'scheduled'`, no existing function can move it to a *different* scheduled time — there is no reschedule-an-already-confirmed-session capability anywhere in this codebase today. So "move the room reservation automatically when the session reschedules" has no trigger to attach to yet. What DOES exist, and IS built here: when a scheduled lead's calendar event is removed entirely (via `markLeadLost`, or the escalation function's auto-cancellation), its mirrored `calendarEvents` doc and any room reservation attached to it are released together. See Flagged Assumptions.
- **`calendarEvents`/`calendarEventSeries` are Cloud-Functions-only, matching `leads` — not publicly readable like `roomReservations`.** **Changed based on challenger finding (CRITICAL):** the original design assumed `calendarEvents` would follow the `roomReservations` precedent (`firestore.rules:136-138`, `allow read: if true`) with visibility filtering done client-side after loading everything. But `calendarEvents` mirrors `leads` data (student names, tutor assignments) directly from a collection that is deliberately `allow read, write: if false` (`firestore.rules:116-118`) with zero direct client read today — making the new collection publicly readable would hand every staff browser every other tutor's session details (and every freeform event, before any UI filtering happens), a genuine new PII exposure, not a restatement of an already-accepted risk. Fixed: `calendarEvents` and `calendarEventSeries` get `allow read, write: if false`, matching `leads` exactly. A new `listCalendarEvents` (any active staff, via `getActiveSessionUser` or PIN) Cloud Function does the visibility filtering **server-side** before returning data — mirroring exactly how `listLeads` (owner-gated) already works, just staff-callable instead of owner-only. The client never receives an event it isn't allowed to see.
- **`reserveEventRoomSlot` deliberately relaxes, rather than silently drops, two of `reserveRoomSlot`'s checks.** **Changed based on challenger finding (IMPORTANT):** `reserveRoomSlot` (functions/index.js:503-572) enforces a 30-minute booking-cutoff (line 517-522) and a duplicate-employee-per-hour check (543-552) that `writeInstancesWithConflictCheck` alone does not provide. The 30-minute cutoff is a walk-up-kiosk-specific rule ("you can only book *right now*") that doesn't make sense for a calendar event scheduled in advance — dropping it is intentional, not an oversight, and is now stated explicitly rather than left silent. In its place, `reserveEventRoomSlot` adds a simple "the slot's end time has not already passed" check (reject reserving a room for an hour that's already over — sanity, not a booking-window restriction). The duplicate-employee-per-hour check IS still meaningful here (the same staff member could otherwise reserve two different rooms for overlapping calendar events) and is explicitly carried forward, reusing the identical query pattern.
- **Rounding a room reservation's duration up to whole hours can land outside `OPERATING_HOURS` (7am-9pm) — this now fails with a clear error instead of an unhandled one.** **Changed based on challenger finding (MINOR):** `assertValidHour` (functions/index.js:176-180) already throws for any hour outside `{ start: 7, end: 21 }`, and every existing room-booking UI clamps its hour options to this range by construction (`roomsService.js:137`) — but nothing constrained a freeform event's time or a session's rounded-up duration to the same range. `reserveEventRoomSlot` now explicitly re-validates every hour it's about to write against `OPERATING_HOURS` *before* starting the transaction, and returns a friendly `failed-precondition` ("This time is outside the room-booking window (7am-9pm)") rather than letting `assertValidHour`'s generic error surface from deep inside the call. The calendar event itself still displays and is otherwise fully usable — only room-reservation is unavailable for a slot outside operating hours.
- **Sessions get a default 1-hour duration on the calendar.** `leads` has no explicit session-duration field — only a start time (`scheduledAt`). This matches the existing room system's hourly granularity throughout the app. See Flagged Assumptions.
- **`react-big-calendar` (v1.20.0, confirmed React 19–compatible via its own peer-dependency range) + `rrule`** are added as new dependencies, using `react-big-calendar`'s built-in Luxon localizer (`luxon` is already a dependency, and is the timezone-safe convention this app's server-side scheduling code already uses — `date-fns`, also already present, stays as-is for the unrelated, existing `CalendarView.jsx`).

### Data Model Changes

New collection, `calendarEvents/{eventId}`:
```
type: 'session' | 'tour' | 'freeform'
title: string
start: string (ISO instant)
end: string (ISO instant)
color: string                       // derived from `type` for session/tour; owner-chosen for freeform
visibility: 'company' | 'personal'  // 'personal' only ever used for session (tied to one tutor); everything else is 'company'
assignedUserId: string | null       // the tutor's user id, for session type only
sourceLeadId: string | null         // set for session/tour, null for freeform
seriesId: string | null             // set only for a freeform event that's part of a recurring series
isOverride: boolean                 // true if this specific occurrence was individually edited
isCanceled: boolean                 // tombstone for an individually-deleted occurrence, or a removed session/tour
roomId: string | null               // denormalized, for calendar display only — roomReservations is still the source of truth
roomReservationIds: array<string> | null   // the specific roomReservations doc ids backing this event's room hold (one per hour)
createdBy: string | null            // userId, for freeform events
createdAt: string (ISO)
updatedAt: string (ISO)
```

For a session/tour, `eventId` is always `lead_${leadId}` (deterministic — one calendar event per lead, upserted in place). For a freeform occurrence, `eventId` is `${seriesId}_${occurrenceDate}` for a recurring series, or a normal auto-generated doc ID for a genuine one-off.

New collection, `calendarEventSeries/{seriesId}` (only for recurring freeform events):
```
title: string
color: string
startHour: number, durationMinutes: number   // template time-of-day + length for each occurrence
rrule: string          // RFC5545 rule string, produced by the `rrule` library from the owner's form input
startDate: string (yyyy-MM-dd), endDate: string | null
isActive: boolean      // false once the whole series is deleted
createdBy: string, createdAt: string (ISO)
```

Existing `leads` documents gain one new optional field: `scheduledTutorId: string | null` (populated going forward by `confirmLeadScheduling`/`markLeadScheduled`; `null` for leads scheduled before this change, which will simply show as company-wide-visible on the calendar rather than filtered to a specific tutor — see Flagged Assumptions).

Existing `roomReservations` documents gain one new optional field: `calendarEventId: string | null` — set when a reservation was made from the Schedule page, used to denormalize `roomId`/`roomReservationIds` back onto the event and to release the reservation if the event is removed.

**Firestore rules:** `calendarEvents` and `calendarEventSeries` are added as `allow read, write: if false` (Cloud-Functions-only), matching `leads` — **not** `allow read: if true` like `roomReservations`, since these collections mirror lead PII. See Architecture Decisions (Changed based on challenger finding).

### API Changes

- `confirmLeadScheduling`, `markLeadScheduled`: accept optional `scheduledTutorId`; on success, upsert `calendarEvents/lead_${leadId}` (type `'session'`, `assignedUserId: scheduledTutorId || null`, `visibility: scheduledTutorId ? 'personal' : 'company'`).
- `markLeadTourScheduled`: on success, upsert `calendarEvents/lead_${leadId}` (type `'tour'`, `visibility: 'company'`, no `assignedUserId`).
- `markLeadLost`, and `sendConfirmedSessionEscalation`'s 48h cancellation branch: on success, mark the corresponding `calendarEvents/lead_${leadId}` doc `isCanceled: true` and, if it has `roomReservationIds`, delete those `roomReservations` docs too.
- New `exports.createCalendarEvent` (owner-only, `getAuthorizedOwner`) — one-off: writes a single `calendarEvents` doc directly. Recurring: writes a `calendarEventSeries` doc, then immediately materializes the current window's occurrences (reusing the same logic the daily sync uses).
- New `exports.updateCalendarEvent` (owner-only) — `{ eventId, scope: 'occurrence' | 'series', ...fields }`. `'occurrence'` updates just that `calendarEvents` doc and sets `isOverride: true`. `'series'` updates the `calendarEventSeries` template and re-materializes all future, non-overridden occurrences.
- New `exports.deleteCalendarEvent` (owner-only) — `{ eventId, scope: 'occurrence' | 'series' }`. `'occurrence'` sets `isCanceled: true` on that doc (tombstone, so the daily sync doesn't recreate it) and releases any room reservation attached to it. `'series'` marks the series `isActive: false` and cancels all its future, not-yet-passed occurrence docs the same way.
- New `exports.syncCalendarEventSeriesDaily` (`onSchedule`, `{ schedule: '0 5 * * *', timeZone: 'UTC' }` — same cadence as the existing `syncRoomBlockInstancesDaily`) — for every active series, expands its `rrule` between (today − 1 month) and (today + 4 months) via the `rrule` library, and upserts any occurrence doc that doesn't already exist at its deterministic ID (skipping ones that do, whether overridden or canceled).
- New `exports.reserveEventRoomSlot` (any active staff — session via new `getActiveSessionUser`, or PIN fallback) — `{ eventId, roomId, date, startHour, endHour }`. Validates every hour to be reserved against `OPERATING_HOURS` up front (friendly `failed-precondition` if any hour is out of range, per Architecture Decisions). Reuses `assertValidRoom`/`assertValidDate` and `writeInstancesWithConflictCheck`'s reservation-doc-exists check to write one `roomReservations` doc per hour (rounding the event's actual duration up to whole hours), each tagged `calendarEventId: eventId`; also runs the same duplicate-employee-per-hour query `reserveRoomSlot` uses (carried forward deliberately), but does NOT apply `reserveRoomSlot`'s 30-minute booking-cutoff (a walk-up-specific rule that doesn't apply to advance-scheduled calendar events) — instead rejects only if the slot's end time has already passed. Updates the `calendarEvents` doc's `roomId`/`roomReservationIds` after the transaction commits.
- `cancelRoomReservation`: extended to accept a generic staff session (`getActiveSessionUser`) as an additional auth path alongside its existing owner-session/PIN checks (unchanged behavior otherwise); when the reservation being canceled has a `calendarEventId`, also clears `roomId`/`roomReservationIds` off that event doc.
- New `exports.getActiveSessionUser` — internal helper only (not itself an `onCall`), identical to `getActiveOwnerSessionUser` minus the owner-role check (see Architecture Decisions for why `assertActiveEmployeeSession` isn't reused directly instead — different shape, verify-claimed-identity vs. look-up-and-return).
- New `exports.listCalendarEvents` (any active staff, via `getActiveSessionUser` or PIN) — queries `calendarEvents` for the -1 month/+4 months window and returns only what the calling user is allowed to see: owners get everything; everyone else gets `visibility === 'company'` events plus `assignedUserId === caller.id` events. Filtering happens here, server-side — mirrors `listLeads`'s existing owner-gated pattern, just staff-callable.

### UI Changes

- New `src/pages/Schedule.jsx`: `react-big-calendar` (Luxon localizer) with Month/Week/Day/Agenda view toggle, defaulting to Week (better fit for the iPad screens this is primarily used on). Events color-coded by `type`. Clicking an event opens a detail modal (reusing `Modal.jsx`) showing its details and a Reserve/Change/Remove Room control (available to every staff member); if the logged-in user is an owner and the event is freeform, Edit/Delete controls are also shown, with an occurrence-vs-series prompt for recurring events. An owner-only "+ New Event" button opens a create form (title, color, one-off date/time or a recurring-rule builder: frequency, interval, days, end date/count).
- Visibility filtering happens **server-side**, inside the new `listCalendarEvents` callable (per API Changes, changed based on challenger finding) — the client only ever receives events it's allowed to see; there is no direct Firestore listener on `calendarEvents` (it's Cloud-Functions-only, like `leads`).
- `src/pages/Dashboard.jsx`: a new, **ungated** nav button — "Company Schedule" (deliberately distinct from the existing "View Calendar" button, which opens the unrelated time-clock `CalendarView` and stays exactly as-is) — wired to a new `currentView === 'schedule'` case in `src/App.jsx`.
- `src/services/calendarService.js` (new): thin wrappers around the new Cloud Functions, matching the existing `leadsService.js`/`roomsService.js` wrapper convention.
- `src/services/roomsService.js`: add `reserveEventRoomSlot`/reuse existing `cancelRoomReservation` wrapper for the calendar's room-reservation UI.

### Out of Scope

- Drag-to-reschedule or any other calendar-side editing of tutoring sessions/tours — the calendar is read-only for those; rescheduling (if ever added) belongs to the existing Client Intake flows.
- Rescheduling an already-`'scheduled'` lead to a new time at all — no such capability exists anywhere in this codebase today, calendar or otherwise, so "the room follows the session if it reschedules" isn't reachable in this chunk. Only "the room releases if the session is deleted/lost/canceled" is built.
- Backfilling `scheduledTutorId` on leads scheduled before this change — they display as company-wide-visible rather than filtered to a tutor.
- Personal (non-company-wide) freeform events assigned to one specific staff member — not requested; all freeform events are company-wide.
- Notifications/reminders for calendar events, external calendar sync/export (Google/iCal), and any tutor-specific permission model beyond what already exists.
- Any change to the existing Room Availability booking flow's own UI (`FloorPlan.jsx`, `BookingPINModal.jsx`) — it keeps working exactly as today; this feature only adds a second way to write into the same underlying collection.

### Flagged Assumptions

- **Assumption:** Sessions default to a 1-hour duration on the calendar (leads have no explicit duration field).
  - **Reasoning:** Matches the existing room system's hourly granularity used throughout the app.
  - **Risk if wrong:** A session that's actually longer or shorter than an hour would display/room-reserve for the wrong duration. Low-risk to adjust later if leads ever gain a real duration field.
- **Assumption:** Leads scheduled before this ships (no `scheduledTutorId`) show as company-wide-visible on the calendar rather than hidden or mis-attributed.
  - **Reasoning:** Showing them company-wide is strictly safer than guessing a tutor identity from a name string, and than hiding real, already-scheduled sessions from the calendar entirely.
  - **Risk if wrong:** Old sessions appear to every staff member instead of being filtered to just their tutor, until they naturally age out of the ±window.
- **Assumption:** "Room follows the event automatically if rescheduled" is out of scope, since no reschedule-an-already-confirmed-lead capability exists yet (see Out of Scope). Only "room releases if the event is deleted/lost/canceled" is built.
  - **Reasoning:** Building a net-new reschedule capability for already-confirmed leads is a materially separate, unrequested feature; scoping it in here would silently balloon this chunk.
  - **Risk if wrong:** If you did mean for this chunk to also add a reschedule-a-confirmed-session capability, that's a follow-up chunk, not a gap in what's built here.
- **Assumption:** All freeform events are `visibility: 'company'` (no personal-to-one-staff-member freeform events).
  - **Reasoning:** Not requested — you described freeform events as generic, calendar-wide things (meetings, holidays), and owners are the only ones who create them.
  - **Risk if wrong:** If an owner later wants to create a freeform event visible to just one staff member, that needs a small follow-up (an optional `assignedUserId` on freeform events, already structurally supported by the data model above — just not exposed in the create-event UI yet).

### Research Discoveries

- **Discovery:** `confirmLeadScheduling`/`markLeadScheduled` never capture the scheduled tutor's actual user ID, only a free-text name string.
  - **Impact:** Required adding `scheduledTutorId` to both functions as a prerequisite for any per-staff calendar filtering to work at all — otherwise there'd be no reliable way to know whose session a calendar event belongs to.
- **Discovery:** The existing `roomBlockRules`/`roomBlockInstances`/`syncRoomBlockInstancesDaily` system already solves "materialize a recurring rule into a rolling window of concrete, individually-overridable instances" — the exact problem recurring freeform calendar events also have.
  - **Impact:** This spec's recurring-event architecture directly mirrors that existing, already-proven pattern (deterministic instance IDs, skip-if-exists idempotency) instead of inventing a new approach.
- **Discovery:** Room-conflict checking in this codebase has no standalone "is this slot free" function — it's simply "does a doc exist at a deterministic ID" (`getReservationRef`/`getBlockInstanceRef`), checked inline inside each transaction.
  - **Impact:** This is actually the easiest possible integration point — the new room-reservation-from-calendar feature writes into the exact same collection with the exact same ID scheme, so every existing room-status UI picks it up with zero changes, rather than needing a new shared "room status" abstraction.
- **Discovery:** An open, unmerged PR (`claude/fix-reservation-error-pJGoJ`, PR #1) also modifies `functions/index.js`, `roomsService.js`, and `BookingPINModal.jsx` — the exact room-booking files this spec's room-reservation piece touches.
  - **Impact:** Textual/functional merge conflicts are possible once both this PR and PR #1 eventually land, depending on merge order. Flagged for you to be aware of when merging — not something fixable from inside this chunk, since PR #1's contents aren't visible to this branch.

---

## Reuse Inventory

Must reuse — do not recreate:
- `getReservationRef`, `getBlockInstanceRef`, `assertValidRoom`, `assertValidHour`, `assertValidDate`, `writeInstancesWithConflictCheck`, `ROOM_RESERVATIONS_COLLECTION` (functions/index.js) — the entire room-conflict-check machinery, reused as-is for `reserveEventRoomSlot`.
- `matchesRuleOnDate`/`buildBlockInstancesForRule`/`getRuleDateWindow`'s *pattern* (functions/index.js:376-437) — the deterministic-ID, skip-if-exists materialization shape, mirrored (not literally shared, since it's room-specific in structure) for the new calendar-event series sync.
- `getActiveOwnerSessionUser` (functions/index.js:335) — the shape to mirror exactly (minus the role check) for the new `getActiveSessionUser`. (`assertActiveEmployeeSession`, functions/index.js:998-1011, was considered but is a different shape — verify-a-claimed-identity, not look-up-and-return — so it's not directly reusable here; noted so this isn't rediscovered later.)
- `getAuthorizedOwner`, `getRateLimitKeyFromRequest`, `getUserByPin` — reused as-is for every new owner-only or PIN-fallback callable.
- `listLeads`'s owner-gated, server-side-filtered pattern (functions/index.js) — the template for the new `listCalendarEvents`, just staff-callable instead of owner-only.
- `formatHourLabel` (src/services/roomsService.js) — reused in the new Schedule page's room-reservation UI.
- `Modal.jsx` — reused for the event-detail and create/edit-event modals.
- `getAllAccounts()` (src/services/authService.js) — reused to resolve tutor names/ids for display and for populating `scheduledTutorId` client-side.
- `luxon` (already a dependency) — used for the calendar's localizer and all new server-side date math, matching the existing convention (not `date-fns`, which stays scoped to the unrelated `CalendarView.jsx`).

Can extend:
- `confirmLeadScheduling`, `markLeadScheduled`, `markLeadTourScheduled`, `markLeadLost`, `sendConfirmedSessionEscalation` (functions/index.js) — each gets one additional mirror-write/mirror-removal, no change to existing behavior.
- `cancelRoomReservation` (functions/index.js) — additional generic-staff-session auth path, plus clearing a linked calendar event's denormalized room fields.
- `src/services/roomsService.js` — new `reserveEventRoomSlot`/`cancelRoomReservation`-for-calendar wrapper exports.
- `src/pages/Dashboard.jsx`, `src/App.jsx` — new nav entry and view-routing case.

---

## Implementation Plan

### Step 1: Dependencies
- **Files:** `package.json`.
- **Modify details:** Add `react-big-calendar@^1.20.0` and `rrule@^2.8.1` (both confirmed React-19-compatible / peer-dependency-free above). Run `npm install`.
- **Watch out:** confirm `npm run build` still succeeds after install before touching any other file — catches a bad peer-dep resolution immediately rather than mid-feature.

### Step 2: `scheduledTutorId` on leads + `getActiveSessionUser` helper
- **Files:** modify `functions/index.js`.
- **Modify details:** Add optional `scheduledTutorId` param to `confirmLeadScheduling` and `markLeadScheduled`, stored on the lead update alongside the existing `scheduledTutor` name. Add `getActiveSessionUser({ userId, deviceId })` — identical to `getActiveOwnerSessionUser` (line 335) minus the `role !== 'owner'` check.
- **Reuse:** `getActiveOwnerSessionUser`'s exact shape.
- **Watch out:** this is a pure addition to two already-shipped functions from the in-flight prior chunk — do not change their existing claim-then-act/email logic at all.

### Step 3: Mirror-write session/tour lifecycle into `calendarEvents`
- **Files:** modify `functions/index.js`.
- **Modify details:** Add an internal `upsertLeadCalendarEvent(leadRef, leadData, type)` helper writing/updating `calendarEvents/lead_${leadId}` (fields per Data Model Changes). Call it from `confirmLeadScheduling`/`markLeadScheduled` (type `'session'`) and `markLeadTourScheduled` (type `'tour'`), after their existing success paths. Add an internal `cancelLeadCalendarEvent(leadId)` helper that sets `isCanceled: true` on the mirrored doc and deletes any `roomReservations` docs listed in its `roomReservationIds`; call it from `markLeadLost` and from `sendConfirmedSessionEscalation`'s 48h cancellation branch.
- **Reuse:** the lead data already available in each function's existing transaction/handler — no new reads needed beyond what's already fetched.
- **Watch out:** these are additive side-effect writes after each function's existing primary logic already succeeded — a failure writing the mirror doc must not roll back or fail the lead-scheduling action itself (log and continue, matching this codebase's established "best-effort secondary write" pattern from `confirmLeadScheduling`'s own tutor-email handling).

### Step 4: Freeform event CRUD + recurring materialization
- **Files:** modify `functions/index.js`; add `rrule` import.
- **Modify details:** `createCalendarEvent`, `updateCalendarEvent`, `deleteCalendarEvent` (all owner-only via `getAuthorizedOwner`), plus `syncCalendarEventSeriesDaily` (`onSchedule`, `'0 5 * * *'`, mirroring `syncRoomBlockInstancesDaily`'s cadence) per API Changes above. Use `rrule`'s `RRule.fromString(series.rrule).between(windowStart, windowEnd)` to compute occurrence dates for the -1 month/+4 months window.
- **Reuse:** the deterministic-ID/skip-if-exists materialization pattern from `buildBlockInstancesForRule`/room-block sync, adapted to calendar events.
- **Watch out:** `updateCalendarEvent`/`deleteCalendarEvent` with `scope: 'occurrence'` must never touch the `calendarEventSeries` doc; `scope: 'series'` must never silently overwrite an occurrence that already has `isOverride: true`.

### Step 5: Room reservation for calendar events + `listCalendarEvents`
- **Files:** modify `functions/index.js`.
- **Modify details:** `reserveEventRoomSlot` (per API Changes) — validates every target hour against `OPERATING_HOURS` up front (friendly error if out of range), rounds duration up to whole hours, runs the same duplicate-employee-per-hour query `reserveRoomSlot` uses, rejects only if the slot's end time has already passed (not `reserveRoomSlot`'s 30-min cutoff), writes one `roomReservations` doc per hour via `writeInstancesWithConflictCheck` (each tagged `calendarEventId`), then updates the `calendarEvents` doc's `roomId`/`roomReservationIds`. Extend `cancelRoomReservation` to try `getActiveSessionUser` as an additional auth fallback (alongside its existing owner-session/PIN checks), and to clear the linked event's `roomId`/`roomReservationIds` when the canceled reservation has a `calendarEventId`. Add `listCalendarEvents` (staff-callable, server-side visibility filtering, per API Changes).
- **Reuse:** `assertValidRoom`/`assertValidDate`, `writeInstancesWithConflictCheck`, `getReservationRef`, `OPERATING_HOURS`, `listLeads`'s filtering-and-return shape.
- **Watch out:** do not change `reserveRoomSlot` itself (the existing walk-up room-booking function) — `reserveEventRoomSlot` is a separate function that happens to write into the same collection/ID scheme, not a modification of the existing one, to minimize footprint on code an unrelated open PR (#1) is also touching.

### Step 6: Client service layer
- **Files:** new `src/services/calendarService.js`; modify `src/services/roomsService.js`.
- **Modify details:** Wrapper functions for every new Cloud Function, matching the `authArgs(currentUser)` convention already used in `leadsService.js`.
- **Reuse:** `leadsService.js`'s wrapper pattern exactly.
- **Watch out:** none.

### Step 7: Schedule page
- **Files:** new `src/pages/Schedule.jsx`.
- **Modify details:** `react-big-calendar` with the Luxon localizer; Month/Week/Day/Agenda toggle defaulting to Week; loads events via `listCalendarEvents` (already filtered server-side, per Step 5 — no client-side visibility logic needed); color-coded events by `type`; event-click detail modal (via `Modal.jsx`) with Reserve/Change/Remove Room for any staff member, plus Edit/Delete (with occurrence-vs-series prompt) for owners on freeform events; owner-only "+ New Event" form (one-off or recurring-rule builder).
- **Reuse:** `Modal.jsx`, `formatHourLabel`, `getAllAccounts()`.
- **Watch out:** touch-friendly sizing throughout (large tap targets, no hover-only affordances) — this is primarily an iPad-used feature.

### Step 8: Nav wiring
- **Files:** modify `src/pages/Dashboard.jsx`, `src/App.jsx`.
- **Modify details:** New ungated "Company Schedule" nav button (distinct label from the existing "View Calendar" time-clock button) and `currentView === 'schedule'` case.
- **Reuse:** the existing `currentView` state-machine pattern already used for every other page.
- **Watch out:** do not touch or rename the existing "View Calendar"/`CalendarView` time-clock feature.

### Final Step: Lint + Build
- Run `npm run lint` — must pass.
- Run `npm run build` — must pass.
- Fix any issues and rerun until both pass.

---

## Quality Criteria

- [ ] `reserveEventRoomSlot` writes into the exact same `roomReservations` collection and `${roomId}_${date}_${startHour}` ID scheme as the existing `reserveRoomSlot` — verified directly against the code, not just by description.
- [ ] `reserveRoomSlot` itself is byte-for-byte unchanged in this diff.
- [ ] No new function duplicates `writeInstancesWithConflictCheck`'s conflict-check logic — it's imported/called, not reimplemented.
- [ ] The daily `syncCalendarEventSeriesDaily` sync never overwrites an occurrence doc that already exists (whether `isOverride: true` or `isCanceled: true`) — verified against the actual write condition in the code.
- [ ] `confirmLeadScheduling`/`markLeadScheduled`/`markLeadTourScheduled`'s existing claim-then-act/email logic is unchanged except for the additive mirror-write appended after success.
- [ ] A failure writing the `calendarEvents` mirror doc does not cause the underlying lead-scheduling Cloud Function to throw or roll back its primary action.
- [ ] `markLeadLost` and `sendConfirmedSessionEscalation`'s cancellation branch both release any room reservation attached to the canceled event's `roomReservationIds`.
- [ ] `createCalendarEvent`/`updateCalendarEvent`/`deleteCalendarEvent` are owner-only (`getAuthorizedOwner`); `reserveEventRoomSlot`/`cancelRoomReservation` accept any active staff session or PIN, not owner-only.
- [ ] Client-side visibility filtering on the Schedule page correctly shows a staff member their own sessions plus every company-wide event, and shows an owner everything unfiltered — verified against the actual filter predicate in the code.
- [ ] No new component duplicates `Modal.jsx`.
- [ ] `calendarEvents` and `calendarEventSeries` are `allow read, write: if false` in `firestore.rules` — NOT `allow read: if true`. **Added based on challenger finding.**
- [ ] There is no client-side Firestore listener/query directly against `calendarEvents` anywhere in the diff — the Schedule page only ever calls `listCalendarEvents`. **Added based on challenger finding.**
- [ ] `listCalendarEvents` returns only company-wide events plus the caller's own `assignedUserId` events for a non-owner caller, and everything for an owner — verified against the actual filter condition in the code, not just the function's own comment. **Added based on challenger finding.**
- [ ] `reserveEventRoomSlot` validates every target hour against `OPERATING_HOURS` before writing, and rejects with a clear `failed-precondition` (not an unhandled `assertValidHour` throw) if any hour is out of range. **Added based on challenger finding.**
- [ ] `reserveEventRoomSlot` runs the same duplicate-employee-per-hour check `reserveRoomSlot` uses. **Added based on challenger finding.**
- [ ] `npm run lint` and `npm run build` both pass with no new warnings introduced by this feature's files.
