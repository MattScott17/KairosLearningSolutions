# Class Management, Enrollment & QuickBooks Invoicing Spec

## Executive Summary

Kairos can today track tutors, leads, waivers, rooms and a card on file in QuickBooks, but it has no concept of a *class*, no way to enroll a student in one, and no invoicing at all — the payment-on-file spec explicitly deferred it. This builds four independent layers: (1) classes an admin can create and manage; (2) enrollment of students into classes with capacity and a waitlist; (3) automatic QuickBooks Online invoices — a required registration fee ($75 or $150 tier, once per student per school year) plus tuition billed on a per-class schedule; and (4) a public `/register` page that auto-enrolls returning students of existing customers and starts the registration-fee invoice (anything unrecognised goes to a staff inbox instead of being written automatically). Each layer works without the ones above it (classes with no billing, enrollment with QuickBooks disconnected, a public form that only needs classes). It adds 5 new Firestore collections, ~25 Cloud Functions, 3 scheduled jobs, 2 admin tabs and 1 public page, touching ~30 files, mostly new. The main risk is that QuickBooks is wired to the **production** company only (no sandbox), so a bug in invoicing creates real customer invoices; the plan mitigates this with billing switched **off by default**, a dry-run preview, idempotent claim-then-act writes, and QuickBooks' own `requestid` idempotency.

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
- *Tuition*: a scheduled daily job bills every `active` enrollment's due periods, one invoice per family per run, with one line per student/class/period. A tuition period is never billed until the registration fee is paid (or waived).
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
- **All new collections are deny-all in `firestore.rules`** and accessed only via owner-gated or public rate-limited callables — the same posture as `families`, `leads`, `calendarEvents`. Verified: `firestore.rules:166` (`families`), and there is no catch-all, so unlisted collections are denied by default but we add explicit blocks for clarity.
- **Standalone layers via a billing snapshot flag.** Each enrollment stores `billingEnabled` (snapshot of settings `classBillingEnabled` at creation). Enabling billing later never retroactively invoices old enrollments; staff can flip a single enrollment on from the roster. Layer 2 never calls Layer 3 except through one best-effort `reconcileEnrollmentBilling()` call after its own commit that can never throw into the caller.
- **`classBillingEnabled` defaults to `false`** and cannot be turned on unless QuickBooks is connected (checked inside `updateSettings`). Because the only QuickBooks base URL is production (`functions/index.js:86`), the first real invoice is a real invoice — hence the off-by-default flag and `dryRun`.
- **Money is integer cents everywhere**; converted to dollars only at the QuickBooks boundary. Clients never send amounts for invoices — the server derives every line from the class and enrollment documents.
- **Idempotency by construction (claim-then-act), mirroring `ensureQuickbooksCustomerForFamily`** (`functions/index.js:3000`):
  - Registration fee: deterministic doc id `registrationFees/{studentId}__{schoolYear}` created in the same transaction as the invoice doc.
  - Tuition: `enrollments/{id}/billedPeriods/{periodKey}` docs written in the same transaction that creates the `invoices/{id}` doc, so a double-fired scheduler or a retry sees the period as already billed.
  - QuickBooks create uses the invoice doc id as Intuit's `requestid`, so "QuickBooks created it but our write failed" cannot produce a duplicate on retry.
  - Invoice sync states: `pending` → `syncing` (claim with timestamp + TTL) → `created` (QuickBooks id stored) → `sent` → `paid` | `void`; `failed` after validation errors or 5 send attempts (no infinite retry; staff retry from the Invoices tab). `created` invoices older than 15 minutes are re-sent by the queue job, but first QuickBooks' `EmailStatus` is checked so a family is never emailed twice. The transition table is a pure function (`nextInvoiceStatus`) so it is unit-testable.
  - `requestid` = `{invoiceDocId}-{syncGeneration}`; `syncGeneration` increments only when staff retry a `failed` invoice (nothing was created in QuickBooks), so a corrected body is never rejected as a replay of the old one. Always ≤ 50 characters.
