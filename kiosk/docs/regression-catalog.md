# Regression catalog

Bugs that have already been fixed in timekiosk, and the automated test that
stops each one from coming back. Add a row whenever a bug is fixed. A fix
without a row here (or without a test) can quietly return in a rewrite.

All tests run against local emulators with the `demo-kairos` project id.
None of them can touch the real Firebase project.

## How to run

```bash
cd functions
npm test                    # unit tests, no emulator
npm run test:integration    # callables + class store/billing, Firestore emulator
npm run test:security       # firestore.rules + abuse tests, Firestore emulator
cd ..
npm run test:hours          # hours, pay periods, payroll CSV and PDF, no emulator
npm run test:e2e            # Playwright against the Firestore + Functions emulators
```

## Sign-in, sessions and accounts

| Fixed in | Bug | Guarded by |
|---|---|---|
| b23b59c | Raw device id stored on the public session doc, so anyone could replay it | `core.regression`: session stores only a hash |
| b23b59c | No server-side lockout on wrong PINs | `core.regression`: wrong PIN refused, lockout per network |
| b23b59c | Deactivated accounts could still sign in | `core.regression`: deactivated account cannot sign in |
| b23b59c | Clock in/out trusted a client-supplied employee id | `core.regression`: made-up device id refused |
| b23b59c | Clients could write `status: active` onto any session (full sign-in bypass) | `coreRules.security`: session hijack attempts |
| 8660127 | Creating an account with an existing name (legacy random-id owners) made a duplicate | `core.regression`: existing name refused |
| (createAccount comments) | Signing up again under a deactivated name undid the owner's deactivation | `core.regression`: deactivated name cannot be re-claimed |
| 102c06b, b459519 | Account creation not rate limited, then off by one (6th call got through) | `core.regression`: 5 allowed, 6th refused |
| (createAccount) | Taken-PIN error revealed whose PIN it was | `core.regression`: vague answer, nothing created |
| (userPrivate) | Staff emails on the public users doc | `core.regression` + `coreRules.security` |
| TT-15 | Second device sign-in left the first device able to act | `core.regression`: second device takes over |

## Time clock and payroll

| Fixed in | Bug | Guarded by |
|---|---|---|
| TT-07 | Clocking in twice | `core.regression` |
| 88ea25e, TT-09 | Double tap on clock in created two entries | `core.regression`: three parallel clock-ins, one entry |
| c5c2031, TT-08/25 | Double clock out / transaction ordering errors | `core.regression`: parallel clock-outs, one close |
| TT-03/04 | Blank clock-out notes wiped earlier notes | `core.regression` |
| babe3ec, TT-18 | Auto clock-out at 12 hours | `core.regression`: exact cutoff and hours |
| d873337, TT-19 | Auto clock-out at 11:59 PM | `core.regression`: exact cutoff and hours |
| 613d892 | Cutoff used the wrong timezone | `core.regression`: follows the business timezone setting |
| (getAutoClockOutDetails) | Clock-in after 11:59 PM got a clock-out before its clock-in | `core.regression`: last-minute clock-in |
| TT-22 | Auto clock-out re-closing or corrupting closed entries | `core.regression`: runs twice safely |
| TT-20 | "Already clocked in" after an auto clock-out | `core.regression` |
| TT-21 | App waited for the 5 minute job to show an auto clock-out | `core.regression`: checkAndAutoClockOut |
| f16d900 | Pay period from the browser's timezone / trusted from the client | `core.regression`: server-side pay period |
| (assertNoOverlappingEntry) | Overlapping manual entries double-paid hours | `core.regression` |
| (deleteTimeEntry) | Deleting an entry left no audit trail | `core.regression`: archived copy with reason |
| bdd039d | Anyone could edit pay rates and customer rates | `coreRules.security` |
| (timeEntries rules) | Anyone could fabricate or change paid hours | `coreRules.security` |

Every hours and pay figure is also checked against `test/hours-answer-sheet.json`,
a sheet of answers worked out by hand. The server (`hoursAndPay`) and the screens
(`test/hours-and-pay.test.js`, `e2e/tests/hours-and-pay.spec.js`) use the same
sheet, so the two copies of each rule cannot drift apart.

### Known hours and pay bugs (tracked as `todo` or `test.fail()` tests)

These fail today on purpose. When one is fixed, remove its `todo` or `test.fail()`
and move it to the table above.

| Bug | Test |
|---|---|
| With no timezone saved the kiosk uses New York, so Salinas shifts are cut off at 8:59 PM, and no screen can change it | `hoursAndPay` |
| An owner edit that crosses a live clock out saves the whole shift as 0 hours | `hoursAndPay` |
| An open clock in can be moved back over a finished shift, paying that time twice | `hoursAndPay` |
| Staff can clock in during time already on their timesheet, paying it twice | `hoursAndPay` |
| An edit can round a shift to 0 hours with no warning (a new entry refuses this) | `hoursAndPay` |
| Moving an entry to another pay period leaves its `payPeriodId` on the old one (totals use the clock in time, so they are still right) | `hoursAndPay` |
| A blank pay rate saves as $0, and part cents are kept | `hoursAndPay` |
| Moving the pay period start date hides every earlier period from Pay Period History | `test/hours-and-pay` |
| Payroll PDF and email dates use the device zone, a day early on a Salinas device with the New York default | `test/hours-and-pay` |
| Payroll shift times and the sidebar dates use the device zone, not the business zone | `e2e/hours-and-pay` |
| The calendar shows a 15 minute session as 0.3 hours | `e2e/hours-and-pay` |
| The employee's session count leaves out 0 hour shifts that Payroll counts | `e2e/hours-and-pay` |
| Estimated pay loses a cent on an exact half cent ($28.405 shows $28.40) | `e2e/hours-and-pay` |
| Teaching and admin shifts landing exactly on half a hundredth can lose 0.01 h (71 of the 43,201 lengths up to 12 hours) | `test/hours-and-pay` |

