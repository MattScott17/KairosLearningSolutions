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
| (VerifyEntryModal) | Confirming a shift the kiosk closed cleared the alert but left the full hours on it | `hours-and-pay`: the time someone types; `dashboard-buttons`: confirming a shift |
| f16d900 | Pay period from the browser's timezone / trusted from the client | `core.regression`: server-side pay period |
| (assertNoOverlappingEntry) | Overlapping manual entries double-paid hours | `core.regression` |
| (deleteTimeEntry) | Deleting an entry left no audit trail | `core.regression`: archived copy with reason |
| bdd039d | Anyone could edit pay rates and customer rates | `coreRules.security` |
| (timeEntries rules) | Anyone could fabricate or change paid hours | `coreRules.security` |
| Default zone was New York | Salinas shifts were cut off at 8:59 PM, and no screen could change the zone (now California, set in Settings) | `hoursAndPay`, `e2e/admin-buttons` |
| editTimeEntry | An owner edit that crossed a live clock out saved the shift as 0 hours | `hoursAndPay` |
| editTimeEntry | An open clock in could be moved back over a finished shift, paying that time twice | `hoursAndPay` |
| clockIn | Staff could clock in during time already on their timesheet, paying it twice | `hoursAndPay` |
| editTimeEntry | An edit could round a shift to 0 hours with no warning | `hoursAndPay` |
| editTimeEntry | Moving an entry to another pay period left its `payPeriodId` on the old one | `hoursAndPay` |
| parseBoundedRate | A blank pay rate saved as $0, and part cents were kept | `hoursAndPay` |
| payPeriodsFrom | Moving the pay period start date hid every earlier period from Pay Period History | `test/hours-and-pay` |
| periodText | Payroll PDF and email dates used the device zone, sometimes a day early | `test/hours-and-pay` |
| useBusinessZone | Payroll shift times and sidebar dates used the device zone, not the business zone | `e2e/hours-and-pay` |
| hoursText | The calendar showed a 15 minute session as 0.3 hours | `e2e/hours-and-pay` |
| summarizeHours | The employee's session count left out 0 hour shifts that Payroll counted | `e2e/hours-and-pay` |
| estimatedPayCents | Estimated pay lost a cent on an exact half cent | `e2e/hours-and-pay` |
| payHours | Shifts landing exactly on half a hundredth could lose 0.01 h | `test/hours-and-pay` |

Every hours and pay figure is also checked against `test/hours-answer-sheet.json`,
a sheet of answers worked out by hand. The server (`hoursAndPay`) and the screens
(`test/hours-and-pay.test.js`, `e2e/tests/hours-and-pay.spec.js`) use the same
sheet.

### One place for hours, pay periods, zones and pay

These rules live in `functions/shared/*.mjs`, and both the server and the screens
import them (`@shared/...` in the app). `test/shared-rules.test.js` fails when a file
starts doing its own version. Its lists of files not cleaned up yet may only shrink.

Tutoring entries hold two numbers: `totalHours` is what staff are paid (exact, to 0.01)
and `billedHours` is what the family is billed (15 minute steps, rounded down).
Entries saved before this have no `billedHours`, so their one number is used for both.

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

## Tutoring bill (Admin > Billing)

All of it is worked out in `functions/shared/tutoring-bill.mjs`, in whole cents.

| Fixed in | Bug | Guarded by |
|---|---|---|
| sessionCents | A session on an exact half cent was a cent low, and so was the total | `test/tutoring-bill`, `e2e/customer-billing` |
| updateCustomerRate | Saving only a parent email set the rate to $0 and hid "No rate set" | `hoursAndPay`, `e2e/customer-billing` |
| updateCustomerRate | A customer rate could have part cents | `hoursAndPay` |
| billingWeek | Only this week could be billed, so Sunday's sessions were gone on Monday | `e2e/customer-billing` |
| customerEmailService | The PDF and email listed sessions with no dollar amount | `e2e/customer-billing` |
| CustomerBilling | Data loading a second time wiped a rate being typed | `e2e/admin-buttons` |
| CustomerBilling | Canceling the rates window kept the typed rates | `e2e/customer-billing` |

## Dates, labels and lists