- **Public abuse controls (challenger findings 1, 2, 3).** The existing `assertPinAttemptsAllowed`/`recordPinAttemptResult` pair only throttles *failed* attempts (a success refunds its reservation, `functions/index.js:462-485`) and would never limit a flood of successful submissions. `submitRegistration` therefore uses a **new, generic total-calls sliding-window limiter** modelled on `assertCreateAccountRateLimitAllowed`/`recordCreateAccountAttempt` (`:487-531`) — scope `submit_registration`, 5 calls / 10 min per IP, plus a per-normalized-email cap of 3 / hour so one family's inbox cannot be flooded. `createAccount`'s own limiter is left untouched.
- **Out-of-band billing for public registrations.** The public callable only writes Firestore documents. A 15-minute scheduled **billing queue** job creates/sends registration-fee invoices, retries unsent/failed invoices, polls payment status and sends the staff notification emails. Admin-initiated enrollments additionally attempt reconciliation inline (the owner is waiting and there is no oracle concern).
- **Customer identity comes from our records, not the request.** `ensureQuickbooksCustomerForFamily` is always called with `families/{email}.contactName`/`contactPhone`, never with form input; for admin enrollment a typed contact name is written to the family doc first by the owner-gated path (challenger finding 4).
- **QuickBooks sends the invoice email**, so the "link to pay" is QuickBooks' own, and we store `payUrl` (from `?include=invoiceLink`) only so staff can copy it. We do not build a parallel payment page.
- **Polling, not webhooks**, for payment status (hourly job + manual refresh): webhooks need an Intuit verifier token and public endpoint for little benefit at this scale.
- **Pure logic in a new `functions/classBilling.js`** (CommonJS, no Firebase deps) with `node --test` unit tests — period windows, school year, proration, line building, input validation. Handlers stay in `functions/index.js` (flat-file convention; `functions/waiverPdfTemplates.js` is the precedent for a sibling module). `functions/index.js` is touched by 3 of the last 5 commits, so additions are appended in one contiguous, clearly-commented block to keep merges trivial.
- **Class schedule is class-owned (`weekdays` + `startTime`/`endTime`), not projected into `calendarEventSeries`.** `calendarEventSeries` only supports integer `startHour` and hardcodes `type: 'freeform'`; syncing classes to the calendar and holding rooms is a separate, additive follow-up. The schedule shape is RRULE-compatible so that follow-up needs no data migration.
- **School year** = 12 months starting at settings `schoolYearStartMonth` (default August), key like `2026-27`.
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
subcollection `enrollments/{id}/billedPeriods/{periodKey}`: `{ invoiceId, qty, unitCents, amountCents, billedAt }`

`registrationFees/{studentId}__{schoolYear}`
```
studentId, familyEmail, schoolYear, tier, amountCents,
status: 'invoiced'|'paid'|'waived'|'void'
invoiceId, waivedReason|null, createdAt, paidAt|null
```

`invoices/{invoiceId}` (auto id)
```
kind: 'registration'|'tuition', familyEmail, quickbooksCustomerId|null,
lines: [{ enrollmentId, classId, description, qty, unitCents, amountCents, periodKey }],
totalCents,
status: 'pending'|'syncing'|'created'|'sent'|'paid'|'void'|'failed',
claimedAt|null, attempts, sendAttempts, syncGeneration, lastError|null,
quickbooksInvoiceId|null, payUrl|null,
createdAt, sentAt|null, paidAt|null, runKey   // runKey = local date of the run
```

`registrationRequests/{id}` (auto id; staff inbox for unrecognised public submissions)
```
email, contactName, contactPhone, studentName, classIds: [..] (<= 5),
reason: 'unknown_email'|'unknown_student'|'previously_dropped'|'duplicate_pending',
status: 'new'|'approved'|'converted'|'dismissed',
staffNotifiedAt|null, createdAt, resolvedAt|null, resolvedBy|null, resultRef|null
```

