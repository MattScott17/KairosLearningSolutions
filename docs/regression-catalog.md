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
cd .. && npm run test:e2e   # Playwright against the Firestore + Functions emulators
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
| 120ce76 | Families / QuickBooks references | `firestoreRules.security` (existing) |

## Classes, billing and registration

Already covered by the existing suites (`integration/`, `security/`,
`property/`, `stress/`, `unit/` and `e2e/tests/classes*.spec.js`), which were
written alongside the fix rounds from fe449f8 to 3faa734. No new tests added.

## Known open issues (tracked as `todo` tests)

These are real problems the security suite already found and marks as `todo`.
They pass the suite today but should be fixed:

1. Anyone can rename or deactivate a student, and that name ends up on QuickBooks invoices. **Next PR.**
2. A 200,000 character student name is copied onto enrollments without a limit.
3. The server approves an unknown-email request even though the UI hides Approve.
4. Hostile admin PIN / owner id strings cause a 500 instead of a clean error.
5. Six requests can lock a family's email out of registering for an hour.
6. If the platform ever drops `request.ip`, the spoofable `x-forwarded-for` becomes the rate limit key.
7. Objects and arrays in public form fields are stored as "[object Object]".
8. An email like `__a@b.co__` crashes `submitRegistration`.

## Not automated yet

Most UI and UX review rounds (accessibility, discard confirmations, button
labels, mobile layout) are checked only partly by the Playwright suite. If a
rebuild touches a screen, run `npm run test:e2e` and click through that
screen by hand.