Day names, rooms, grades, subjects, work types, the PIN rule, the email check and the office's contact
details each live in one file in `functions/shared`. `test/shared-rules` fails if a file keeps its own copy.

| Fixed in | Bug | Guarded by |
|---|---|---|
| Schedule | The calendar drew events on the device's clock while the popup used business time | `e2e/rooms-schedule-buttons` |
| ClientIntake | "Pick this slot" worked out the next Tuesday on the device's clock | `test/labels-and-lists` |
| Accounts, Students, Leads, class history | Dates used the device's zone, so an evening could show as the next day | `test/shared-rules` |
| SignWaiver | The date a parent saw could differ from the date on the signed PDF | `test/shared-rules` |
| ParentPortal, RegisterForClass, EnrollStudentModal | Accepted email addresses the server then refused | `test/labels-and-lists` |

## Colors, buttons and forms

One list of colors (`functions/shared/colors.mjs`) feeds the screens, the style sheet, the emails and the
PDFs. Buttons, number pads, form boxes, dollar boxes, pills, number tiles and tables come from
`src/components/ui` and `src/styles/common.js`; text sizes, corners and shadows from `src/styles/scale.js`. `test/theme` checks the colors match and are readable;
`test/shared-rules` fails when a screen makes its own.

| Fixed in | Bug | Guarded by |
|---|---|---|
| Colors | Some small grey, orange and green text was too light to read | `test/theme` |
| CreateAccount | The PIN dots did not tell a screen reader how many digits were in | `test/shared-rules` |
| Form boxes | Boxes under 16px made an iPad or iPhone zoom in when tapped | `test/theme` |
| (tests only) | A component used without being imported blanks the screen, and lint did not notice | `kiosk/jsx-imported` in `eslint.config.js` |

## Who is asking, errors and reports

`requireOwner` and `requireStaff` in `functions/index.js` are the only two checks for staff functions.
Messages come from `src/services/callableErrors.js`, emails from `functions/shared/email-layout.mjs`, PDFs and
spreadsheets from `src/services/reports.js`.

| Fixed in | Bug | Guarded by |
|---|---|---|
| All staff functions | A new function could be shipped with no sign-in check | `functions/test/unit/access` |
| AddPaymentMethod | A parent never saw why a card was refused (expired link, too many tries), only "Something went wrong" | `test/errors` |
| About 35 screens | A dropped connection showed the bare word "internal" | `test/errors`, `test/shared-rules` |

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
1. Six requests can lock a family's email out of registering for an hour.
2. If the platform ever drops `request.ip`, the spoofable `x-forwarded-for` becomes the rate limit key.

(Approving an unknown email, objects in form fields, and the `__a@b.co__` crash were fixed in rounds two and three.)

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

Not proven by a test, because each one needs a live outside service: the QuickBooks card form (Enter Card by
Phone opens and closes, but no card is typed), Import families, Sync payments, and email arriving in a real inbox.

## Second round (2027-01-01): gaps, odd input, two people at once

| Bug | Guarded by |
|---|---|
| "renée muñoz" became "RenéE MuñOz" on a new account | `auth`: accents in a name are kept |
| Changing a card on file deleted the old card first, so a declined new card left the family with none, still marked on file | `family.callables`: changing a card |
| With QuickBooks not connected, sending a second card link waited 15 seconds | `everyday.callables`: resending a card link |
| Turning off the account of someone clocked in left the shift running until the automatic clock out | `everyday.callables`: turning an account off closes an open shift |
| Two owners turning each other off at once left no owner | `everyday.callables`: an owner cannot turn off their own account |
| Turning an account back on could make two active people with one name | `everyday.callables`: turning an account back on |
| A tour or session time that isn't a date was saved, and never reached the calendar | `everyday.callables`: a tour goes on the calendar, scheduling a first session |
| Fixing a lead's student name left the old name on the calendar | `everyday.callables`: fixing a lead's details |
| A calendar event could be saved with a blank title | `everyday.callables`: an event cannot be given a blank title |
| A room could be held for an event that had just been deleted, with nothing able to free it | `everyday.callables`: an event's room |
| Broken ids and very long names crashed functions instead of saying what was wrong | `oddInput.security`, `test/labels-and-lists` |