## Private data rules

| Fixed in | Bug | Guarded by |
|---|---|---|
| (pins rules) | Client could list every valid PIN | `coreRules.security` |
| (secureSettings) | Resend API key was publicly readable | `coreRules.security` |
| 3eb2d5f | Leads (family contact info) | `coreRules.security` |
| 2aa3890, 33fb2d9 | Waiver data (minor health info) | `coreRules.security` |
| (calendar rules) | Calendar events mirroring lead data | `coreRules.security` |
| (settings rules) | Anyone could redirect where waivers and leads are emailed | `coreRules.security` |
| (students rules) | Clients could flip the waiver badge or delete students | `coreRules.security` |
| (lock-down-students) | Anyone could read every child's name, and rename or archive a student (that name lands on QuickBooks invoices) | `coreRules.security`, `firestoreRules.security`, `moneySafety.security`, `students.callables` |
| 120ce76 | Families / QuickBooks references | `firestoreRules.security` (existing) |
| (parent logins) | Parent login index must stay private; a parent must only ever reach their own family | `coreRules.security`, `parentLogins` |
| (parent portal screen) | Sign-in link must work once; unknown emails get no family data; Pay opens the QuickBooks link in a new tab | `e2e/tests/parent-portal.spec.js` |
| (parent overview) | Portal overview must never show another family or internal fields, and only https pay links on unpaid invoices | `parentOverview` |

## What a family owes (parent portal and QuickBooks)

| Fixed in | Bug | Guarded by |
|---|---|---|
| (portal balance) | A partly paid invoice showed its full total as due | `parentOverview`, `classBillingEngine`: part payment; `parent-portal.spec.js` |
| (portal balance) | An invoice changed in QuickBooks showed our old total, not what the pay page charges | `parentOverview`: different total |
| (portal balance) | A waived registration fee still showed as due, with a Pay button | `parentOverview`: waived fee |
| (portal balance) | Old unpaid invoices dropped off the list after 24 newer ones, so the balance was too low | `parentOverview`: old unpaid invoice |

## Monthly class prices

| Fixed in | Rule | Guarded by |
|---|---|---|
| (part month) | A monthly class that starts or ends mid-month charges only for the classes held, for every student | `classBilling`: starts or ends mid-month; `billing.property`: totals |

## Classes, billing and registration

Already covered by the existing suites (`integration/`, `security/`,
`property/`, `stress/`, `unit/` and `e2e/tests/classes*.spec.js`), which were
written alongside the fix rounds from fe449f8 to 3faa734. No new tests added.

## Known open issues (tracked as `todo` tests)

These are real problems the security suite already found and marks as `todo`.
The student rename finding was fixed by the student lock-down and is now a normal test.
They pass the suite today but should be fixed:

1. A 200,000 character student name is copied onto enrollments without a limit. (New and renamed students are now capped at 60 characters per name part; names from leads and public sign-ups are not yet.)
2. The server approves an unknown-email request even though the UI hides Approve.
3. Hostile admin PIN / owner id strings cause a 500 instead of a clean error.
4. Six requests can lock a family's email out of registering for an hour.
5. If the platform ever drops `request.ip`, the spoofable `x-forwarded-for` becomes the rate limit key.
6. Objects and arrays in public form fields are stored as "[object Object]".
7. An email like `__a@b.co__` crashes `submitRegistration`.

## Buttons (2026-12-30 button by button pass)

Browser tests that press each button and then check what was saved:

| Screen | Test file |
|---|---|
| Clock in, clock out, switch, student picker, sidebar, phone bar | `dashboard-buttons.spec.js` |
| PIN pad, Create Account, calendar | `login-and-calendar-buttons.spec.js` |
| Payroll, Rates, Billing, Students, Accounts, Settings | `admin-buttons.spec.js` |
| Rooms, tutor availability, Company Schedule | `rooms-schedule-buttons.spec.js` |
| Leads and phone script | `lead-buttons.spec.js` |
| Classes and class sign-up | the `classes-*` specs |

Bugs it found and fixed:

| Bug | Guarded by |
|---|---|
| On a computer screen, Sign Out sat on top of Back to Clock In in Room Availability, so tapping Back signed you out | `dashboard-buttons`: every view opens, and each way back returns |
| Lead cards showed tour and session times as `2099-03-04T15:30` | `lead-buttons`: Schedule Tour, Log Alternate Payment |
| The wrong PIN message was not announced to screen readers | `login-and-calendar-buttons`: PIN pad |

Not pressed by a test, because each one needs a live outside service: Connect QuickBooks, Import families,
Sync payments, Enter Card by Phone, and the buttons that send email (waiver, payment link, confirm with tutor, reports).

## Known flaky or broken e2e tests

- `classes-exploratory.spec.js` "fee levels: add, validate, save..." failed once in a full run on 2026-12-17 and passed on retry when run alone. Not investigated yet.
- The first test of a run used to lose its PIN when Vite reloaded the page. `e2e/global-setup.js` now loads the app once before any test.
- "loginWithPin never became ready" means a Firestore emulator from an earlier run still holds port 8080. Stop it and run again.

## Not automated yet

Most UI and UX review rounds (accessibility, discard confirmations, button
labels, mobile layout) are checked only partly by the Playwright suite. If a
rebuild touches a screen, run `npm run test:e2e` and click through that
screen by hand.