Existing documents extended (additive, no migration):
- `settings/appSettings`: `registrationFeeTiers` (`[{id,label,amountCents}]`, default `[{standard,75},{extended,150}]` — labels editable), `defaultRegistrationFeeTier`, `schoolYearStartMonth` (1–12, default 8), `classBillingEnabled` (bool, default false), `invoiceLeadDays` (0–14, default 3). Public-read doc; contains no secrets (fee amounts are public marketing info).
- `secureSettings/appSettings`: `quickbooksItemIds: { tuition, registration }` (cached QuickBooks Item ids; Cloud-Functions-only).
- `students` docs are **not** modified (rules allowlist `hasOnly`, `firestore.rules:119-135`).
- `leads` docs converted from a registration request set `source: 'website_registration'` and `requestedClasses` (new optional fields; `updateLead` is untouched). The public path never creates leads or students itself.

New composite indexes (`firestore.indexes.json`): `enrollments(classId, status)`, `enrollments(studentId, status)`, `enrollments(billingEnabled, status)`, `invoices(status, createdAt desc)`, `invoices(familyEmail, createdAt desc)`, `registrationRequests(status, createdAt desc)`.

### API Changes

New Cloud Functions (v2 `onCall` unless noted). Owner-gated = `getAuthorizedOwner` with `adminPin, ownerUserId, deviceId` (`ownerAuthArgs`).

| Function | Auth | Purpose |
|---|---|---|
| `createClass`, `updateClass` (includes status changes), `listClasses`, `cancelClassSession` | owner | Layer 1 |
| `listEnrollments`, `getEnrollmentFamilySuggestions`, `enrollStudent`, `dropEnrollment`, `promoteWaitlistedEnrollment`, `activateEnrollmentOverride`, `setEnrollmentBilling` | owner | Layer 2 |
| `runClassBillingNow({dryRun})`, `listClassInvoices`, `retryClassInvoice`, `resendClassInvoice`, `refreshClassInvoiceStatuses` | owner | Layer 3 |
| `runClassBillingDaily` (`onSchedule`, timeout 540s), `processClassBillingQueue` (`onSchedule`, every 15 min, timeout 300s) | system | Layer 3 |
| `listOpenClasses`, `submitRegistration` | public, total-calls limiter | Layer 4 |
| `listRegistrationRequests`, `resolveRegistrationRequest` | owner | Layer 4 |

Modified: `updateSettings` allowlist (`SETTINGS_EDITABLE_VALIDATORS`, `functions/index.js:2562`) gains the five new keys; enabling `classBillingEnabled` additionally requires a QuickBooks connection. `createLead` is refactored so its body is a shared internal `createLeadRecord(...)` with **identical observable behaviour** (only the owner-gated `resolveRegistrationRequest → convert` path reuses it; no public path calls it).

Public response contract: `submitRegistration` returns `{ ok: true }` for every valid-shaped submission (recognised, unrecognised, waitlisted, duplicate) and `HttpsError('invalid-argument')` only for malformed input / `resource-exhausted` for rate limiting. It never reveals whether the email matched, and performs no external I/O. It sets `timeoutSeconds` explicitly only where a handler makes QuickBooks calls (`runClassBillingNow` 300, scheduled jobs 540/300); public callables use the default.

### UI Changes

- **Admin → new tab "Classes"** (`src/components/classes/AdminClassesTab.jsx`): class list with status/term filters and `Badge`s; create/edit `ClassFormModal`; `ClassRosterModal` (enrolled / pending / waitlist, add student, drop, promote, override, per-enrollment billing toggle, cancel-a-session control). Registered in `adminSections.js` and rendered in `AdminPanel.jsx` beside `rooms` (`AdminPanel.jsx:258`).
- **Admin → Classes tab, "Registrations" sub-view**: the inbox of `registrationRequests` with *Approve & enroll*, *Convert to lead*, *Dismiss*, a count badge on the tab, and the reason each request was not auto-processed.
- **Admin → new tab "Invoices"** (labelled "Class Invoices" in the page title so it is not confused with the existing weekly hours×rate "Billing" tab): invoice list with status filter, retry/resend/refresh, "Preview billing run" (dry run) and "Run billing now", "Open in QuickBooks"/copy pay link.
- **Settings tab**: new "Classes & Billing" section — registration fee tiers, default tier, school-year start month, lead days, and the `classBillingEnabled` switch with an explicit warning that invoices will be created in the live QuickBooks company.
- **Public `/register`** (`src/pages/RegisterForClass.jsx`, lazy-loaded, `PublicShell`): class cards, one form, loading/empty/error/success states, mobile-first, same visual language as `SignWaiver.jsx`.
- All new UI reuses `Modal`, `ConfirmDialog`/`useConfirm`, `Badge`, `Button`, `Notice`, `EmptyState`, `adminStyles`. Mobile layouts verified at phone width (admin tabs already pass `isMobile`).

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
  **Impact:** No re-consent is needed, but invoicing is greenfield, idempotency must be built, and the plan adds billing-off-by-default + dry-run.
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