## Third round (2027-01-01): timesheets, no connection, random clicking

| Bug | Guarded by |
|---|---|
| Two saves of the same manual entry at once were both paid | `timesheet.edges` |
| An entry could be longer than a day, or tutoring with no student | `timesheet.edges` |
| An edit could write fields that are not hours | `timesheet.edges` |
| Deleting an entry while it was being clocked out left the person stuck | `timesheet.edges` |
| Two clock outs at once could both win (this was the 1 in 4 flake of "clocking out twice") | `core.regression`: clocking out twice |
| A sign-up form sent with objects saved "[object Object]" | `publicEndpoints.security` |
| A sign-up from an email not on file could be approved by the server | `publicEndpoints.security`, `classes-exploratory` |
| Room availability on the clock in screen stayed on yesterday after midnight | `left-open-and-offline` |
| Some text was too light to read | `theme.test.js` |

`robot.spec.js` clicks at random through the staff and owner screens and fails on any crash or broken number.

## Fourth round (2027-01-01): lost answers, second parents, renames

| Bug | Guarded by |
|---|---|
| Names with letters outside Western Europe were garbled on waivers and reports (Chinese, Japanese and Korean still are) | `pdfNames`, `customer-billing` |
| Two functions renewing the QuickBooks key at once said "needs to be reconnected" | `quickbooksConnection` |
| A family could be invoiced twice when QuickBooks saved an invoice and its answer was lost | `quickbooksLostReply` |
| A waived or changed fee was not flagged while QuickBooks might hold the old one | `quickbooksLostReply` |
| 50 families signing up for one class at once: some got an error | `stress/targeted` |
| Two owners could block the same room hours; a deleted block or repeating event came back overnight; one broken block stopped the nightly job | `roomsAndRepeats` |
| Edit Time Entry ignored a box that had been emptied | `admin-buttons`: an emptied box is pointed out |
| Two active students could share a name after a rename, add or reactivate | `students.callables` |
| A lost family that came back had its new booking canceled by the old clock | `leads.edges` |
| A second booking email could not be resent; a failed email undid Mark Lost; the office email showed a raw time; reminders had no signing link | `leads.edges` |
| A new lead was filed under a renamed student, so the waiver went on the wrong child | `leads.edges` |
| Turning a sign-up into a lead twice made two leads | `leads.edges` |
| A sign-up whose approval died half way was listed but could not be handled | `leads.edges` |
| Signing up again dropped every class after the fifth | `leads.edges`, `classStore.gaps` |
| The second parent's email was treated as a new family, with its own bill and card | `families.edges` |
| Sign-ups did not recognise a student by their new name, and offered students who had left | `families.edges` |
| A new person could not use a name somebody else had been renamed from | `families.edges` |

## Fifth round (2027-01-01): everybody pressing random things at once

`test/property/everyday.sim.test.js` has two owners and two tutors do random things at the same moment, then checks the
saved data. A failure prints its seed; run it again with `SIM_SEED`.

| Bug | Guarded by |
|---|---|
| A repeating event deleted while another owner was editing it came back; editing a deleted event looked saved | `roomsAndRepeats` |
| A tutor could not save hours after an owner took one of their subjects off the list | `timesheet.edges` |
| Typing an end time on a running shift left the tutor marked as clocked in | `timesheet.edges` |
| Typed hours that start in the future could be paid twice | `timesheet.edges` |
| A booking whose email failed was not on the calendar | `leads.edges` |
| Two people changing one lead at once left the calendar and the lead disagreeing | `leads.edges`, `everyday.sim` |
| Signing in while the account was being turned off stayed signed in | `timesheet.edges` |

## Sixth round (2027-01-01): class sign-up and billing with a shaky QuickBooks

`test/property/classes.sim.test.js` runs random school terms through the real functions while QuickBooks is slow, down,
refuses bills, or saves something and never answers. `robot.spec.js` also runs with bad internet now.

