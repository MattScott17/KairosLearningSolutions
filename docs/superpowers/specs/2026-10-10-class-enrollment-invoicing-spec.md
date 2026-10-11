# Class Management, Enrollment & QuickBooks Invoicing Spec

## Executive Summary

Kairos can today track tutors, leads, waivers, rooms and a card on file in QuickBooks, but it has no concept of a *class*, no way to enroll a student in one, and no invoicing at all — the payment-on-file spec explicitly deferred it. This builds four independent layers: (1) classes an admin can create and manage; (2) enrollment of students into classes with capacity and a waitlist; (3) automatic QuickBooks Online invoices — a required registration fee ($75 or $150 tier, once per student per school year) plus tuition billed on a per-class schedule; and (4) a public `/register` page that auto-enrolls returning students of existing customers and starts the registration-fee invoice (anything unrecognised goes to a staff inbox instead of being written automatically). Each layer works without the ones above it (classes with no billing, enrollment with QuickBooks disconnected, a public form that only needs classes). It adds 5 new Firestore collections, ~25 Cloud Functions, 3 scheduled jobs, 2 admin tabs and 1 public page, touching ~30 files, mostly new. The main risk is that QuickBooks is wired to the **production** company only (the API base URLs are hardcoded, `functions/index.js:86`/`:3082`; the plan adds an opt-in sandbox switch that defaults to production), so a bug in invoicing creates real customer invoices; the plan mitigates this with billing switched **off by default**, a dry-run preview, idempotent claim-then-act writes, and QuickBooks' own `requestid` idempotency.

---

## Spec

### Feature Description

**Layer 1 — Classes (admin, no dependencies).**
Owner creates, edits, opens, closes and archives classes. A class has: name, description, subject (from the existing `tutorSubjects` list), grade range (from `GRADE_LEVELS`), instructor (an existing tutor account, optional), room (one of the existing bookable room ids, optional), a weekly meeting schedule (weekdays + start/end time), start and end dates, capacity, status (`draft` | `open` | `closed` | `archived`), an optional term (e.g. "Fall 2026" — free-text label with optional dates, so classes can be grouped/filtered but need not belong to one), a **pricing model** (`flat` | `per_session` | `monthly`) with an amount, an **invoice timing** (see below), and an optional registration-fee tier override. Staff can also mark individual dates as cancelled (`cancelledDates`) — cancelled sessions are never billed.