### Step 1: Pure billing/validation module + unit tests
- **Files:** Create `functions/classBilling.js`, `functions/test/classBilling.test.js`; modify `functions/package.json` (add `"scripts": { "test": "node --test test/*.test.js" }`).
- **Contents:** `getSchoolYearKey(dateStr, startMonth)`; `listSessionDates(cls)` (weekdays within start/end minus `cancelledDates`, capped at 400); `getBillingPeriods(cls)` (flat → one period; per_session → one per session; weekly → ISO weeks; biweekly → 14-day windows anchored on the class's first week; monthly → calendar months) each with `{periodKey, periodStart, periodEnd, billOn, sessionDates}` where `billOn` follows the advance/arrears rules and `invoiceLeadDays`; `priceEnrollmentPeriod({cls, enrollment, period})` → `{qty, unitCents, amountCents, description}` (proration for monthly, sessions ≥ `startDate` and ≤ `droppedOn`); `getDueLines({cls, enrollment, todayStr, billedPeriodKeys, leadDays})` (handles `active` **and** `dropped` enrollments: a dropped enrollment bills only sessions ≤ `droppedOn`, and `flat`/arrears is not billed when dropped); `validateClassInput(input, {allowedSubjects, roomIds, gradeLevels})` returning `{value}` or `{errors}`; `centsToDollars`; `nextInvoiceStatus(current, outcome)` (pure transition table for the invoice sync state machine); `buildQuickbooksInvoicePayload({invoice, itemIds, requestId})` (pure builder: dollars conversion, ≤ 50-char `requestId`, `BillEmail`, online-payment flags); `getRegistrationFeeKey(studentId, schoolYear)`; `recognizeStudentForFamily(typedName, knownNames)` (normalised case/whitespace match, no fuzzy matching).
- **Reuse:** `luxon`; `GRADE_LEVELS` index logic; mirror the cents/rounding approach of `billingService.js` (round each line to whole cents, sum integer cents).
- **Watch out:** All dates are `'yyyy-MM-dd'` strings in the studio timezone — never `Date`; use luxon `startOf('month')` etc. so DST cannot shift a period. Zero amounts: free classes (`amountCents === 0`) produce no invoice lines — use `amountCents != null`, never falsy checks. This module must have no Firebase imports so tests run with `node --test` and no emulator.

### Step 2: Security rules and indexes
- **Files:** Modify `firestore.rules`, `firestore.indexes.json`.
- **Add:** `match /classes/{id}`, `/enrollments/{id}` (+ `/billedPeriods/{p}`), `/registrationFees/{id}`, `/invoices/{id}`, `/registrationRequests/{id}` each `allow read, write: if false;` with a comment block in the style of `families` (`firestore.rules:160-168`). Add the four composite indexes listed under Data Model.
- **Watch out:** Deploy rules and indexes **before** functions that write the collections (same ordering as `studentWaivers`); document in the PR.

### Step 3: Settings keys (backend + admin UI)
- **Files:** Modify `functions/index.js` (`SETTINGS_EDITABLE_VALIDATORS` ~`:2562`, `updateSettings` ~`:2573`), `src/services/settingsService.js` (`DEFAULT_SETTINGS`), `src/components/admin/SettingsTab.jsx`.
- **Modify details:** Validators: `registrationFeeTiers` (array ≤ 6 of `{id: /^[a-z0-9_-]{1,30}$/, label ≤ 60, amountCents int 0..1_000_000}`, ids unique), `defaultRegistrationFeeTier` (must exist in tiers — cross-key check done in the handler after merging with stored values), `schoolYearStartMonth` (1–12), `invoiceLeadDays` (0–14), `classBillingEnabled` (boolean; `true` requires `hasQuickbooksConnection`/secure tokens present, else `failed-precondition`). Settings tab section "Classes & Billing" with the existing dirty-ref/Save pattern; fee inputs in dollars converted to cents at the edge.
- **Reuse:** The existing validator map and error shape; `Notice` for the warning.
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
- **Watch out:** Nav labels are asserted in `e2e/tests/admin-panel.spec.js:14` only for existing tabs, so adding is safe, but re-run it. The pricing model constrains the timing controls (hide/lock frequency for `monthly` and `flat`). Dollar inputs convert to integer cents once, in the form.

### Step 6: Layer-1 e2e
- **Files:** Create `e2e/tests/classes.spec.js`.
- **Covers:** create → appears in list → edit → close; validation errors (end before start, per-session without weekdays); cancelling a session.
- **Reuse:** `enterPin`, `OWNER_PIN`; selector style from `client-intake.spec.js`.

### Step 7: Enrollment backend (Layer 2)
- **Files:** Modify `functions/index.js`.
- **Add:** internal `enrollStudentInternal({classId, studentId, studentName, familyEmail, contactName, source, ownerId, startDate, feeTierOverride})` used by both the owner callable and (Step 13) the public path; plus `listEnrollments`, `getEnrollmentFamilySuggestions` (leads where `linkedStudentId == studentId` → emails; `customerRates/{studentId}.parentEmail`), `enrollStudent`, `dropEnrollment`, `promoteWaitlistedEnrollment`, `activateEnrollmentOverride` (requires non-empty reason; sets fee doc `waived` if unpaid), `setEnrollmentBilling`.
- **Concurrency note:** `enrollStudentInternal` runs a single transaction that (a) reads the class and counts `active`+`pending_payment` enrollments for capacity via `transaction.get(query)`, (b) reads the deterministic enrollment doc: if it is `active`/`pending_payment`/`waitlisted` it is returned unchanged (idempotent); if it is `dropped` it is **reinstated** in this same transaction (fresh `startDate`, `droppedOn: null`, status per capacity; `billedPeriods` untouched so nothing is billed twice) — except for `source: 'public'`, which never reinstates (staged as a request instead); (c) reads `registrationFees/{studentId}__{schoolYear(class.startDate)}` so a `paid`/`waived` fee yields `active` immediately, an `invoiced` or absent fee yields `pending_payment`, and billing-disabled yields `active`; (d) writes the enrollment. Two simultaneous enrollments for the last seat serialize on the transaction; the loser is waitlisted. `promoteWaitlistedEnrollment` re-checks capacity in its own transaction.
- **Reuse:** `findOrCreateStudentForLead` is *not* used by admin enrollment (the student already exists); it is used in Step 13. `normalizeFamilyEmail`, `isValidEmailFormat`.
- **Watch out:** Never write to `students`. Enrollment never throws because billing failed — it commits first, then calls `reconcileEnrollmentBilling` (Step 10) inside try/catch and logs. When `classBillingEnabled` is false the enrollment is created `active` with `billingEnabled: false`.

### Step 8: Enrollment frontend (Layer 2)
- **Files:** Create `src/services/enrollmentService.js`, `src/components/classes/ClassRosterModal.jsx`, `src/components/classes/EnrollStudentModal.jsx`; modify `AdminClassesTab.jsx` (roster entry point).
- **Reuse:** `StudentSelect.jsx` / `useStudentsData` (`useAdminData.js:78`) for the student picker; `MoreMenu` for row actions; `useConfirm` for drop; `usePrompt` for the override reason.
- **Watch out:** The same actions must be exposed only from the roster (single surface) — no second entry point to keep gating consistent. Show capacity and pending/waitlist badges; drop is confirmed with a message that invoiced amounts are not credited.

### Step 9: QuickBooks invoice client helpers
- **Files:** Modify `functions/index.js` (adjacent to the QuickBooks block, `:2734-3700`).
- **Add:** `quickbooksRequest(path, {method, body})` thin wrapper (adds auth header, `minorversion=65`, parses `Fault` into `{isValidation, isTransient, message}`); `ensureQuickbooksItem(kind)` (read cached id from `secureSettings.quickbooksItemIds`; else query by name; else create using the first Income account; on duplicate-name error re-query); `createQuickbooksInvoice({customerId, billEmail, lines, privateNote, requestId})` (service items via `SalesItemLineDetail` with Qty/UnitPrice, `AllowOnlineCreditCardPayment`/`AllowOnlineACHPayment` true); `sendQuickbooksInvoice(id, email)`; `getQuickbooksInvoiceLink(id)` (`?include=invoiceLink`); `getQuickbooksInvoiceBalances(ids)` (chunked `select Id, Balance, TotalAmt … where Id in (…)`).
- **Reuse:** `getValidQuickbooksAccessToken`, the URL shape from `createQuickbooksCustomer`, error-flagging approach (`error.isDuplicateName`).
- **Watch out:** Verify each Intuit endpoint/field against current Intuit docs while implementing (assumption flagged); do not modify `getValidQuickbooksAccessToken`. Treat 5xx/network as transient (leave `pending`), validation errors as terminal (`failed`).

### Step 10a: Billing records and registration-fee reconciliation
- **Files:** Modify `functions/index.js`.
- **Add:** `createInvoiceRecord(...)` — one transaction that creates the `invoices` doc together with the `registrationFees` doc (or the `billedPeriods` docs), skipping any key that already exists; `reconcileEnrollmentBilling(enrollmentId)` — idempotent "ensure the student's fee for `schoolYear(class.startDate)` exists/invoiced, and move the enrollment to `active` if the fee is `paid`/`waived`". Called from `enrollStudentInternal` (admin path, best-effort, never throws), from `processClassBillingQueue` (for every `pending_payment` enrollment lacking a fee doc) and from `resolveRegistrationRequest`.
- **Concurrency-safety note:** `reconcileEnrollmentBilling` and the queue job can both reach the same enrollment. Safety comes from the deterministic `registrationFees/{studentId}__{schoolYear}` doc and `billedPeriods/{periodKey}` docs created *inside the same transaction as the invoice doc*; the second caller's transaction reads them and writes nothing. A scheduler double-fire is a no-op.
- **Reuse:** `normalizeFamilyEmail`, `getFamilyRef`, `getAppTimezone`, claim-in-transaction style of `sendLeadWaiverReminders`.
- **Watch out:** Fee tier comes from the class override, else `defaultRegistrationFeeTier`; if the tier id no longer exists in settings the invoice is `failed` with a clear `lastError`, not silently priced at 0.

### Step 10b: QuickBooks invoice sync state machine
- **Files:** Modify `functions/index.js`.
- **Add:** `syncInvoiceToQuickbooks(invoiceId)` — claim (`syncing` + `claimedAt`, TTL 120s) → `ensureQuickbooksCustomerForFamily(email, family.contactName, family.contactPhone)` (**from the family doc, never request data**) → `createQuickbooksInvoice` (requestid `{invoiceId}-{syncGeneration}`) → persist ids → check `EmailStatus`/send → mark `sent`. Transitions use `nextInvoiceStatus`. `created` invoices older than 15 min are re-sent (after an `EmailStatus` check) up to 5 `sendAttempts`, then `failed` + staff alert email. `retryClassInvoice` on a `failed` invoice increments `syncGeneration`.
- **Reuse:** `ensureQuickbooksCustomerForFamily`, Step 9 helpers, `sendEmailViaResend`/`escapeHtml` for the failure alert.
- **Watch out:** Process families sequentially (refresh-token contention). Transient (5xx/network) → leave `pending`; validation fault → `failed`.

### Step 10c: Billing run, queue job, payment sync and callables
- **Files:** Modify `functions/index.js`.
- **Add:**
  - `runClassBillingInternal({dryRun, limit})` — loads billing-enabled `active` **and `dropped`-without-`billingSettledAt`** enrollments whose registration fee is `paid`/`waived`, computes due lines with `getDueLines`, groups by family, creates invoices, sets `billingSettledAt` on dropped enrollments with nothing left; processes at most `limit` invoices (default 40 for callables) and returns `{created, remaining}`.
  - `syncClassInvoicePaymentsInternal()` — balances for `created`/`sent` invoices; `paid` marks the invoice and fee doc and activates that student's `pending_payment` enrollments (query `enrollments(studentId, status)`); `TotalAmt == 0` or an id missing from QuickBooks (confirmed by an individual GET returning not-found) → `void` and fee `void`.
  - `processClassBillingQueue` (`onSchedule({schedule:'every 15 minutes', timeZone:'UTC', timeoutSeconds:300})`): reconcile pending registrations → sync pending/stale invoices → payment sync → send queued staff notification emails for `registrationRequests`/public enrollments (`staffNotifiedAt`). `runClassBillingDaily` (`onSchedule({schedule:'30 11 * * *', timeZone:'UTC', timeoutSeconds:540})`) runs `runClassBillingInternal` using "today" from `getAppTimezone`.
  - Owner callables: `runClassBillingNow({dryRun})` (`timeoutSeconds: 300`), `listClassInvoices`, `retryClassInvoice`, `resendClassInvoice`, `refreshClassInvoiceStatuses`.
- **Reuse:** `onSchedule` pattern (`:5518`), `getAppTimezone`, `getAuthorizedOwner`.
- **Watch out:** Pass raw class + enrollment into `getDueLines` — do not pre-compute amounts in handlers. `dryRun` performs no writes. Jobs no-op (log once) when `classBillingEnabled` is false or QuickBooks is disconnected. All emailed data goes through `escapeHtml`.

### Step 11: Invoicing frontend (Layer 3)
- **Files:** Create `src/services/classInvoicingService.js`, `src/components/invoices/AdminClassInvoicesTab.jsx`; modify `adminSections.js` (`{ id: 'class-invoices', label: 'Class Invoices', title: 'Class Invoices' }` after `classes`), `AdminPanel.jsx`.
- **Reuse:** `FilterChips`, `Badge`, `Notice`, `useConfirm` ("Run billing now" confirmation shows the dry-run totals first).
- **Watch out:** Show a persistent banner when `classBillingEnabled` is false or QuickBooks is disconnected, with a link to Settings, so an empty list is explained.

### Step 12: Layer-3 verification
- **Files:** Extend `functions/test/classBilling.test.js` and `e2e/tests/classes.spec.js`.
- **Covers:** unit tests for every timing combination, mid-month join proration, drop (including arrears tail after drop and flat/arrears not billed when dropped), cancelled sessions, DST boundary months, zero price, school-year boundary (fee year from class start), idempotent re-run (second `getDueLines` with billed keys returns none), `nextInvoiceStatus` transitions (including `created`→re-send and missing-in-QuickBooks→`void`), `buildQuickbooksInvoicePayload` (cents→dollars, `requestId` ≤ 50 chars, generation suffix), `recognizeStudentForFamily`; e2e for dry-run preview rendering and the disabled-billing banner. The Firestore claim/transaction code in `index.js` is *not* unit-tested; it is covered by review against the `ensureQuickbooksCustomerForFamily` pattern and by the manual first-live-invoice check.
- **Watch out:** Do not hit live QuickBooks from tests. The first live invoice is a documented manual step in the PR (single test family, then void in QuickBooks).

### Step 13: Public registration backend (Layer 4)
- **Files:** Modify `functions/index.js`.
- **Add:** generic `assertTotalCallsRateLimitAllowed(key, scope, opts)` / `recordTotalCallsAttempt(key, scope, opts)` modelled on the `createAccount` limiter (`:487-531`, which is left untouched); refactor `createLead` into `createLeadRecord(...)` (same writes/cleanup/Mailchimp sync, no behaviour change; used only by the owner-gated conversion); `listOpenClasses` (public; `id, name, description, subject, grade range, schedule text, dates, price text, isFull` for `open` classes only — no instructor id, no capacity numbers, no PII); `submitRegistration` (public); owner callables `listRegistrationRequests`, `resolveRegistrationRequest` (`approve` → `findOrCreateStudentForLead` + `enrollStudentInternal` + reconcile; `convert` → `createLeadRecord`; `dismiss`).
- **`submitRegistration` flow:** total-calls limiter (IP and normalized email) → validate/length-bound inputs (≤ 5 classes, name ≤ 100) → read `families/{email}` and the family's known student names (leads by `contactEmail`, `customerRates` by `parentEmail`) → **recognised** (family exists, name matches via `recognizeStudentForFamily`, enrollment not previously dropped): `enrollStudentInternal({source:'public', studentId})` per class → **otherwise**: write a `registrationRequests` doc (de-duplicated by email + student name + pending status) → return the uniform `{ ok: true }`. No QuickBooks, Resend or Mailchimp call occurs in this callable; `staffNotifiedAt: null` is picked up by `processClassBillingQueue`.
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
- Run `cd functions && npm test` (`node --test test/*.test.js`) — must pass
- Run `npx playwright test e2e/tests/classes.spec.js e2e/tests/admin-panel.spec.js` where the backend supports it
- Fix any issues and rerun until all pass

---

## Quality Criteria

- [ ] No new helper, utility, or component duplicates functionality that already exists — every item in the Reuse Inventory "Must Reuse" list is imported/called, not recreated (grep for new `fetch(` against Intuit outside the helper wrapper; no second token-refresh; no second email normalizer).
- [ ] Every new Firestore collection (`classes`, `enrollments` + `billedPeriods`, `registrationFees`, `invoices`, `registrationRequests`) has an explicit `allow read, write: if false` block in `firestore.rules`, and no client code reads/writes them directly (`grep -n "collection(db, '(classes|enrollments|invoices|registrationFees)'" src` returns nothing).
- [ ] Every money value in new code is an integer number of cents; dollars appear only at the QuickBooks request boundary and in UI formatting; no `parseFloat` result is stored.
- [ ] Zero-price classes: all amount checks use `!= null` / `=== 0` semantics (a free class creates no invoice lines and is not treated as "unpriced"); a `0` tier amount is valid.
- [ ] Idempotency: unit tests prove `getDueLines` with already-billed keys returns nothing, `nextInvoiceStatus` has no path that re-creates a QuickBooks invoice, and `buildQuickbooksInvoicePayload` always emits a `requestId` ≤ 50 chars; by review, `registrationFees` doc id is `{studentId}__{schoolYear}` and the fee/`billedPeriods` docs are written in the same transaction as the invoice doc (grep `runTransaction` blocks in `createInvoiceRecord`).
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
- [ ] `functions/classBilling.js` imports nothing from `firebase-*`, and `cd functions && npm test` (`node --test test/*.test.js`) passes covering every frequency × timing combination, proration, drop and arrears tail, cancelled dates, fee year from class start, and a DST-spanning month.
- [ ] Lifecycle completeness: no status value exists that no code path sets (`grep -rn "'completed'"` finds nothing); `dropped` is exited only via the reinstatement branch of `enrollStudentInternal`; a `paid`/`waived` fee activates a new enrollment without waiting for a payment event.
- [ ] Every scheduled/long-running function sets an explicit `timeoutSeconds` and a per-run cap, and a run killed mid-way leaves only `pending`/`syncing`-with-TTL invoices that the next run reclaims.
- [ ] `npm run lint` and `npm run build` pass; the new admin tabs and `/register` page render without horizontal scroll at 375px width (Playwright screenshot or viewport assertion).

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
- **F10** criteria not provable by planned tests → pure `nextInvoiceStatus`/`buildQuickbooksInvoicePayload` added and criteria reworded; Step 10 split into 10a/10b/10c.
- **F11** timeout budget → explicit `timeoutSeconds` and caps.
- **F12** redundant surface → `setClassStatus` folded into `updateClass`.

### Minor Notes from Challenger
- LIMITED_AXIS: Intuit `requestid` replay semantics (same id, changed body), the exact `send` behaviour and the Item/Income-account assumption could not be verified offline. Step 9 requires verifying each against current Intuit documentation during implementation; the `syncGeneration` suffix is the defensive design for the replay case.
- The weekly/biweekly frequency matrix was not challenged because it was explicitly requested by the user.