| Bug | Guarded by |
|---|---|
| One owner could dismiss a sign-up while another was turning it into a lead | `classStore.gaps`, `classes.sim` |
| A class the family added at the moment staff handled their sign-up was lost | `classStore.gaps` |
| A new QuickBooks customer whose answer got lost was made a second time after a name change | `quickbooksCustomers` |
| A parent who shares a name with another parent got stuck without a customer after a lost answer | `quickbooksCustomers` |
| A family already in QuickBooks was made again when the lookup failed | `quickbooksCustomers` |

## Pause while kiosk emails are off (2027-01-01)

| Rule | Guarded by |
|---|---|
| With `AUTOMATIC_WAIVER_STEPS` off, no reminder goes out and nobody is marked lost or canceled for an unsigned waiver | `waiverSteps` |
| Switched back on, every waiting family starts over: a full day, then their reminders, and only then lost or canceled | `waiverSteps` |

Not proven by a test: that QuickBooks itself finds the lost invoice by its note (`findInvoiceByNote`). The tests use a
stand-in. Random money runs: `npm run test:property` and `npm run test:stress` in `functions/` (slow, about 20 minutes).

## Ease of use (2027-01-01)

Each job was tried the way a first-time user would, on an iPad, a laptop and a phone. All are guarded by
`e2e/simple-to-use` unless noted.

| Problem | Now |
|---|---|
| On a full screen iPad or a laptop the bottom of the PIN pad and Create New Account were cut off | The keys size to the screen's height |
| Clocking out was two popups in a row; walking away after the first left you on the clock | One popup, notes optional (`clock-in-out`, `dashboard-buttons`) |
| Someone who forgot to clock out could not clock in again until an owner typed a PIN | Do This Later. The shift stays flagged for the owner, and they are asked again next time |
| A tutor with back to back students had to clock out and start over | Next Student |
| On a phone the bottom bar covered the buttons of a popup | The bar sits under popups |
| Unsaved changes to My Availability and the Website tab were lost without a word | It asks first |
| The student picker showed four names and hid the rest in a small scroll box | The whole list shows, in two columns |
| "No rate set" gave no way to set one | Set rate, on that student's bill (`customer-billing`) |

## Data loss (2027-01-02)

Looked for work that disappears without anybody being told. Server side in `dataLoss` (`functions/test/integration`),
screens in `e2e/data-loss`.

| Bug | Now |
|---|---|
| Two people saving the same form: the second save put old values back (pay rates, family rates, leads, settings, website, classes) | Boxes nobody touched keep the newer value. The same box changed twice is refused and says so (`shared/merge-edits.mjs`) |
| A deleted time entry could not be brought back | Deleted Entries on the Hours tab, Put Back (`restoreTimeEntry`) |
| Notes typed while a shift ended elsewhere were thrown away, or turned up in the next shift | Saved with the shift they were typed for |
| Changing or deleting an event could free a room hour that somebody else had booked since | Only its own hours are freed |
| Signing a waiver again replaced the first signed paper and the old phone number | Earlier ones are kept (`studentWaivers.previous`, `previousContactPhone`) |
| Clocking out and back in at the same moment could leave two shifts overlapping by a blink, which then blocks fixing either one | The new shift starts where the old one ended (`dataLoss`, `everyday.sim`) |
| A new version going live left open screens blank | They reload, or show a Reload button (`ErrorScreen`) |
| Closing the tab dropped typed notes, rates, settings and class forms | The browser asks first (`useWarnOnClose`) |

Forms send `seen`, what they showed when opened. A screen from before this change doesn't, and saves as it always did.
Not covered: deleted calendar events have no undo, and the database itself can only be brought back if Firestore backups
are on (they were off on 2027-01-02).

## Known flaky or broken e2e tests

- `classes-exploratory.spec.js` "fee levels: add, validate, save..." failed once in a full run on 2026-12-17 and passed on retry when run alone. Not investigated yet.
- The first test of a run used to lose its PIN when Vite reloaded the page. `e2e/global-setup.js` now loads the app once before any test.
- "loginWithPin never became ready" means a Firestore emulator from an earlier run still holds port 8080. Stop it and run again.

## Not automated yet

Most UI and UX review rounds (accessibility, discard confirmations, button
labels, mobile layout) are checked only partly by the Playwright suite. If a
rebuild touches a screen, run `npm run test:e2e` and click through that
screen by hand.
