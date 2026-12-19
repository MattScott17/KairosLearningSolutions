# Lead Waiver Status & Flexible Intake Actions Spec

## Executive Summary

This adds a third New Lead action — "Add to System Only" — for families not ready to book right now: it links the child into the existing `students` roster (so they're trackable and findable) and flags the lead for future Mailchimp/QuickBooks sync, without sending any waiver email. It also adds explicit `waiverSigned` tracking (a manual owner toggle, same pattern as every other manual status transition in this app — no real e-signature exists yet) and a prominent, impossible-to-miss warning in the Mark Scheduled modal when the lead being scheduled hasn't been marked signed. Touches 3 files (2 modified, plus one small Cloud Function addition) and does not touch real Mailchimp/QuickBooks APIs (no credentials configured yet — this is explicitly a placeholder, consistent with how `mailingListStatus` already works). The main risk is the new lead→students cross-collection write racing with a duplicate click or an existing same-named student; the plan makes this idempotent rather than erroring.

---

## Spec

### Feature Description

- **New Lead** gets a third action alongside "Send Waiver" and "Schedule Tour": **"Add to System Only."** Clicking it creates (or links to, if one already exists) a `students` collection record for the child, and marks the lead as handled-but-not-booking-yet. No email is sent. The lead stays visible in the New Lead bucket with a small "Added to system" note so staff scanning the list can tell it's been intentionally parked, not just forgotten.
- Leads get a new `waiverSigned` field, defaulting to `false`. There's no visible "Signed" badge (redundant — its absence already means not-signed); instead, any lead that is NOT signed shows a clear **"⚠ Waiver Not Signed"** marker. An owner toggles this to `true` via a small "Mark Waiver Signed" action once the physical/emailed paperwork actually comes back — same manual-action pattern as `markLeadLost`/`markLeadTourScheduled` already use.
- **Mark Scheduled** shows a prominent, colored warning banner (not a footnote) at the top of the modal whenever the lead being scheduled has `waiverSigned !== true`. Non-blocking — staff can still schedule (e.g. the family said they'd bring the signed copy to the first session), but they cannot miss the warning.
- The 24-hour reminder job (`sendLeadWaiverReminders`) skips any lead already marked `waiverSigned === true` — no point reminding someone about paperwork that's already done.

### Architecture Decisions

- **`students` writes from this new Cloud Function use the Admin SDK directly, not the existing client-side `addStudent`.** `src/services/studentsService.js:addStudent` is a client-side direct Firestore write (the `students` collection is `allow read: if true; allow write: if true;` per `firestore.rules`), which is fine for its existing callers (owner in AdminPanel), but the new "Add to System Only" action needs to also write to the locked-down `leads` collection (owner-gated Cloud-Functions-only) in the same action. Rather than splitting one user action into two separate network calls (a client-side `addStudent` plus a separate lead-marking callable — two points of partial failure), one new owner-gated Cloud Function does both writes.
- **The `students` write is idempotent, not error-on-duplicate.** `addStudent`'s existing transaction throws `'Student with this name already exists'` if an active student with that name is already there — correct for its own UI (an explicit "add a new student" form where a collision is a real mistake to flag). This new action can be clicked more than once, or a family's child might already coincidentally be a student — in both cases the right behavior is "link to what's there," not fail the whole action. The new Cloud Function's `students` write checks for an existing active doc first and treats it as success (no-op) if found, rather than throwing.
- **Name splitting for the `students` doc uses a last-space heuristic.** Leads only store a single `studentName` string (not separate first/last like `students` does). Split on the last space: everything before it is `firstName`, the last word is `lastName`; a name with no space becomes `firstName` with an empty `lastName`. This matches the existing `students` doc shape without requiring a lead-form change. **Changed based on challenger finding:** `addStudent`'s own `fullName` reconstruction (`` `${firstName.trim()} ${lastName.trim()}` ``) hard-codes a space between the two parts regardless of whether `lastName` is empty — reusing that literally for a single-word name like "Cher" would reconstruct `"Cher "` (trailing space) and slug to `"cher-"` (trailing dash), a malformed doc ID. Since this is a server-side reimplementation (not a literal call into the client function), the fix is at construction: build `fullName` as `lastName ? `${firstName} ${lastName}`.trim() : firstName.trim()` so a single-word name produces a clean name/slug with no dangling space or dash.
- **The cross-collection write is two chained existing patterns, not one hybrid transaction.** **Changed based on challenger finding:** the original plan described a single transaction that read `students/{slug}` and conditionally wrote both `students` and `leads` — this is a legal Firestore transaction (all reads precede all writes) but doesn't carry the same guarantee as this file's other lead-writing transactions (`sendWaiverEmail`, `sendLeadWaiverReminders`), which all include the lead itself in the transaction's read set as a real compare-and-swap. Chaining `addStudent`'s own idempotent check-and-set transaction (scoped only to `students/{slug}`, used exactly as-is) followed by a separate plain `leadRef.update(...)` afterward — mirroring `sendWaiverEmail`'s own "transaction first, side effect/second write after" structure, which this same plan already cites as precedent — reuses two patterns this plan already reuses elsewhere instead of inventing a third, novel hybrid shape.
- **No new Mailchimp/QuickBooks fields.** The lead already has `mailingListStatus: 'not_synced'` (set at creation, unconditionally) as a placeholder for future real integration work — explicitly deferred (no API credentials configured). "Add to System Only" doesn't invent a new QuickBooks-specific field for an integration that doesn't exist yet; it relies on the same existing placeholder. **Flagged assumption below** covers this.
- **`waiverSigned` is a separate boolean from `status`, not a new pipeline stage.** The pipeline (`new` → `waiver_sent` → `scheduled`/`tour_scheduled`/`lost`) already models the family's overall journey; signed-ness is an orthogonal fact about the *paperwork specifically* that can be true or false at any point in that journey (most commonly while in `waiver_sent`, but nothing prevents checking it elsewhere). Modeling it as a flag rather than a status value avoids duplicating the whole status enum with "…and signed" / "…and not signed" variants.

### Data Model Changes

New fields on `leads` documents:
```
waiverSigned: boolean          // default false, set at creation
waiverSignedAt: string (ISO) | null
addedToSystemAt: string (ISO) | null   // set once "Add to System Only" is used
linkedStudentId: string | null         // the students/{id} doc this lead is linked to, if any
```

No changes to the `students` collection schema — new docs created by this feature use the exact same shape `addStudent` already writes (`name`, `firstName`, `lastName`, `addedBy`, `isActive`, `createdAt`), just written server-side instead of client-side.

### API Changes

- `functions/index.js`'s `createLead`: add `waiverSigned: false, waiverSignedAt: null, addedToSystemAt: null, linkedStudentId: null` to the initial lead doc.
- New `exports.markWaiverSigned` (onCall) — owner-gated. Input: `{ leadId, adminPin, ownerUserId, deviceId }`. Plain update (no transaction needed, no email side effect): `waiverSigned: true, waiverSignedAt: now`.
- New `exports.addLeadToSystemOnly` (onCall) — owner-gated. Input: `{ leadId, adminPin, ownerUserId, deviceId }`. Reads the lead; splits `studentName` into first/last; runs a transaction that checks for an existing active `students` doc with the same name-derived doc ID — if found, uses its ID as `linkedStudentId`; if not, creates it with the standard shape (`addedBy: owner.id`). Then updates the lead: `addedToSystemAt: now, linkedStudentId: <id>`. No status change — stays in `new`.
- `sendLeadWaiverReminders`: add `&& !lead.waiverSigned` to the query/filter that selects candidate leads (alongside the existing `status === 'waiver_sent'` check), so an already-signed lead is never reminded.

### UI Changes

- `src/pages/ClientIntake.jsx`:
  - New Lead action row gets a third button, "Add to System Only," next to "Send Waiver" and "Schedule Tour." On success, shows a toast ("Added \<name\> to the system.") and the card gets a small subdued note ("Added to system \<date\>") when `addedToSystemAt` is set.
  - Every lead card shows a prominent red/amber "⚠ Waiver Not Signed" tag whenever `waiverSigned !== true` — no equivalent positive badge when signed (its absence is the signal).
  - Waiver Sent (and Tour Scheduled, since a family could get their waiver signed while a tour is scheduled) bucket cards get a "Mark Waiver Signed" button alongside their existing actions.
  - Mark Scheduled modal: a full-width, high-contrast warning banner at the top of the modal (not a small paragraph like the existing time-mismatch warning) reading something like "⚠ This family's waiver has NOT been marked signed yet." whenever `scheduleLead.waiverSigned !== true`. Non-blocking.
- `src/services/leadsService.js`: add `markWaiverSigned(leadId, currentUser)` and `addLeadToSystemOnly(leadId, currentUser)` wrapper functions, matching the existing callable-wrapper pattern exactly.

### Out of Scope

- Real Mailchimp/QuickBooks API calls — still just the existing `mailingListStatus` placeholder field, no new integration code.
- Real e-signature (a signing link the family actually signs) — `waiverSigned` stays a manual owner toggle, same as every other manual lead-status action today.
- Facility tours appearing on a real calendar — noted by the user as a separate need, deferred to a dedicated "Schedule/calendar system" chunk.
- Any change to how "Mark Scheduled" itself works beyond adding the warning banner — the actual scheduling logic, tutor picker, and match-warning are unchanged.

### Flagged Assumptions

- **Assumption:** "Add to System Only" always creates/links a `students` record immediately (not gated on the waiver being signed), reversing this app's original Client Intake decision that "a lead only becomes a real `students` record once the waiver/agreement is actually signed."
  - **Reasoning:** The user explicitly restated this requirement directly: the point of this action is so the family is "tracked" and "can be found" even before they're ready to book or sign anything.
  - **Risk if wrong:** The `students` list (used elsewhere for billing/time-tracking) will include children who never actually enroll. Low risk in practice — `students` already supports archiving (`isActive: false`) for exactly this kind of never-enrolled/no-longer-relevant case, and nothing in existing billing logic assumes every `students` row is a currently-paying enrolled student (billing is driven by actual time entries, not roster membership).
- **Assumption:** "Save to Mailchimp and QuickBooks" for this action means flagging the existing `mailingListStatus` placeholder as still `'not_synced'` (i.e., no behavior change from today), not building any new integration code.
  - **Reasoning:** The user separately confirmed (in the earlier planning conversation) that real Mailchimp/QuickBooks/e-signature integration work should be deferred to its own chunk once real API credentials are set up.
  - **Risk if wrong:** None functionally — this is exactly the previously-agreed scope boundary, just restated here for this specific action.

### Research Discoveries

- **Discovery:** `addStudent` (`src/services/studentsService.js`) is a client-side, non-Cloud-Function write, unlike everything in the `leads` collection.
  - **Impact:** The new cross-collection action can't just call the existing client function and a lead-callable separately without risking partial failure — it's implemented as one new Cloud Function doing both writes, using the same doc-ID-from-name-slug convention `addStudent` already uses so the two write paths produce identically-shaped/identically-keyed student records.
- **Discovery:** `sendLeadWaiverReminders` currently has no concept of "already signed" — it only checks `status === 'waiver_sent'`.
  - **Impact:** Without the added `!lead.waiverSigned` filter, a lead that gets marked signed while still sitting in `waiver_sent` status (not yet scheduled) would keep receiving pointless reminders until it's moved to `scheduled`. Filter added.

---

## Reuse Inventory

Must reuse — do not recreate:
- `getAuthorizedOwner` — `functions/index.js` — every new Cloud Function calls this first, same as every existing lead mutation.
- `getLeadRef` — `functions/index.js` — existing helper for `db.collection(LEADS_COLLECTION).doc(id)`.
- The plain-`.update()`-no-transaction pattern from `markLeadTourScheduled`/`markLeadLost` — reused for `markWaiverSigned` (no side effect to protect against a race).
- The doc-ID-from-name-slug convention from `addStudent` (`fullName.toLowerCase().replace(/\s+/g, '-')`) — reused server-side so student records created either way are keyed identically.
- `Modal` and the existing Mark Scheduled modal's markup — the new warning banner is added inside it, not a new modal.
- `leadsService.js`'s existing `httpsCallable` wrapper pattern — reused for the two new client wrappers.

Can extend:
- `functions/index.js`'s `createLead` — add the four new default fields to the initial lead doc.
- `functions/index.js`'s `sendLeadWaiverReminders` — add the `waiverSigned` filter.
- `src/pages/ClientIntake.jsx` — new button, new badge, new modal warning.

---

## Implementation Plan

### Step 1: `createLead` — new default fields
- **Files:** modify `functions/index.js`.
- **Modify details:** In the `lead` object `createLead` writes, add `waiverSigned: false, waiverSignedAt: null, addedToSystemAt: null, linkedStudentId: null`.
- **Reuse:** existing `lead` object construction — additive only.
- **Watch out:** none — this is a pure additive field-set change with no validation implications.

### Step 2: `markWaiverSigned` Cloud Function
- **Files:** modify `functions/index.js`.
- **Modify details:** Add `exports.markWaiverSigned`, modeled exactly on `markLeadLost`'s shape (owner-gated, validate `leadId`, confirm the lead exists, plain `.update({ waiverSigned: true, waiverSignedAt: new Date().toISOString() })`).
- **Reuse:** `getAuthorizedOwner`, `getLeadRef`, the `markLeadLost` pattern verbatim.
- **Watch out:** no status precondition needed — signing can be marked from any stage (a family might sign while a tour is scheduled, for instance), so don't add a `status === 'waiver_sent'` guard that would block that.

### Step 3: `addLeadToSystemOnly` Cloud Function
- **Files:** modify `functions/index.js`.
- **Modify details:** Add `exports.addLeadToSystemOnly` — owner-gated, validates `leadId`, reads the lead (404 if missing). Splits `lead.studentName` on the last space into `firstName`/`lastName` (a name with no space: `firstName = lead.studentName.trim()`, `lastName = ''`). Builds `fullName` as `lastName ? `${firstName} ${lastName}`.trim() : firstName` (never a trailing space for a single-word name) and the slug the same way `addStudent` does (`fullName.toLowerCase().replace(/\s+/g, '-')`). **Changed based on challenger finding — two chained steps, not one hybrid transaction:**
  1. Run a `db.runTransaction` scoped ONLY to `students/{slug}` — reads it; if it exists and `isActive`, uses that ID as `linkedStudentId` and makes no write; otherwise writes a new `students/{slug}` doc with `{ name: fullName, firstName, lastName, addedBy: owner.id, isActive: true, createdAt: now }` and uses the new ID. This is `addStudent`'s own transaction shape (`studentsService.js:26-33`), reused as-is, scoped to one collection.
  2. After that transaction resolves, a separate plain `leadRef.update({ addedToSystemAt: now, linkedStudentId: <id> })` — no transaction needed here (matches `markLeadLost`'s plain-update pattern, already reused elsewhere in this same plan), mirroring `sendWaiverEmail`'s own "transaction first, then a second write after" structure.
- **Reuse:** the exact `students` doc shape and slug convention from `addStudent` (`src/services/studentsService.js:9-42`), reimplemented with the Admin SDK (client and Cloud Functions are separate Node packages in this repo); the plain-update pattern from `markLeadLost`.
- **Watch out:** the two writes (students transaction, then lead update) are not atomic with each other — if the process crashes between them, a `students` doc could exist with no `linkedStudentId` recorded on the lead. Low-severity and self-healing: a retry of the same action re-runs the idempotent `students` transaction (finds the existing doc, makes no new write) and then successfully completes the lead update.

### Step 4: Waiver-reminder filter
- **Files:** modify `functions/index.js`.
- **Modify details:** In `sendLeadWaiverReminders`'s query/filter over candidate leads (`status === 'waiver_sent'`), add a check that `lead.waiverSigned !== true` before considering it for a reminder or auto-lost transition.
- **Reuse:** existing query/loop structure — one added condition.
- **Watch out:** make sure this check happens at the same point as the existing status check (both are read from the same lead snapshot), not as a separate query — no new Firestore read needed.

### Step 5: `leadsService.js` client wrappers
- **Files:** modify `src/services/leadsService.js`.
- **Modify details:** Add `markWaiverSigned(leadId, currentUser)` and `addLeadToSystemOnly(leadId, currentUser)`, matching the existing `markLeadLost`/`markLeadTourScheduled` wrapper shape exactly (same `authArgs(currentUser)` helper, same `httpsCallable` pattern).
- **Reuse:** the existing `authArgs` helper and wrapper pattern — copy-paste-adapt, not a new pattern.
- **Watch out:** none.

### Step 6: Client Intake UI
- **Files:** modify `src/pages/ClientIntake.jsx`.
- **Modify details:**
  - Add `handleAddToSystemOnly(lead)` and `handleMarkWaiverSigned(lead)` handlers, mirroring `handleMarkLost`'s try/catch/refresh shape.
  - New Lead action row (`status === 'new'` block): add a third button "Add to System Only" calling the new handler.
  - Every lead card: add a conditional "⚠ Waiver Not Signed" tag (styled prominently — background color, bold, not a plain-text footnote) whenever `!lead.waiverSigned`.
  - Waiver Sent and Tour Scheduled buckets: add a "Mark Waiver Signed" button alongside existing actions.
  - Mark Scheduled modal: add a full-width warning banner at the top, conditional on `!scheduleLead?.waiverSigned`, styled distinctly (not reusing the smaller inline time-mismatch warning's style) so it can't be mistaken for a minor note.
- **Reuse:** existing handler/action-button patterns throughout this file; existing warning-banner precedent (the time-mismatch warning) as a starting point for structure, but with visually stronger styling per the "must be unmistakable" requirement.
- **Watch out:** the "Added to system" note and the "not signed" tag will both render on the same New Lead card for a lead that used "Add to System Only" — make sure they read coherently together (e.g. "Added to system Sep 11 · ⚠ Waiver Not Signed" is fine; don't let them visually collide).

### Final Step: Lint + Build
- Run `npm run lint` — must pass.
- Run `npm run build` — must pass.
- Fix any issues and rerun until both pass.

---

## Quality Criteria

- [ ] No new helper duplicates existing functionality — `getAuthorizedOwner`, `getLeadRef`, the `markLeadLost` no-transaction pattern, and `leadsService.js`'s `authArgs` are all reused, not recreated.
- [ ] `addLeadToSystemOnly`'s `students` write is idempotent — verify by reading the transaction: it must check for an existing active student by the derived slug ID and skip creating a duplicate, not throw or overwrite.
- [ ] `addLeadToSystemOnly`'s `students` transaction is scoped only to `students/{slug}` (no `leads` read/write inside it) — the lead update happens as a separate plain `.update()` call after the transaction resolves, not inside it. **Changed based on challenger finding** (the original single hybrid transaction gave a false impression of compare-and-swap protection on the lead doc that it didn't actually provide).
- [ ] `markWaiverSigned` has no `status` precondition — verify it can be called regardless of the lead's current status.
- [ ] `sendLeadWaiverReminders` skips any lead with `waiverSigned === true` — verify by reading the exact filter condition, not just that the field is referenced somewhere.
- [ ] No positive "Signed" badge exists anywhere in the UI — only a "Not Signed" indicator, per the explicit simplification.
- [ ] The Mark Scheduled modal's not-signed warning is visually distinct from (more prominent than) the existing time-mismatch warning — verify by comparing the actual style objects, not just that both exist.
- [ ] `createLead`'s new default fields (`waiverSigned: false`, etc.) are present on every newly created lead — no lead can be created missing them.
- [ ] `npm run lint` and `npm run build` both pass with no new warnings introduced by this feature's files.