**Layer 2 — Enrollment (admin; depends only on Layer 1).**
Owner adds a student to a class from the class roster, choosing the family contact email (pre-filled from the student's lead / customer rate when exactly one is known). Enrollment respects capacity: when the class is full the student goes to `waitlisted` instead of being enrolled; staff promote waitlisted students manually (no auto-promote, so nothing is ever invoiced unexpectedly). Statuses: `waitlisted` → `pending_payment` → `active` → `dropped`. A dropped student can be re-enrolled by staff (the same enrollment document is **reinstated** with a fresh start date; already-billed periods stay billed). Staff can activate a `pending_payment` enrollment with an explicit override reason (fee waived/handled outside the system). When billing is not enabled, an enrollment is simply `active`. If the student's registration fee for that school year is already `paid` or `waived`, a new enrollment goes straight to `active`.

> **Changed based on challenger findings 7, 8, 12:** removed the never-set `completed` status; added reinstatement (the deterministic id previously made `dropped` terminal); a paid fee now activates new enrollments immediately instead of waiting for a payment event that already fired.

**Layer 3 — Invoicing (depends on Layers 1–2 and a QuickBooks connection).**
All money moves only through QuickBooks. This app creates and sends QuickBooks **Invoices** on the family's existing QuickBooks customer (`families/{email}.quickbooksCustomerId`); QuickBooks emails the invoice with its own "Pay now" link (card/ACH via QuickBooks Payments). The app never handles card data, never charges, never refunds.
- *Registration fee*: when a student is enrolled and has no registration-fee record for the current school year, a one-line invoice is created and sent immediately. The fee tier ($75 / $150, amounts editable in Settings) comes from the class's tier override, else the studio default tier. Once per student per school year — a second class in the same year does not re-charge. The school year is derived from the **class's start date** (the year the class actually runs in), never from "today", so a July sign-up for a September class is charged under the right year.
- *Tuition*: a scheduled daily job bills the due periods of every billing-enabled **`active` enrollment and every `dropped` enrollment that still has earned, unbilled periods**, one invoice per family per run, with one line per student/class/period. A tuition period is never billed until the registration fee is paid (or waived), and never for `waitlisted` or `pending_payment` enrollments.
- *Timing is set per class* as **frequency** (`per_session` | `weekly` | `biweekly` | `monthly`) × **timing** (`advance` | `arrears`), presented in the UI as friendly labels:

| What staff picks | frequency | timing |
|---|---|---|
| Start of month | monthly | advance |
| End of month | monthly | arrears |
| Before each class | per_session | advance (billed `invoiceLeadDays` before, default 3) |
| Right after each class | per_session | arrears (morning after) |
| Weekly (start / end of week) | weekly | advance / arrears |
| Every two weeks (start / end) | biweekly | advance / arrears |

- *Pricing model constrains timing*: `monthly` price → frequency is always monthly; `flat` price → billed once (advance = at activation, arrears = the day after the class ends); `per_session` price → any frequency, quantity = scheduled (non-cancelled) sessions in the period.
- *Billing is from scheduled sessions, not attendance.*
- *Mid-period join*: only sessions on/after the enrollment start date are billed; a `monthly` price is prorated by remaining scheduled sessions ÷ total scheduled sessions in that month; a `flat` price is never prorated.
- *Drop*: stops billing of sessions after the drop date; sessions attended up to the drop date are still invoiced when their period falls due (a dropped enrollment keeps being considered by the billing run until it has no unbilled periods left); already-invoiced lines are never auto-credited (staff issue a credit memo/void in QuickBooks).
- *Payment tracking*: a 15-minute job asks QuickBooks for the balance of every open invoice and flips invoices to `paid` / `void` (an invoice that no longer exists in QuickBooks is also marked `void` with `lastError: 'missing_in_quickbooks'`); a paid registration fee activates the student's `pending_payment` enrollments.

**Layer 4 — Public registration (depends on Layer 1; uses 2–3 when present).**
A public `/register` page (same public-route pattern as `/sign-waiver`) lists open classes and collects parent email, parent name, phone, student name and one or more classes. The visitor always sees the same confirmation message regardless of the outcome (no account enumeration), and the request path performs **no external I/O** (no QuickBooks, Resend or Mailchimp calls) so response time cannot reveal the outcome either:
- **Recognised** — the email matches an existing family (`families/{email}` exists) *and* the student name matches a student already known to that family (a lead with that contact email, or a customer-rate record with that parent email) *and* the enrollment is not a previously dropped one → the student is enrolled in each chosen class (waitlisted if full) and the registration-fee invoice is created and sent by QuickBooks to the email on file by the 15-minute billing queue job.
- **Anything else** (unknown email, a new child, a typo'd name, a previously dropped student) → a `registrationRequests` document is stored for the staff inbox; **no student, lead, Mailchimp subscription, enrollment or invoice is written automatically**. Staff resolve each request with one click: *Approve & enroll* (creates/finds the student, enrolls, bills), *Convert to lead* (existing Client Intake path, with Mailchimp sync), or *Dismiss*.
- Staff are emailed about every public submission by the queue job (also out of band).

> **Changed based on challenger findings 2, 3, 7:** the original design created students (public-readable `students` docs with DOB), Mailchimp subscriptions and QuickBooks calls directly from unauthenticated input, and let response time leak whether an email matched. Unrecognised input is now only staged for human approval, and all external calls moved to the queue job.

### Architecture Decisions

- **Build on the live Vite + React + Firebase app**, not the abandoned `rebuild/nextjs-app` branch (191 files diverged, last commit 2026-04-23, no PR, missing every feature since). Backend logic lives in Cloud Functions so it is not tied to the front-end framework.
- **"Boring code" structure — five small modules, thin handlers.** Money logic is deliberately dull and testable in isolation:
  - `functions/classBilling.js` — **pure** billing math (periods, sessions, proration, line building, validation). No Firebase, no `Date.now()`; every date/"today" is a parameter.
  - `functions/classStates.js` — **pure** state machines (`transitionEnrollmentStatus`, `transitionInvoiceStatus`) plus `explainEnrollmentBilling` (the "why is this blocked" reason).
  - `functions/classStore.js` — all transactional Firestore access for classes/enrollments/fees/invoices/audit; `db` and `FieldValue` are injected so it runs against the Firestore emulator in integration tests.
  - `functions/quickbooksClient.js` — the only code that talks to Intuit for invoices/items; `getAccessToken`, `fetchImpl` and base URLs injected so it is unit-tested with a fake `fetch`.
  - `functions/index.js` — thin callables/jobs that authenticate, call the modules above, and return. Additions are one contiguous commented block (the file is touched by 3 of the last 5 commits). Precedent for sibling modules: `functions/waiverPdfTemplates.js`.
- **No function mutates a status directly.** Every enrollment/invoice status change is `transition…(current, event)` → `classStore` applies the result (and the seat-counter and audit effects) in one transaction. Forbidden transitions throw and are unit-tested.
- **Deny-all rules, owner callables.** All new collections are `allow read, write: if false` in `firestore.rules` and accessed only via owner-gated or public rate-limited callables — the same posture as `families`, `leads`, `calendarEvents` (`firestore.rules:166`).
- **Standalone layers via a billing snapshot flag.** Each enrollment stores `billingEnabled` (snapshot of settings `classBillingEnabled` at creation). Enabling billing later never retroactively invoices old enrollments; staff can flip a single enrollment on from the roster. Layer 2 never calls Layer 3 except through one best-effort `reconcileEnrollmentBilling()` after its own commit, which can never throw into the caller.
- **`classBillingEnabled` defaults to `false`** and cannot be turned on unless QuickBooks is connected (checked inside `updateSettings`); enabling/disabling writes an audit event.
- **QuickBooks environment.** Today both Intuit base URLs are hardcoded to production (`functions/index.js:86`, `:3082`). A new `QUICKBOOKS_ENVIRONMENT` string param (`defineString`, default `production`) selects sandbox base URLs when set to `sandbox`, so a separate dev Firebase project can exercise the real invoice path without touching live books. Deployed behaviour is unchanged by default.
- **Money is integer cents everywhere, owned by one module (`functions/money.js`).** Cents become a dollar number in exactly one place — `money.centsToDollarsNumber`, called from `buildQuickbooksInvoicePayload` — and display strings come from `money.formatUsd` on the server. Clients never send amounts for invoices and do no money arithmetic; the server derives every line from class and enrollment documents.
- **Idempotency by construction (claim-then-act), mirroring `ensureQuickbooksCustomerForFamily`** (`functions/index.js:3000`):
  - Registration fee: deterministic doc id `registrationFees/{studentId}__{schoolYear}` created in the same transaction as the invoice doc.
  - Tuition: `enrollments/{id}/billedPeriods/{periodKey}` where `periodKey = {frequency}:{periodStart}:{periodEnd}` (plus `:flat` for flat) — written in the same transaction that creates the `invoices/{id}` doc, so a double-fired scheduler or retry sees the period already billed.
  - QuickBooks create uses `requestid = {invoiceDocId}-{syncGeneration}` (≤ 50 chars); `syncGeneration` increments only when staff retry a `failed` invoice (nothing was created in QuickBooks), so a corrected body is never rejected as a replay.
  - A QuickBooks invoice is never created unless the local invoice doc has first been claimed (`syncing`).
- **Explicit state machines.**

  Enrollment (`transitionEnrollmentStatus`; seats are held by `active` and `pending_payment`):

  | from | event | guard | to |
  |---|---|---|---|
  | — | `ENROLL` | no seat free | `waitlisted` |
  | — | `ENROLL` | seat, billing off **or** fee `paid`/`waived` | `active` |
  | — | `ENROLL` | seat, fee absent/`invoiced` | `pending_payment` |
  | `waitlisted` | `PROMOTE` (staff) | seat free; same fee rule as `ENROLL` | `active` / `pending_payment` |
  | `pending_payment` | `FEE_PAID` / `FEE_WAIVED` / `OVERRIDE_ACTIVATE` (reason required) | — | `active` |
  | `waitlisted`/`pending_payment`/`active` | `DROP` | — | `dropped` |
  | `dropped` | `REINSTATE` (staff only) | same seat/fee rule as `ENROLL` | `waitlisted` / `pending_payment` / `active` |

  Every other (from, event) pair is forbidden. A transition also returns its `seatDelta`/`waitlistDelta`.

  Invoice (`transitionInvoiceStatus`): `pending` →(CLAIM)→ `syncing`; `syncing` →(QB_CREATED)→ `created`; `syncing` →(TRANSIENT_ERROR | CLAIM_EXPIRED)→ `pending`; `syncing` →(VALIDATION_ERROR)→ `failed`; `created` →(QB_SENT | EMAIL_ALREADY_SENT)→ `sent`; `created` →(SEND_FAILED, attempts < 5)→ `created`, at 5 → `failed`; `sent` →(BALANCE_ZERO)→ `paid`; `created`|`sent` →(VOIDED | MISSING_IN_QUICKBOOKS)→ `void`; `failed` →(STAFF_RETRY)→ `pending` (`syncGeneration + 1`); `paid`/`void` are terminal.
- **Capacity is enforced by a counter on the class document, not by counting a query.** `classes/{id}.seatsTaken` and `.waitlistCount` are read and written in the **same transaction** as the enrollment change, so two concurrent enrollments for the last seat contend on one document and exactly one wins. Each class in a multi-class public submission is its own transaction (partial waitlisting is possible; over-filling is not). `recountClassSeats` lets staff repair drift. Waitlisted students are never invoiced; promotion is manual.
- **Dry run is the real computation path.** `runClassBillingInternal({dryRun:true})` executes the identical selection → pricing → grouping → payload-building code and stops only at the persistence/QuickBooks boundary. It returns, per invoice: the exact lines, the QuickBooks payload from `buildQuickbooksInvoicePayload`, the `requestId` it would use, whether the customer exists or would be created, and per-enrollment `blockedReason`s (fee unpaid, billing disabled, tier missing, QuickBooks disconnected, …).
- **Audit trail.** An append-only `classAuditEvents` collection records every money-affecting or status mutation (who/what actor, enrollment, class, invoice, QuickBooks request id and invoice id, retry count, reason, detail), written inside the same transaction as the mutation wherever one exists. Staff can open an enrollment's or invoice's history.
- **Date and timezone rules (locked).** The school timezone is `settings.timezone` (`getAppTimezone`). Class dates, `cancelledDates`, `startDate`, `droppedOn`, period boundaries and `billOn` are **local calendar dates** `yyyy-MM-dd` — never UTC instants. "Today" is computed once per run in the school timezone and passed in. Periods are built with luxon calendar math (`startOf('month')`, ISO weeks), never 24-hour arithmetic, so DST cannot shift them. "The morning after a class" means local date + 1, picked up by the next daily run (11:30 UTC ≈ 04:30–07:30 local).
- **Public abuse controls.** The existing `assertPinAttemptsAllowed`/`recordPinAttemptResult` pair only throttles *failed* attempts (a success refunds its reservation, `functions/index.js:462-485`). `submitRegistration` therefore uses a **new generic total-calls sliding-window limiter** modelled on `assertCreateAccountRateLimitAllowed`/`recordCreateAccountAttempt` (`:487-531`; left untouched) — scope `submit_registration`, 5 calls / 10 min per IP plus 3 / hour per normalized email — and a hidden **honeypot** field. It stores the raw input, the normalized fields and a salted IP hash for abuse investigation, and returns one uniform response.
- **Out-of-band billing for public registrations.** The public callable only reads/writes Firestore. A 15-minute scheduled **billing queue** job creates/sends registration-fee invoices, retries unsent/failed invoices, polls payment status and sends staff notification emails. Admin-initiated enrollments additionally attempt reconciliation inline (the owner is waiting; no oracle concern).
- **Customer identity comes from our records, not the request.** `ensureQuickbooksCustomerForFamily` is always called with `families/{email}.contactName`/`contactPhone`; for admin enrollment a typed contact name is written to the family doc by the owner-gated path first.
- **QuickBooks boundary.** `quickbooksClient.js` exposes `ensureItem`, `createInvoice`, `sendInvoice`, `getInvoiceLink`, `getInvoiceStatuses` (balance + `EmailStatus`). It receives the already-built payload from `buildQuickbooksInvoicePayload` (no money conversion of its own), always sends `requestid`, applies a 20-second `AbortController` timeout, normalizes every failure to `{kind: 'transient'|'validation'|'auth'|'not_found', message}`, and never retries internally — retry policy belongs to the queue job.
- **QuickBooks sends the invoice email**, so the "link to pay" is QuickBooks' own; we store `payUrl` (from `?include=invoiceLink`) only so staff can copy it. No parallel payment page is built.
- **Polling, not webhooks**, for payment status: the 15-minute queue job plus a manual "Refresh" button. Webhooks would need an Intuit verifier token and a public endpoint for little benefit at this scale.
- **Class schedule is class-owned (`weekdays` + `startTime`/`endTime`), not projected into `calendarEventSeries`.** `calendarEventSeries` supports only integer `startHour` and hardcodes `type: 'freeform'`; calendar sync and room holds are a separate follow-up. The schedule shape is RRULE-compatible so that needs no migration.
- **School year** = 12 months starting at settings `schoolYearStartMonth` (default August), key like `2026-27`, derived from the **class's start date**.
- **Existing-customer match = `families/{normalizedEmail}` exists** (`normalizeFamilyEmail`, `functions/index.js:2938`). Students carry no parent email, so every enrollment stores its own `familyEmail`.

### Data Model Changes

New Firestore collections (all deny-all in rules; Admin SDK only):

`classes/{classId}` (auto id)
```
name, description, subject, gradeMin, gradeMax,
instructorId|null, instructorName|null, roomId|null,
schedule: { weekdays: [1..7 ISO], startTime: 'HH:mm', endTime: 'HH:mm' },
startDate, endDate            // 'yyyy-MM-dd', studio timezone
cancelledDates: ['yyyy-MM-dd']
capacity: int >= 1 | null     // null = unlimited
status: 'draft'|'open'|'closed'|'archived'
term: string|null             // free-text label, e.g. 'Fall 2026'
pricing: { model: 'flat'|'per_session'|'monthly', amountCents: int >= 0 }
billing: { frequency: 'per_session'|'weekly'|'biweekly'|'monthly', timing: 'advance'|'arrears' }
registrationFeeTier: string|null   // key into settings.registrationFeeTiers; null = studio default
seatsTaken: int, waitlistCount: int   // maintained only inside enrollment transactions
createdAt, createdBy, updatedAt
```

`enrollments/{classId}__{studentId}` (deterministic ⇒ duplicate enroll is idempotent)
```
classId, className, studentId, studentName, familyEmail, contactName
status: 'waitlisted'|'pending_payment'|'active'|'dropped'
startDate, droppedOn|null, billingSettledAt|null  // set when a dropped enrollment has no unbilled periods left
billingEnabled: bool
source: 'admin'|'public'
registrationFeeKey|null            // registrationFees doc id
activatedReason|null               // override note when activated manually
createdAt, createdBy, statusChangedAt
```
subcollection `enrollments/{id}/billedPeriods/{periodKey}`: `{ invoiceId, lineId, billedAt }` — an idempotency marker only; the amount lives in the invoice line, never here

`registrationFees/{studentId}__{schoolYear}`
```
studentId, familyEmail, schoolYear, tierId,   // NO amount here: it is frozen once, in the invoice line
status: 'invoiced'|'paid'|'waived'|'void'
invoiceId, waivedReason|null, createdAt, paidAt|null
```

`invoices/{invoiceId}` (auto id)
```
kind: 'registration'|'tuition', familyEmail, quickbooksCustomerId|null,
lines: [{ lineId, enrollmentId, classId, description, qty, unitCents, amountCents, periodKey }],
                              // the ONLY place a billed amount is frozen (at invoice creation)
// no stored total: derived by money.sumCents(lines) at read, and compared with
// QuickBooks TotalAmt on every payment sync (mismatch → audit event + flag)
status: 'pending'|'syncing'|'created'|'sent'|'paid'|'void'|'failed',
claimedAt|null, attempts, sendAttempts, syncGeneration, lastError|null,
quickbooksInvoiceId|null, payUrl|null,
createdAt, sentAt|null, paidAt|null, runKey   // runKey = local date of the run
```

`classAuditEvents/{id}` (auto id, append-only)
```
at, actor: 'owner:<userId>'|'job:<name>'|'public',
type: 'enrolled'|'status_changed'|'fee_invoiced'|'fee_paid'|'fee_waived'|'billing_toggled'|
      'billing_enabled'|'billing_disabled'|'invoice_created'|'invoice_sent'|'invoice_failed'|
      'invoice_paid'|'invoice_void'|'invoice_retried'|'request_resolved',
classId|null, enrollmentId|null, studentId|null, invoiceId|null,
quickbooksRequestId|null, quickbooksInvoiceId|null, reason|null, detail: {}
```

`registrationRequests/{id}` (auto id; staff inbox for unrecognised public submissions)
```
email, normalizedEmail, contactName, contactPhone, studentName, normalizedStudentName, classIds: [..] (<= 5),
raw: {…original submitted fields…}, ipHash, honeypotTripped: bool,
reason: 'unknown_email'|'unknown_student'|'previously_dropped'|'duplicate_pending',
status: 'new'|'approved'|'converted'|'dismissed',
staffNotifiedAt|null, createdAt, resolvedAt|null, resolvedBy|null, resultRef|null
```

Existing documents extended (additive, no migration):
- `settings/appSettings`: `registrationFeeTiers` (`[{id,label,amountCents}]`, default `[{standard,75},{extended,150}]` — labels editable), `defaultRegistrationFeeTier`, `schoolYearStartMonth` (1–12, default 8), `classBillingEnabled` (bool, default false), `invoiceLeadDays` (0–14, default 3). Public-read doc; contains no secrets (fee amounts are public marketing info).
- `secureSettings/appSettings`: `quickbooksItemIds: { tuition, registration }` (cached QuickBooks Item ids; Cloud-Functions-only).
- `students` docs are **not** modified (rules allowlist `hasOnly`, `firestore.rules:119-135`).
- `leads` docs converted from a registration request set `source: 'website_registration'` and `requestedClasses` (new optional fields; `updateLead` is untouched). The public path never creates leads or students itself.

New composite indexes (`firestore.indexes.json`): `enrollments(classId, status)`, `enrollments(studentId, status)`, `enrollments(billingEnabled, status)`, `invoices(status, createdAt desc)`, `invoices(familyEmail, createdAt desc)`, `registrationRequests(status, createdAt desc)`, `classAuditEvents(enrollmentId, at desc)`, `classAuditEvents(invoiceId, at desc)`.

### API Changes

New Cloud Functions (v2 `onCall` unless noted). Owner-gated = `getAuthorizedOwner` with `adminPin, ownerUserId, deviceId` (`ownerAuthArgs`).

| Function | Auth | Purpose |
|---|---|---|
| `createClass`, `updateClass` (includes status changes), `listClasses`, `cancelClassSession`, `getClassBillingConfig` (fee tiers etc. as money views) | owner | Layer 1 |
| `listEnrollments`, `getEnrollmentFamilySuggestions`, `enrollStudent`, `dropEnrollment`, `reinstateEnrollment`, `promoteWaitlistedEnrollment`, `activateEnrollmentOverride`, `setEnrollmentBilling`, `recountClassSeats` | owner | Layer 2 |
| `runClassBillingNow({dryRun})`, `listClassInvoices`, `retryClassInvoice`, `resendClassInvoice`, `refreshClassInvoiceStatuses`, `waiveRegistrationFee` (reason required), `listClassAuditEvents` | owner | Layer 3 |
| `runClassBillingDaily` (`onSchedule`, timeout 540s), `processClassBillingQueue` (`onSchedule`, every 15 min, timeout 300s) | system | Layer 3 |
| `listOpenClasses`, `submitRegistration` | public, total-calls limiter | Layer 4 |
| `listRegistrationRequests`, `resolveRegistrationRequest` | owner | Layer 4 |

Modified: `updateSettings` allowlist (`SETTINGS_EDITABLE_VALIDATORS`, `functions/index.js:2562`) gains the five new keys; enabling `classBillingEnabled` additionally requires a QuickBooks connection. `createLead` is refactored so its body is a shared internal `createLeadRecord(...)` with **identical observable behaviour** (only the owner-gated `resolveRegistrationRequest → convert` path reuses it; no public path calls it).

Money in API: callables accept money as plain **strings** (`"75.00"`) and return every amount as a **money view** `{ cents, display: "$75.00", input: "75.00" }` produced by the single server-side `money.js`. Client code does no money arithmetic, rounding or parsing.

Public response contract: `submitRegistration` returns `{ ok: true }` for every valid-shaped submission (recognised, unrecognised, waitlisted, duplicate) and `HttpsError('invalid-argument')` only for malformed input / `resource-exhausted` for rate limiting. It never reveals whether the email matched, and performs no external I/O. It sets `timeoutSeconds` explicitly only where a handler makes QuickBooks calls (`runClassBillingNow` 300, scheduled jobs 540/300); public callables use the default.

### UI Changes

- **Admin → new tab "Classes"** (`src/components/classes/AdminClassesTab.jsx`): class list with status/term filters and `Badge`s; create/edit `ClassFormModal`; `ClassRosterModal` (enrolled / pending / waitlist, add student, drop, promote, override, per-enrollment billing toggle, cancel-a-session control). Registered in `adminSections.js` and rendered in `AdminPanel.jsx` beside `rooms` (`AdminPanel.jsx:258`).
- **Admin → Classes tab, "Registrations" sub-view**: the inbox of `registrationRequests` with *Approve & enroll*, *Convert to lead*, *Dismiss*, a count badge on the tab, and the reason each request was not auto-processed.
- **Admin → new tab "Invoices"** (labelled "Class Invoices" in the page title so it is not confused with the existing weekly hours×rate "Billing" tab): invoice list with status filter, retry/resend/refresh, "Preview billing run" (dry run) and "Run billing now", "Open in QuickBooks"/copy pay link.
- **Settings tab**: new "Classes & Billing" section — registration fee tiers, default tier, school-year start month, lead days, and the `classBillingEnabled` switch with an explicit warning that invoices will be created in the live QuickBooks company.
- **Public `/register`** (`src/pages/RegisterForClass.jsx`, lazy-loaded, `PublicShell`): class cards, one form, loading/empty/error/success states, mobile-first, same visual language as `SignWaiver.jsx`.
- All new UI reuses `Modal`, `ConfirmDialog`/`useConfirm`, `Badge`, `Button`, `Notice`, `EmptyState`, `adminStyles`. Mobile layouts verified at phone width (admin tabs already pass `isMobile`).

### Single Source of Truth Map (money)

Audit of everything money-related that already exists in the repo, and how the new work relates to it. **Rule: every fact has exactly one authoritative home; everything else is a reference, a derived value computed on read, or an explicitly labelled cache.**

| Fact | The one source of truth | Everything else |
|---|---|---|
| Class price (flat / per session / monthly) | `classes/{id}.pricing` | Enrollments never copy it; summaries are built server-side |
| Registration-fee tier amounts | `settings.registrationFeeTiers` | Class stores only a tier **id**; fee doc stores only `tierId` |
| What a family was actually billed for a period | `invoices/{id}.lines[]` (frozen at creation) | `billedPeriods` holds only `{invoiceId, lineId}`; no total is stored (derived by `sumCents`) |
| Whether a period/fee was already billed | `billedPeriods/{periodKey}` and `registrationFees/{studentId}__{schoolYear}` doc existence | Idempotency keys only |
| Invoice amount owed / paid | **QuickBooks** (`TotalAmt`, `Balance`) | `invoices.status` is a labelled cache refreshed every 15 min; mismatch with `sumCents(lines)` raises an audit event |
| Payer identity | `families/{email}.quickbooksCustomerId` (existing) | Enrollment stores only a `familyEmail` reference; names come from the family doc |
| Money rounding, parsing, formatting, cents↔dollars | `functions/money.js` | Client does no money math; QuickBooks conversion happens only in `quickbooksClient.js` |
| Who/what changed a money-affecting state | `classAuditEvents` | — |

What already exists, and the decision for each (nothing below is re-implemented):

| Existing | Where | Decision |
|---|---|---|
| Customer billing report (hours × `customerRates`), weekly PDF/CSV/email | `src/services/billingService.js`, `customerEmailService.js`, `CustomerBilling.jsx` | **Untouched and independent.** Class invoices never read `timeEntries`/`customerRates`. A notice on the Billing tab points to Class Invoices. |
| `customerRates/{studentId}` (dollar float rate, `parentEmail`) | `functions/index.js:2700-2722` | Not reused: it is an hourly tutoring rate, not a class price. `parentEmail` is **not** treated as the class-billing contact (it is optional free text). |
| `parseBoundedRate` + `MAX_SANE_HOURLY_RATE` | `functions/index.js:150`, `:2650` | **Pattern reused, function not:** it is hourly-specific (message and ceiling). `money.parseDollarsToCents` follows the same throw-don't-clamp rule with a class-price ceiling. |
| `roundToTwoDecimals` (hours) | `functions/index.js:170`, `src/services/timeEntriesService.js:114` | Not for money; hours-only. |
| Cents-rounding in the billing report (`Math.round(x*100)/100`, summed as integer cents) | `src/services/billingService.js:122-147` | Same rounding rule adopted in `money.js` (round each line, sum integer cents) so the two streams round identically; no code shared (separate package, different stream). |
| Currency display | ≥ 10 inline `$${x.toFixed(2)}` call sites in `CustomerBilling.jsx`, `PayPeriodOverview.jsx`, `customerEmailService.js` | There is **no shared formatter to reuse**; new money display comes from the server (`formatUsd`) only. Existing sites are not refactored in this PR (out of scope, noted as follow-up). |
| QuickBooks customer + payment method on file | `ensureQuickbooksCustomerForFamily`, `families/{email}` | **Reused as-is**; invoices attach to the same customer. Card-on-file is not used to auto-charge. |
| QuickBooks token handling | `getValidQuickbooksAccessToken` | **Reused as-is** (injected into the new client). |
| Branded email builder, Resend send, `escapeHtml` | `functions/index.js:1197`, `:1309`, `:3757` | **Reused** for staff/failure notifications; invoice emails are sent by QuickBooks. |
| Student ↔ family link | No single source today: `leads.linkedStudentId`+`contactEmail`, `customerRates.parentEmail`, none on `students` | **Not consolidated here.** Class enrollment records its own billing `familyEmail` (it must know whom to invoice). Unifying the three is deliberately a separate follow-up; the plan does not write into `leads` or `customerRates`. |

### Out of Scope

- Syncing classes to the shared calendar / reserving rooms (`reserveEventRoomSlot`) — class-level cancelled dates are the only calendar-like feature.
- Attendance tracking; billing is from scheduled sessions only.
- Charging cards, ACH, refunds, credit memos, discounts/sibling discounts, sales tax logic — everything money stays in QuickBooks.
- QuickBooks webhooks; payment reminders (QuickBooks sends its own).
- Parent portal / family login; auto-promoting the waitlist.
- Prorating `flat` prices; computing the $75/$150 tier from business rules (staff/class choose the tier).
- Tutor payroll for classes; migration of existing "tutoring" hours billing; any change to the existing weekly Billing tab.
- Moving to Next.js.

### Flagged Assumptions

- **Assumption:** The $75 vs $150 registration tier is chosen by staff per class (or per admin enrollment), not computed.
  **Reasoning:** The user said it "depends on a few different things" but did not list them; encoding guessed rules would be worse than a visible choice.
  **Risk if wrong:** Public registrations for a class use the class/default tier, so a family that should have paid $150 could be invoiced $75 until staff correct the class or the invoice.
- **Assumption:** "Existing customer" means a `families/{email}` doc exists.
  **Reasoning:** That is the only durable family identity (`normalizeFamilyEmail`); families are created when a lead is scheduled.
  **Risk if wrong:** A real returning parent who never reached scheduling is treated as a new lead (staff follow-up, no auto-enroll) — safe, but not "automatic".
- **Assumption:** School year starts in August (`schoolYearStartMonth` = 8, editable).
  **Reasoning:** Typical for a homeschool/tutoring center.
  **Risk if wrong:** Registration fee is charged at the wrong boundary until the setting is corrected.
- **Assumption:** QuickBooks has Payments enabled and invoice email delivery works for the connected company; line items are non-taxable.
  **Reasoning:** The payment-on-file spec confirms Payments is enabled. Sales-tax automation is unknown.
  **Risk if wrong:** Invoices could be rejected for a missing `TaxCodeRef`, or the "Pay now" button could be absent; surfaces as `failed` invoices with the QuickBooks error text. Verify with one real test invoice (void it afterwards).
- **Assumption:** An Income account can be auto-resolved for the two QuickBooks Items ("Class Tuition", "Registration Fee") by querying for the first Income account.
  **Risk if wrong:** Item creation fails and nothing is invoiced until the owner creates the Items/chooses an account; failure is visible, not silent.
- **Assumption:** A daily scheduled run (UTC cron, "today" resolved in the studio timezone) is sufficient; "right after the class" means the next morning.
  **Risk if wrong:** Invoices go out up to ~24h after a class instead of same day.
- **Assumption:** Public registration is protected by a total-calls limiter (per IP and per email), uniform responses, no external I/O in the request path, and human approval for anything not recognised (no CAPTCHA/App Check exists in this app today).
  **Reasoning:** The app has no Firebase Auth/App Check; automatic action is limited to a returning student of an existing customer, whose invoice link goes only to the email on file.
  **Risk if wrong:** Someone who knows a customer's email *and* the name of one of their children can trigger a pending enrollment and a registration-fee invoice email to that family (no tuition until paid; staff notified and can drop/void). A parent who mistypes a child's name lands in the staff inbox rather than being auto-enrolled.
- **Assumption:** Cancelled sessions are recorded on the class (`cancelledDates`), not read from the calendar.
  **Reasoning:** Classes are not on the calendar in this build.
  **Risk if wrong:** Staff who cancel a session only on the calendar must also cancel it on the class, or it is billed.
- **Assumption:** A `void`ed registration-fee invoice (voided inside QuickBooks) is not auto-re-created; staff decide (waive via override or re-enroll).
  **Risk if wrong:** An enrollment can sit in `pending_payment` until staff act — visible badge, nothing is billed.

### Research Discoveries

- **Discovery:** No existing model for classes, enrollments, invoices, terms or fees; the only "class/enrollment" hits are email copy and CSS.
  **Impact:** All four collections are new; no extension/migration risk.
- **Discovery:** Students carry no parent email (`students/{slug}` holds name, dob, waiver flag only); the only joins are `leads.linkedStudentId` + `leads.contactEmail`, and the optional free-form `customerRates/{studentId}.parentEmail`.
  **Impact:** Enrollments store their own `familyEmail`; admin enrollment pre-fills it from leads/customerRates but requires confirmation.
- **Discovery:** QuickBooks OAuth scope already includes `accounting` (`functions/index.js:82`), but there is no Invoice/Item code, no `requestid` use, and the base URL is production-only (`:86`).
  **Impact:** No re-consent is needed, but invoicing is greenfield, idempotency must be built, and the plan adds billing-off-by-default, a dry-run that exercises the real computation path, and an opt-in `QUICKBOOKS_ENVIRONMENT=sandbox` switch (default `production`, so deployed behaviour is unchanged). Re-verified for this repo: neither `QUICKBOOKS_API_BASE_URL` nor `QUICKBOOKS_PAYMENTS_API_BASE_URL` has any environment switch today.
- **Discovery:** `getValidQuickbooksAccessToken` (`:2871`) rotates the refresh token with a compare-and-swap; a new scheduled job will contend with payment-on-file features.
  **Impact:** All new QuickBooks calls go through that helper unchanged; the jobs process families sequentially.
- **Discovery:** `students` rules allowlist keys (`firestore.rules:119-135`) and `SETTINGS_EDITABLE_VALIDATORS` rejects unknown keys.
  **Impact:** Enrollment data lives in its own collection; settings keys are added to the validator allowlist.
- **Discovery:** `calendarEventSeries` supports integer `startHour` only and is typed `freeform`.
  **Impact:** Calendar/room sync is deferred; schedule shape is RRULE-compatible for later.
- **Discovery:** The existing weekly Billing tab bills tutoring `timeEntries` (hours × `customerRates`); a student who is both in a class and logs 1:1 tutoring is billed from two systems.
  **Impact:** Class invoices are a separate stream and never read `timeEntries`; the Invoices tab is labelled "Class Invoices" and the spec states the streams are independent so nothing is billed twice from the same source.
- **Discovery:** A worktree branch named `claude/kairos-registration-upload-6e390e` exists with no PR and a tip identical to base; the name suggests registration work.
  **Impact:** No file overlap today; confirm at Gate 1 that nobody is mid-flight on a registration feature.
- **Discovery:** The app has no Firebase Auth; owner access is PIN/device based, and there is no CAPTCHA/App Check.
  **Impact:** Public endpoints return uniform responses and are limited by a new total-calls limiter.
- **Discovery (challenger):** `assertPinAttemptsAllowed`/`recordPinAttemptResult` throttle only failed attempts — `recordPinAttemptResult(…, true)` refunds the reservation (`functions/index.js:462-485`); `createAccount` already needed a separate total-calls limiter for exactly this reason (`:487-531`).
  **Impact:** `submitRegistration` gets its own sliding-window limiter instead of reusing the PIN helpers.
- **Discovery (challenger):** `createLead` unconditionally calls `findOrCreateStudentForLead` (`:4563`, writes a publicly-readable `students` doc with DOB) and `syncLeadToMailchimp` (`:4631`, upserts with `status_if_new: 'subscribed'`).
  **Impact:** The public path must not call it; unrecognised registrations are staged for staff approval and only an owner-gated conversion reuses `createLeadRecord`.
- **Discovery (challenger):** `node --test test/` fails on Node 22 (treats the directory as a module).
  **Impact:** The test script is `node --test test/*.test.js`.

---

## Reuse Inventory (from Reuse Finder)

Existing code that MUST be used — do not recreate:
- `getValidQuickbooksAccessToken()` — `functions/index.js:2871` — returns `{accessToken, realmId}`; every QuickBooks call goes through it.
- `ensureQuickbooksCustomerForFamily(email, contactName, contactPhone)` — `functions/index.js:3000` — returns the customer id; claim-then-act model for all new idempotent helpers.
- `normalizeFamilyEmail` / `getFamilyRef` — `functions/index.js:2938-2939`; `FAMILIES_COLLECTION` (`:80`).
- `QUICKBOOKS_API_BASE_URL` (`:86`) and the `/v3/company/${realmId}/<entity>?minorversion=65` URL shape from `createQuickbooksCustomer` (`:2941`).
- `getAuthorizedOwner` (`:619`) + `getRateLimitKeyFromRequest` (`:580`) for owner callables; `ownerAuthArgs` (`src/services/authService.js:388`) on the client.
- `assertCreateAccountRateLimitAllowed` / `recordCreateAccountAttempt` (`functions/index.js:487-531`) as the *model* for the new generic total-calls limiter; `assertPinAttemptsAllowed` / `recordPinAttemptResult` remain the pattern for token-gated endpoints only (`getPaymentLinkContext`, `:3197`) — not sufficient alone for a tokenless write endpoint.
- `sendEmailViaResend` (`:1309`), `buildBrandedEmailHtml` (`:1197`), `escapeHtml` (`:3757`, a `const` declared late — call only at runtime), `isValidEmailFormat` (`:393`), `APP_BASE_URL` (`:66`).
- `findOrCreateStudentForLead` (`:4394`) for student identity (slug + DOB dedupe) — only from owner-gated paths (admin approve & enroll); `createLead` body (`:4519`) as the source for the extracted `createLeadRecord` (owner-gated conversion only).
- `getAppTimezone` / `resolveAppTimezone` (`:302-308`), `luxon`, `rrule` (already in `functions/package.json`).
- `BOOKABLE_ROOM_IDS` (`:167`) for class room validation; `GRADE_LEVELS` (`src/constants/gradeLevels.js:1` and `functions/index.js:2378`), `settings.tutorSubjects` allowlist check (as in `createLead`, `:4535`); grade-range index logic in `src/utils/tutorMatching.js:9-11`.
- `SETTINGS_EDITABLE_VALIDATORS` (`:2562`), `updateSettings` (`:2573`), `settingsService.js` `DEFAULT_SETTINGS`, `SettingsTab.jsx`.
- Public-route pattern in `src/App.jsx:69-100`; `PublicShell.jsx`; `SignWaiver.jsx` / `AddPaymentMethod.jsx` state machine; `waiverService.js` as the public service-wrapper template.
- UI primitives: `src/components/ui/{Badge,Button,EmptyState,Notice}.jsx`, `Modal.jsx`, `ConfirmDialog.jsx`, `useConfirm`, `usePrompt`, `admin/adminStyles.js`, `FilterChips`, `MoreMenu`, `useAdminLayout`.
- Admin wiring: `admin/adminSections.js`, `AdminPanel.jsx` tab branches, `AdminRoomsTab.jsx` as the structural template for a new admin tab, `leadsService.js` as the owner-service template.
- `onSchedule` + transaction-claim pattern from `sendLeadWaiverReminders` (`:5518`).
- e2e: `e2e/tests/helpers.js` (`enterPin`), `e2e/global-setup.js` (`OWNER_PIN`).

Existing code that CAN be extended:
- `SETTINGS_EDITABLE_VALIDATORS` / `updateSettings` — add five keys and the QuickBooks-connected guard.
- `createLead` — extract `createLeadRecord` (behaviour-preserving); add optional `source`/`requestedClasses` fields.
- `adminSections.js`, `AdminPanel.jsx`, `useAdminData.js` — new tabs and data hooks.
- `firestore.rules`, `firestore.indexes.json`, `functions/package.json` (add `test` script).

---

## Implementation Plan

> Layers are ordered so each step set ships and works alone: after Step 6 an admin has classes; after Step 8 rosters; after Step 11 invoicing; after Step 13 public registration.

### Step 1: Pure modules + unit tests
- **Files:** Create `functions/money.js`, `functions/classBilling.js`, `functions/classStates.js`, `functions/test/unit/money.test.js`, `functions/test/unit/classBilling.test.js`, `functions/test/unit/classStates.test.js`; modify `functions/package.json` (`"scripts": { "test": "node --test test/unit/*.test.js", "test:integration": "firebase emulators:exec --only firestore --project demo-kairos \"node --test test/integration/*.test.js\"" }`).
- **`money.js` (the single money module for all new code):** `parseDollarsToCents(input, {label, maxCents})` (accepts `"75"`, `"75.5"`, `"75.00"`; rejects `NaN`, negatives, more than 2 decimals, > max — throws, never clamps, same philosophy as `parseBoundedRate` at `functions/index.js:2650`), `centsToDollarsNumber(cents)` (QuickBooks boundary only), `formatUsd(cents)`, `sumCents(list)`, `multiplyCents(unitCents, qty)`, `prorateCents(cents, num, den)` (single rounding rule: `Math.round`, half away from zero), `moneyView(cents)` → `{cents, display, input}`. Every other new module imports from here; none re-implements rounding or formatting.
- **`classBilling.js`:** `getSchoolYearKey(classStartDate, startMonth)`; `getScheduledSessions({schedule, startDate, endDate, cancelledDates}, range)` (weekdays within range minus cancelled, hard cap 400); `getBillablePeriods(cls)` (flat → one period; per_session → one per session; weekly → ISO weeks; biweekly → 14-day windows anchored on the class's first week; monthly → calendar months) each `{periodKey, periodStart, periodEnd, billOn, sessionDates}` with `periodKey = {frequency}:{periodStart}:{periodEnd}`; `calculateProration(...)`; `getDueLines({cls, enrollment, todayStr, billedPeriodKeys, leadDays})` (handles `active` **and** `dropped`: a dropped enrollment bills only sessions ≤ `droppedOn`, and a `flat`/arrears period is not billed when dropped); `buildInvoiceLines(...)`; `buildQuickbooksInvoicePayload({invoice, itemIds, requestId})` (pure: dollars conversion, ≤ 50-char `requestId`, `BillEmail`, online-payment flags); `validateClassInput(input, {allowedSubjects, roomIds, gradeLevels})` → `{value}`|`{errors}`; `getRegistrationFeeKey`; `normalizeStudentName`; `recognizeStudentForFamily(typedName, knownNames)` (normalized exact match, no fuzzy matching).
- **`classStates.js`:** `transitionEnrollmentStatus(current, event, ctx)`, `transitionInvoiceStatus(current, event, ctx)` implementing exactly the tables in Architecture Decisions, throwing `InvalidTransition` for anything else, plus `explainEnrollmentBilling({cls, enrollment, fee, settings, quickbooksConnected})` → `{state, blockedReason|null}`.
- **Reuse:** `luxon`; `GRADE_LEVELS` index logic (`src/utils/tutorMatching.js:9-11`); the whole-cent rounding approach of `billingService.js` (round each line, sum integer cents).
- **Watch out:** neither module may import Firebase or call `DateTime.now()`/`new Date()` — "today" is always a parameter. Dates are `'yyyy-MM-dd'` strings in the school timezone. Zero amounts: free classes (`amountCents === 0`) produce no invoice lines — use `!= null`, never falsy checks.

### Step 2: Security rules and indexes
- **Files:** Modify `firestore.rules`, `firestore.indexes.json`.
- **Add:** `match /classes/{id}`, `/enrollments/{id}` (+ `/billedPeriods/{p}`), `/registrationFees/{id}`, `/invoices/{id}`, `/registrationRequests/{id}`, `/classAuditEvents/{id}` each `allow read, write: if false;` with a comment block in the style of `families` (`firestore.rules:160-168`). Add the four composite indexes listed under Data Model.
- **Watch out:** Deploy rules and indexes **before** functions that write the collections (same ordering as `studentWaivers`); document in the PR.

### Step 3: Settings keys (backend + admin UI)
- **Files:** Modify `functions/index.js` (`SETTINGS_EDITABLE_VALIDATORS` ~`:2562`, `updateSettings` ~`:2573`), `src/services/settingsService.js` (`DEFAULT_SETTINGS`), `src/components/admin/SettingsTab.jsx`.
- **Modify details:** Validators: `registrationFeeTiers` (array ≤ 6 of `{id: /^[a-z0-9_-]{1,30}$/, label ≤ 60, amount: dollar string}`; `updateSettings` converts each amount with `money.parseDollarsToCents` (0–10,000.00) and stores `amountCents`; ids unique), `defaultRegistrationFeeTier` (must exist in tiers — cross-key check done in the handler after merging with stored values), `schoolYearStartMonth` (1–12), `invoiceLeadDays` (0–14), `classBillingEnabled` (boolean; `true` requires `hasQuickbooksConnection`/secure tokens present, else `failed-precondition`). Settings tab section "Classes & Billing" with the existing dirty-ref/Save pattern; fee inputs are plain dollar strings populated from `getClassBillingConfig`'s money views — no money arithmetic in `src/`.
- **Reuse:** The existing validator map and error shape; `Notice` for the warning; `classStore.appendAuditEvent` so `updateSettings` records `billing_enabled`/`billing_disabled` with the acting owner.
- **Watch out:** `settings/appSettings` is publicly readable (`firestore.rules:98`) — only non-secret values here. `getSettings` merges over `DEFAULT_SETTINGS`, so existing deployments get defaults without a migration.

### Step 4: Classes backend (Layer 1)
- **Files:** Modify `functions/index.js` (new contiguous block appended near the calendar functions; add `CLASSES_COLLECTION` etc. beside `FAMILIES_COLLECTION` `:80`).
- **Add:** `createClass`, `updateClass` (rejects pricing/billing/schedule edits that would change already-billed periods when any `billedPeriods` exist — only `name`, `description`, `capacity`, `status`, `roomId`, `instructor*`, `term`, `cancelledDates` stay editable once billed; status open/close/archive goes through this one callable), `listClasses` (returns enrolled/waitlist counts), `cancelClassSession` (add/remove a date; blocked for dates already billed in `per_session` periods with a clear error).
- **Reuse:** Pattern of `createLead` (`:4519`) for auth, trimming, `/` guard, subject allowlist; `validateClassInput` from Step 1; `BOOKABLE_ROOM_IDS`.
- **Watch out:** Instructor must be an existing active tutor account (`USERS_COLLECTION`); store a denormalized name and refresh it on `updateClass` only (accepted duplication, documented). `listClasses` must paginate/limit (≤ 300).

### Step 5: Classes frontend (Layer 1)
- **Files:** Create `src/services/classesService.js`, `src/components/classes/AdminClassesTab.jsx`, `src/components/classes/ClassFormModal.jsx`; modify `src/components/admin/adminSections.js`, `src/pages/AdminPanel.jsx`.
- **Modify details:** Append `{ id: 'classes', label: 'Classes', title: 'Class Management' }` before `settings`; add the `activeTab === 'classes'` branch after `rooms` (`AdminPanel.jsx:258`) passing the same style props as `AdminRoomsTab`.
- **Reuse:** `leadsService.js` wrapper shape + `ownerAuthArgs`; `Modal`, `useConfirm`, `Badge`, `EmptyState`, `Notice`; unsaved-changes guard pattern from `ClientIntake` (typed form must not be silently discarded on Escape/backdrop).
- **Watch out:** Nav labels are asserted in `e2e/tests/admin-panel.spec.js:14` only for existing tabs, so adding is safe, but re-run it. The pricing model constrains the timing controls (hide/lock frequency for `monthly` and `flat`). Price inputs are plain strings sent as typed; the server parses/validates with `money.js` and returns money views — the form does no money arithmetic.

### Step 6: Layer-1 e2e
- **Files:** Create `e2e/tests/classes.spec.js`.
- **Covers:** create → appears in list → edit → close; validation errors (end before start, per-session without weekdays); cancelling a session.
- **Reuse:** `enterPin`, `OWNER_PIN`; selector style from `client-intake.spec.js`.

### Step 7: Enrollment backend (Layer 2)
- **Files:** Create `functions/classStore.js` (`enrollStudent`, `applyEnrollmentEvent`, `recountSeats`, `appendAuditEvent`; `db`/`FieldValue` injected); modify `functions/index.js`.
- **Add (index.js):** internal `enrollStudentInternal(args)` — a thin wrapper over `classStore.enrollStudent` shared by the owner callable and (Step 13) the public path; callables `listEnrollments`, `getEnrollmentFamilySuggestions` (leads where `linkedStudentId == studentId` → emails; `customerRates/{studentId}.parentEmail`), `enrollStudent`, `dropEnrollment`, `reinstateEnrollment`, `promoteWaitlistedEnrollment`, `activateEnrollmentOverride` (non-empty reason; marks the fee `waived` if unpaid), `setEnrollmentBilling`, `recountClassSeats`.
- **Concurrency note:** every status change runs inside one transaction that (1) reads the class doc (`seatsTaken`, `waitlistCount`, `capacity`), the enrollment doc and the `registrationFees` doc, (2) asks `transitionEnrollmentStatus` for the target status and counter deltas, (3) writes the enrollment, the updated counters and an audit event. Two enrollments racing for the last seat contend on the single class document, so exactly one is seated and the other is waitlisted. A re-enroll of an existing `active`/`pending_payment`/`waitlisted` enrollment is a no-op; a `dropped` one is reinstated only by the staff `REINSTATE` event (fresh `startDate`, `droppedOn: null`, `billedPeriods` untouched so nothing bills twice) and **never** by `source: 'public'`.
- **Reuse:** `normalizeFamilyEmail`, `isValidEmailFormat`, owner-callable pattern of `createLead`.
- **Watch out:** Never write to `students`. Enrollment never throws because billing failed — it commits first, then calls `reconcileEnrollmentBilling` (Step 10a) inside try/catch and logs. With `classBillingEnabled` false the enrollment is `active` with `billingEnabled: false`. Fee year is `schoolYear(class.startDate)`.

### Step 8: Enrollment frontend (Layer 2)
- **Files:** Create `src/services/enrollmentService.js`, `src/components/classes/ClassRosterModal.jsx`, `src/components/classes/EnrollStudentModal.jsx`; modify `AdminClassesTab.jsx` (roster entry point).
- **Reuse:** `StudentSelect.jsx` / `useStudentsData` (`useAdminData.js:78`) for the student picker; `MoreMenu` for row actions; `useConfirm` for drop; `usePrompt` for the override reason.
- **Watch out:** The same actions must be exposed only from the roster (single surface) — no second entry point to keep gating consistent. Show capacity and pending/waitlist badges and each enrollment's `blockedReason` from `explainEnrollmentBilling` ("why isn't this being billed?"); offer *Waive registration fee* and *Activate manually* (both require a reason), *Disable billing for this enrollment*, *Reinstate*, and an *History* drawer fed by `listClassAuditEvents`. Drop is confirmed with a message that invoiced amounts are not credited.

### Step 9: QuickBooks invoice client module and environment switch
- **Files:** Create `functions/quickbooksClient.js`, `functions/test/unit/quickbooksClient.test.js`; modify `functions/index.js` (two constants + `defineString`).
- **Add:** `createQuickbooksInvoiceClient({getAccessToken, fetchImpl, baseUrl, timeoutMs = 20000})` returning `ensureItem(kind)` (read cached id from `secureSettings.quickbooksItemIds`, else query by name, else create against the first Income account, re-query on duplicate-name error), `createInvoice({customerId, billEmail, payload, requestId})`, `sendInvoice(id, email)`, `getInvoiceLink(id)` (`?include=invoiceLink`), `getInvoiceStatuses(ids)` (chunked `select Id, Balance, TotalAmt, EmailStatus … where Id in (…)`), all using `/v3/company/${realmId}/<entity>?minorversion=65`. In `index.js`: `defineString('QUICKBOOKS_ENVIRONMENT', {default: 'production'})` selecting `QUICKBOOKS_API_BASE_URL` / `QUICKBOOKS_PAYMENTS_API_BASE_URL` (sandbox: `https://sandbox-quickbooks.api.intuit.com` / `https://sandbox.api.intuit.com`); production values and behaviour unchanged.
- **Reuse:** `getValidQuickbooksAccessToken` passed in as `getAccessToken` (not modified), the URL shape and `isDuplicateName`-style error flagging of `createQuickbooksCustomer` (`:2941`).
- **Watch out:** Verify every Intuit endpoint, field and the `requestid` semantics against current Intuit documentation while implementing. Failures normalize to `{kind: 'transient'|'validation'|'auth'|'not_found', message}`; the client never retries — the queue job owns retry policy. Never log tokens or full invoice bodies containing family emails beyond what the audit event needs.

### Step 10a: Billing records and registration-fee reconciliation
- **Files:** Modify `functions/classStore.js`, `functions/index.js`.
- **Add:** `classStore.createInvoiceRecord(...)` — one transaction that creates the `invoices` doc together with the `registrationFees` doc (or the `billedPeriods` docs) and audit events, skipping any key that already exists; `reconcileEnrollmentBilling(enrollmentId)` (index.js) — idempotent "ensure the fee for `schoolYear(class.startDate)` exists/invoiced, and apply `FEE_PAID`/`FEE_WAIVED` to the enrollment if the fee is already `paid`/`waived`". Called from `enrollStudentInternal` (admin path, best-effort, never throws), from `processClassBillingQueue` (every `pending_payment` enrollment lacking a fee doc) and from `resolveRegistrationRequest`.
- **Concurrency-safety note:** `reconcileEnrollmentBilling` and the queue job can both reach the same enrollment. Safety comes from the deterministic `registrationFees/{studentId}__{schoolYear}` doc and `billedPeriods/{periodKey}` docs created *inside the same transaction as the invoice doc*; the second caller's transaction reads them and writes nothing. A scheduler double-fire is a no-op.
- **Reuse:** `normalizeFamilyEmail`, `getFamilyRef`, `getAppTimezone`, claim-in-transaction style of `sendLeadWaiverReminders`.
- **Watch out:** Fee tier comes from the class override, else `defaultRegistrationFeeTier`; if the tier id no longer exists the invoice is `failed` with a clear `lastError`, never silently priced at 0.

### Step 10b: QuickBooks invoice sync
- **Files:** Modify `functions/index.js`, `functions/classStore.js`.
- **Add:** `syncInvoiceToQuickbooks(invoiceId)` — every status change is `transitionInvoiceStatus` applied through `classStore`: CLAIM (`syncing`, `claimedAt`, TTL 120 s) → `ensureQuickbooksCustomerForFamily(email, family.contactName, family.contactPhone)` (**from the family doc, never request data**) → `client.createInvoice` (requestid `{invoiceId}-{syncGeneration}`) → persist ids → `client.getInvoiceStatuses` (`EmailStatus`) → `client.sendInvoice` if not already sent → `sent`. `created` invoices older than 15 min are re-sent (after the `EmailStatus` check) up to 5 `sendAttempts`, then `failed` plus a staff alert email. `retryClassInvoice` on a `failed` invoice applies `STAFF_RETRY` (`syncGeneration + 1`).
- **Reuse:** `ensureQuickbooksCustomerForFamily`, Step 9 client, `sendEmailViaResend`/`escapeHtml` for the failure alert.
- **Watch out:** Process families sequentially (refresh-token contention). `transient` → leave `pending`; `validation` → `failed`.

### Step 10c: Billing run, queue job, payment sync and callables
- **Files:** Modify `functions/index.js`, `functions/classStore.js`.
- **Add:**
  - `runClassBillingInternal({dryRun, todayStr, limit})` — loads billing-enabled `active` **and `dropped`-without-`billingSettledAt`** enrollments whose fee is `paid`/`waived`, runs `getDueLines`, groups by family, builds payloads with `buildQuickbooksInvoicePayload`, and either persists + syncs (real run) or returns the exact lines/payloads/requestIds/`blockedReason`s (dry run — **same code path, only the persistence boundary differs**); processes at most `limit` invoices (default 40 for callables), returns `{created, remaining}`; sets `billingSettledAt` on dropped enrollments with nothing left.
  - `syncClassInvoicePaymentsInternal()` — statuses for `created`/`sent` invoices via the client; `paid` → `BALANCE_ZERO` on the invoice, fee `paid`, then `FEE_PAID` for that student's `pending_payment` enrollments (query `enrollments(studentId, status)`); `TotalAmt == 0` or an id missing in QuickBooks (confirmed by an individual GET returning `not_found`) → `VOIDED`/`MISSING_IN_QUICKBOOKS`.
  - `processClassBillingQueue` (`onSchedule({schedule: 'every 15 minutes', timeZone: 'UTC', timeoutSeconds: 300})`): reconcile pending registrations → sync pending/stale invoices → payment sync → send queued staff notification emails (`staffNotifiedAt`). `runClassBillingDaily` (`onSchedule({schedule: '30 11 * * *', timeZone: 'UTC', timeoutSeconds: 540})`) runs `runClassBillingInternal` with "today" from `getAppTimezone`.
  - Owner callables: `runClassBillingNow({dryRun})` (`timeoutSeconds: 300`), `listClassInvoices`, `retryClassInvoice`, `resendClassInvoice`, `refreshClassInvoiceStatuses`, `waiveRegistrationFee`, `listClassAuditEvents`.
- **Reuse:** `onSchedule` pattern (`:5518`), `getAppTimezone`, `getAuthorizedOwner`.
- **Watch out:** Pass raw class + enrollment into `getDueLines` — handlers never pre-compute amounts. Jobs no-op (log once) when `classBillingEnabled` is false or QuickBooks is disconnected. All emailed data goes through `escapeHtml`.

### Step 11: Invoicing frontend (Layer 3)
- **Files:** Create `src/services/classInvoicingService.js`, `src/components/invoices/AdminClassInvoicesTab.jsx`; modify `adminSections.js` (`{ id: 'class-invoices', label: 'Class Invoices', title: 'Class Invoices' }` after `classes`), `AdminPanel.jsx`.
- **Reuse:** `FilterChips`, `Badge`, `Notice`, `useConfirm` ("Run billing now" confirmation shows the dry-run totals first). Also adds one `Notice` to the existing weekly `CustomerBilling.jsx` ("Class tuition and registration fees are invoiced separately in Class Invoices") so staff never expect the hours × rate report to include them — the existing report's logic is not touched.
- **Watch out:** Show a persistent banner when `classBillingEnabled` is false or QuickBooks is disconnected, with a link to Settings, so an empty list is explained. The dry-run result renders the exact lines, customer (existing/would-create), request id and every `blockedReason`; each invoice row has an *History* drawer (audit events with actor, QuickBooks request/invoice ids, retry count, last error).

### Step 12: Billing verification (required before billing is turned on)
- **Files:** Create `functions/test/integration/classStore.test.js` and extend the unit tests and `e2e/tests/classes.spec.js`.
- **Test matrix** (U = pure unit, I = Firestore-emulator integration via `npm run test:integration`, E = Playwright):
  1. Registration fee charged once per student per school year (U `getRegistrationFeeKey`, I two classes → one fee doc/invoice).
  2. A second class in the same school year charges no second fee (I).
  3. The same student in the next school year is charged again (U/I).
  4. Class starting in September, registered in July → fee year from class start (U).
  5. Monthly proration for a mid-month join; cancelled session inside a prorated month (U).
  6. Drop stops future billing but bills earned arrears periods; `flat`/arrears not billed when dropped (U/I).
  7. Cancelled sessions excluded; month-boundary and DST-week periods (U).
  8. Waitlisted students never billed (U `getDueLines`/I).
  9. A paid fee activates `pending_payment` enrollments, a waived fee does too, and a new enrollment with a paid fee is `active` immediately (I).
  10. Failed QuickBooks create never marks an invoice `sent`; transient → `pending`, validation → `failed` (U `transitionInvoiceStatus` + `quickbooksClient` with fake `fetch`).
  11. Duplicate scheduler run creates exactly one invoice (I: run `runClassBillingInternal` twice).
  12. Race for the last seat never over-enrolls, including two classes in one submission (I: parallel `enrollStudent`).
  13. Every allowed and every forbidden enrollment/invoice transition (U, exhaustive over the tables).
  14. Public: unknown family → request only; known family + known student → enrollment only (billed later by the queue); typo'd student name → no student created; honeypot → nothing stored but the abuse row; 6th call from one IP limited (U `recognizeStudentForFamily`/I; E for the page).
  15. `buildQuickbooksInvoicePayload`: cents→dollars, `requestId` ≤ 50 chars and generation suffix, `BillEmail`; `quickbooksClient`: always sends `requestid`, normalizes errors, times out (U).
  16. Dry run returns the same lines/payloads a real run would persist (I: dry-run then real run, deep-equal).
- **Watch out:** The integration tests need the Firestore emulator (`firebase.json` already configures it; Java and `firebase-tools` are installed here). If the emulator cannot start in a given environment they are skipped *loudly* and the PR must say so. Tests never hit live QuickBooks. The first live invoice is a documented manual step (single test family, then void in QuickBooks), or run against a sandbox deployment via `QUICKBOOKS_ENVIRONMENT=sandbox`.

### Step 13: Public registration backend (Layer 4)
- **Files:** Modify `functions/index.js`.
- **Add:** generic `assertTotalCallsRateLimitAllowed(key, scope, opts)` / `recordTotalCallsAttempt(key, scope, opts)` modelled on the `createAccount` limiter (`:487-531`, which is left untouched); refactor `createLead` into `createLeadRecord(...)` (same writes/cleanup/Mailchimp sync, no behaviour change; used only by the owner-gated conversion); `listOpenClasses` (public; `id, name, description, subject, grade range, schedule text, dates, price text, isFull` for `open` classes only — no instructor id, no capacity numbers, no PII); `submitRegistration` (public); owner callables `listRegistrationRequests`, `resolveRegistrationRequest` (`approve` → `findOrCreateStudentForLead` + `enrollStudentInternal` + reconcile; `convert` → `createLeadRecord`; `dismiss`).
- **`submitRegistration` flow:** honeypot check (a filled hidden field returns the uniform success and records only an abuse-log row) → total-calls limiter (IP and normalized email) → validate/length-bound inputs (≤ 5 classes, name ≤ 100) and normalize email/name → read `families/{email}` and the family's known student names (leads by `contactEmail`, `customerRates` by `parentEmail`) → **recognised** (family exists, name matches via `recognizeStudentForFamily`, enrollment not previously dropped): `enrollStudentInternal({source:'public', studentId})` per class (each class is its own seat-counter transaction, so a multi-class submission can be partially waitlisted but never over-fills) → **otherwise**: write a `registrationRequests` doc (de-duplicated by normalized email + normalized student name + pending status; stores raw input, normalized fields and a salted IP hash) → return the uniform `{ ok: true }`. No QuickBooks, Resend or Mailchimp call occurs in this callable; `staffNotifiedAt: null` is picked up by `processClassBillingQueue`.
- **Reuse:** `normalizeFamilyEmail`, `isValidEmailFormat`, the length-bound style of `attachPaymentMethodByToken`, `findOrCreateStudentForLead` (owner path only).
- **Watch out:** Never create `students`, `leads`, Mailchimp members or QuickBooks customers from this callable. `addedBy` strings on owner-resolved records use the resolving owner's id. A QuickBooks outage cannot affect registration because registration does not call QuickBooks.

### Step 14: Public registration frontend (Layer 4)
- **Files:** Create `src/pages/RegisterForClass.jsx`, `src/services/registrationService.js`; modify `src/App.jsx` (lazy import near `:15-22`, `isRegisterRoute` beside `:76-79`, branch in `App()`); create `src/components/classes/RegistrationRequestsPanel.jsx` (inbox) rendered inside `AdminClassesTab.jsx`.
- **Reuse:** `PublicShell`, `SignWaiver.jsx` structure and copy tone, `Button`, `Notice`, `GRADE_LEVELS`, `useConfirm`.
- **Watch out:** Module-level pathname check (no hooks in `App()`); unsaved-form `beforeunload` guard like `ClientIntake`; accessible labels; the success state is the same text for every outcome and says an invoice/confirmation will be emailed shortly if the registration can be processed.

### Step 15: Public e2e + docs
- **Files:** Extend `e2e/tests/classes.spec.js`; create `docs/superpowers/specs/` addendum only if behaviour diverged; PR description includes the deploy order (rules/indexes → functions → hosting), the Settings steps (set fee tiers, enable billing), and the first-invoice manual test.
- **Covers:** `/register` renders open classes, client-side validation, uniform success message; an unrecognised submission appears in the staff Registrations inbox and creates no student/lead; limiter blocks the 6th submission from one IP.

### Final Step: Lint + Build
- Run `npm run lint` — must pass
- Run `npm run build` — must pass
- Run `cd functions && npm test` (`node --test test/unit/*.test.js`) — must pass
- Run `cd functions && npm run test:integration` (Firestore emulator) — must pass, or be reported as skipped with the reason
- Run `npx playwright test e2e/tests/classes.spec.js e2e/tests/admin-panel.spec.js` where the backend supports it
- Fix any issues and rerun until all pass

---

## Quality Criteria

- [ ] No new helper, utility, or component duplicates functionality that already exists — every item in the Reuse Inventory "Must Reuse" list is imported/called, not recreated (grep for new `fetch(` against Intuit outside the helper wrapper; no second token-refresh; no second email normalizer).
- [ ] Every new Firestore collection (`classes`, `enrollments` + `billedPeriods`, `registrationFees`, `invoices`, `registrationRequests`) has an explicit `allow read, write: if false` block in `firestore.rules`, and no client code reads/writes them directly (`grep -n "collection(db, '(classes|enrollments|invoices|registrationFees)'" src` returns nothing).
- [ ] Every stored money value in new code is an integer number of cents; dollar numbers appear only via `money.centsToDollarsNumber` in `buildQuickbooksInvoicePayload`, and display strings only via `money.formatUsd`; no `parseFloat` result is stored.
- [ ] Zero-price classes: all amount checks use `!= null` / `=== 0` semantics (a free class creates no invoice lines and is not treated as "unpriced"); a `0` tier amount is valid.
- [ ] Idempotency is test-proven: unit tests show `getDueLines` with already-billed keys returns nothing and `buildQuickbooksInvoicePayload` always emits a `requestId` ≤ 50 chars; the emulator integration test runs the billing job twice and asserts exactly one invoice, one fee doc and one `billedPeriods` doc per period; `registrationFees` doc id is `{studentId}__{schoolYear}` and `periodKey` is `{frequency}:{periodStart}:{periodEnd}`.
- [ ] No status is mutated outside the state machines: grep shows every write of `enrollment.status`/`invoice.status` goes through `classStore` using the result of `transitionEnrollmentStatus`/`transitionInvoiceStatus`; both transition tables have exhaustive allowed/forbidden unit tests.
- [ ] Capacity: `seatsTaken`/`waitlistCount` live on the class doc and are changed only inside the enrollment transaction; an integration test races two enrollments for the last seat and a two-class submission, and neither over-fills.
- [ ] Dry run uses the same code path as the real run (one function, a single flag gating persistence) and returns lines, payloads, request ids, customer status and blocked reasons.
- [ ] Audit trail: every enrollment status change, fee waive/activation override, billing toggle, invoice create/send/fail/paid/void/retry writes a `classAuditEvents` doc in the same transaction (or immediately after the QuickBooks call for external effects) carrying actor, QuickBooks request id and invoice id where applicable.
- [ ] All Intuit invoice/item calls go through `quickbooksClient.js` (grep for `quickbooks.api.intuit.com`/`fetch(` in new invoicing code outside that module finds nothing); every call has a timeout and `requestid`; the module never retries internally.
- [ ] `classBilling.js` and `classStates.js` contain no `Date.now`, `new Date(`, `DateTime.now` or Firebase imports (grep), and the timezone/DST/July-registration/cancelled-in-prorated-period cases are unit-tested.
- [ ] Public registration has a honeypot, stores raw + normalized input and a salted IP hash, and the limiter keys on both IP and normalized email.
- [ ] Staff controls exist and are reachable from the roster/invoices UI: dry-run preview, blocked reason, retry failed invoice, waive fee (reason), activate manually (reason), disable billing per enrollment, reinstate, history.
- [ ] No-duplicate rules cover both scopes: same student re-enrolled in the **same** class (deterministic id returns the existing enrollment) and the same student in **different** classes (one registration fee per year, one invoice line per class/period).
- [ ] Caller/helper boundary: invoice handlers pass raw class + enrollment + dates into `priceEnrollmentPeriod`/`getDueLines`; no handler pre-computes quantities or amounts before calling them.
- [ ] Every new exported function/service/component has a named caller in this PR (service wrappers → tab components; `createLeadRecord` → `createLead` and `submitRegistration`; `reconcileEnrollmentBilling` → `enrollStudentInternal` and `runClassBillingInternal`); none is left unused.
- [ ] Each layer works standalone: with `classBillingEnabled=false` and no QuickBooks connection, create-class, enroll, drop, waitlist and public registration all succeed and no QuickBooks call is attempted (verified by grep that Layer 1–2 handlers call QuickBooks only via `reconcileEnrollmentBilling`, and by an e2e run with billing off).
- [ ] The scheduled billing job and `enrollStudentInternal`'s billing hook cannot throw into their callers after the primary write committed (try/catch + logged), and a QuickBooks failure leaves an `invoices` doc in `pending`/`failed` with `lastError` rather than a lost enrollment.
- [ ] `submitRegistration` returns an identical response for recognised, unrecognised, waitlisted and duplicate submissions, performs no QuickBooks/Resend/Mailchimp call (grep the function body for `fetch(`, `sendEmailViaResend`, `syncLeadToMailchimp`, `ensureQuickbooksCustomerForFamily` — none), writes no `students`/`leads` document, and `listOpenClasses` returns no instructor id, no capacity count and no student/family data.
- [ ] `submitRegistration` is limited by the new total-calls limiter (counts successes; per-IP and per-email) — not by `recordPinAttemptResult(…, true)` — and every public callable bounds every string length and array size; all owner callables call `getAuthorizedOwner` as their first await.
- [ ] Every value interpolated into email HTML goes through `escapeHtml`; no raw error object text (including QuickBooks fault bodies) is returned to a public caller.
- [ ] No `students` write other than via `findOrCreateStudentForLead` from an owner-gated path; no new field is added to `students` documents; no `ensureQuickbooksCustomerForFamily` call receives a name/phone taken from a public request.
- [ ] Every UI surface that triggers an enrollment mutation (drop, reinstate, promote, override, billing toggle) is the roster modal only, and each is gated for status (e.g. promote only on `waitlisted`; override only on `pending_payment`) — grep all components that import `enrollmentService`.
- [ ] `classBillingEnabled` defaults to false in both `DEFAULT_SETTINGS` and the server read path, and `updateSettings` rejects enabling it without a QuickBooks connection.
- [ ] `getValidQuickbooksAccessToken`, `ensureQuickbooksCustomerForFamily` and `createLead`'s observable behaviour are unchanged (diff review; existing `client-intake.spec.js` still passes).
- [ ] `cd functions && npm test` (`node --test test/unit/*.test.js`) passes covering every frequency × timing combination, proration, drop and arrears tail, cancelled dates, fee year from class start, and a DST-spanning month; `npm run test:integration` passes or is reported skipped with the reason.
- [ ] Lifecycle completeness: no status value exists that no code path sets (`grep -rn "'completed'"` finds nothing); `dropped` is exited only via the reinstatement branch of `enrollStudentInternal`; a `paid`/`waived` fee activates a new enrollment without waiting for a payment event.
- [ ] Every scheduled/long-running function sets an explicit `timeoutSeconds` and a per-run cap, and a run killed mid-way leaves only `pending`/`syncing`-with-TTL invoices that the next run reclaims.
- [ ] `npm run lint` and `npm run build` pass; the new admin tabs and `/register` page render without horizontal scroll at 375px width (Playwright screenshot or viewport assertion).
- [ ] One money module: all rounding, parsing, summing, proration, cents↔dollars and USD formatting in new code lives in `functions/money.js` (grep for `Math.round(`, `toFixed(`, `* 100`, `/ 100`, `parseFloat` across the new `functions/*.js` modules and the `index.js` additions outside `money.js` finds nothing except the QuickBooks boundary call into `centsToDollarsNumber`).
- [ ] No money arithmetic or formatting in new `src/` code (grep new files for `toFixed|Intl.NumberFormat|\* 100|/ 100|parseFloat|Math.round` finds nothing); the UI renders server `display` strings and edits server `input` strings.
- [ ] No amount is stored in more than one place: `registrationFees` has no amount field, `billedPeriods` has no amount fields, `invoices` has no stored total; tier amounts exist only in `settings.registrationFeeTiers`; class price only in `classes.pricing` (review the data model and every writer).
- [ ] The payment sync compares `sumCents(lines)` to QuickBooks `TotalAmt`, and a mismatch writes an audit event (unit-tested with the fake client).
- [ ] The existing weekly Billing logic (`billingService.js`, `customerEmailService.js`, `updateCustomerRate`, `parseBoundedRate`) is unchanged — `git diff` shows only the added `Notice` in `CustomerBilling.jsx`; no new code reads `customerRates` or `timeEntries`.
- [ ] The Single Source of Truth Map in the spec matches the code: every "reused as-is" item is imported/called (not copied), verified by grep for each named function.

---

## Challenger Review Log

**Verdict (Phase 5): BROKEN → adapted.** Changed based on challenger findings:
- **F1 (critical)** public limiter did not count successes → new total-calls limiter (per IP + per email).
- **F2 (critical)** public new-lead path wrote students (public-readable, with DOB) and subscribed arbitrary emails to Mailchimp → unrecognised submissions are staged as `registrationRequests`; only owner-gated conversion reuses `createLeadRecord`.
- **F3** response-time oracle / no timeout budget → no external I/O in the public request; billing moved to the 15-minute queue job; explicit timeouts and per-run caps.
- **F4** attacker-controlled QuickBooks customer name → customer name/phone always from `families/{email}`.
- **F5** arrears tail lost on drop → dropped enrollments stay billable until `billingSettledAt`.
- **F6** stuck `created` / deleted-in-QuickBooks invoices → re-send with `EmailStatus` check, `sendAttempts` cap, missing-in-QuickBooks → `void`.
- **F7** `dropped` terminal / dead `completed` → reinstatement branch; `completed` removed; public path never reinstates.
- **F8** paid-fee activation gap and undefined school-year basis → fee year from class start; paid/waived fee activates immediately.
- **F9** `node --test test/` fails on Node 22 → `node --test test/*.test.js`.
- **F10** criteria not provable by planned tests → pure `transitionInvoiceStatus`/`buildQuickbooksInvoicePayload` added and criteria reworded; Step 10 split into 10a/10b/10c.
- **F11** timeout budget → explicit `timeoutSeconds` and caps.
- **F12** redundant surface → `setClassStatus` folded into `updateClass`.

**Round 2 — external review feedback (pre-execution), accepted and applied:**
- Status contradiction (tuition "every `active` enrollment" vs dropped tail) → Layer 3 text and Step 10c explicitly select `active` + `dropped`-without-`billingSettledAt`.
- Polling frequency conflict (15 min vs hourly) → one policy: the 15-minute queue job + manual refresh.
- "Production-only QuickBooks" re-verified against this repo: both Intuit base URLs are hardcoded to production (`functions/index.js:86`, `:3082`); an opt-in `QUICKBOOKS_ENVIRONMENT` switch (default production) is added. (The reviewer's note that QuickBooks defaults to sandbox described a different workspace, not Kairos.)
- Capacity/waitlist concurrency → seat counters on the class doc updated inside the enrollment transaction; emulator race tests.
- Dry run → defined as the real computation path returning lines, payloads, request ids and blocked reasons.
- Explicit state machines, pure `classStates.js`, `classStore.js` transactional module, `quickbooksClient.js` boundary, audit trail, honeypot/raw+normalized storage, staff controls and the 16-item test matrix adopted from the second review.

### Minor Notes from Challenger
- LIMITED_AXIS: Intuit `requestid` replay semantics (same id, changed body), the exact `send` behaviour and the Item/Income-account assumption could not be verified offline. Step 9 requires verifying each against current Intuit documentation during implementation; the `syncGeneration` suffix is the defensive design for the replay case.
- The weekly/biweekly frequency matrix was not challenged because it was explicitly requested by the user.
