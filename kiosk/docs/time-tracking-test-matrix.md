# Time Tracking Test Matrix

Use this matrix to verify the kiosk time-tracking flow after any change to sign-in, clock-in, clock-out, session sync, or scheduled auto clock-out behavior.

## Scope

Covered flows:
- PIN sign-in and sign-out
- Clock in
- Clock out
- Type switching
- Auto clock-out
- Cross-device session behavior
- Retry and duplicate-tap behavior

Out of scope:
- Payroll calculations beyond confirming hours are saved
- Admin editing workflows
- Room booking flows

## Test Data

Suggested accounts:
- `employee_standard`: active employee account
- `employee_second_device`: same employee signed in on another browser/device
- `admin_owner`: owner account for admin-only checks

Suggested setup:
- One tutoring student available
- Known app timezone configured
- Ability to open the same account on two devices or browsers

## Matrix

| ID | Scenario | Preconditions | Steps | Expected Result |
|---|---|---|---|---|
| TT-01 | Standard clock in | User signed in, no active entry | Tap `Teaching`, `Admin`, or select tutoring student | New open time entry is created, session doc stores `activeEntryId`, dashboard shows active session |
| TT-02 | Standard clock out | User has active entry | Tap `Clock Out`, optionally add notes, confirm | Entry gets `clockOut`, `totalHours`, `clockOutReason`, session clears `activeEntryId`, user sees no active session |
| TT-03 | Clock out with empty notes | User has active entry | Tap `Clock Out`, choose `Skip` | Clock-out succeeds without notes, no validation error |
| TT-04 | Clock out with notes | User has active entry | Tap `Clock Out`, enter notes, submit | Notes are saved on the entry and clock-out succeeds |
| TT-05 | Tutoring clock in | User signed in, no active entry, student exists | Choose `Tutoring`, pick student | Open entry includes `type=tutoring`, student id/name, correct pay period id |
| TT-06 | Non-tutoring clock in | User signed in, no active entry | Choose `Teaching` or `Admin` | Open entry is created immediately without student selection |
| TT-07 | Prevent double clock in | User already has active entry | Try to clock in again | App blocks second clock-in and shows clear error |
| TT-08 | Prevent duplicate tap on clock out | User has active entry | Tap `Clock Out` twice quickly | Only one closed entry is saved, no duplicate writes, no transaction error |
| TT-09 | Prevent duplicate tap on clock in | User signed in, no active entry | Tap a clock-in action twice quickly | Only one open entry is created |
| TT-10 | Switch tutoring to teaching/admin | Active tutoring entry | Switch type, submit or skip notes | Current entry closes once, new entry opens once with new type |
| TT-11 | Switch teaching/admin to tutoring | Active non-tutoring entry | Switch to tutoring, submit or skip notes, select student | Current entry closes once, student picker opens, tutoring entry starts once |
| TT-12 | Switch teaching to admin | Active teaching entry | Switch to admin | Old entry closes, new admin entry opens, no overlap |
| TT-13 | Logout without clocking out | User signed in with active entry | Wait for kiosk auto sign-out or sign out manually if allowed | User returns to PIN page, time entry stays active until explicit or automatic clock-out |
| TT-14 | Restore session on refresh | User signed in on one device | Refresh page | Session restores correctly, same active entry remains visible |
| TT-15 | Second device sign-in | User signed in on device A | Sign into same account on device B | Device A is forced back to PIN page, device B becomes active session owner, active time entry remains intact |
| TT-16 | Clock out after second device sign-in | Active entry exists, same user now active on device B | Clock out from active device | Clock-out succeeds and session clears correctly |
| TT-17 | Manual clock out after long-running session | Active entry older than several hours but before cutoff | Clock out normally | Hours calculate correctly and session clears |
| TT-18 | Auto clock-out at 12-hour limit | Active entry crosses 12-hour limit before local end of day | Trigger scheduled job or wait past cutoff | Entry auto-closes once, `isAutoClockOut=true`, reason reflects `twelve_hour_limit`, session clears |
| TT-19 | Auto clock-out at end-of-day cutoff | Active entry spans local midnight cutoff case | Trigger scheduled job or wait past cutoff | Entry auto-closes once, reason reflects end-of-day cutoff, session clears |
| TT-20 | Re-clock in after auto clock-out | User was auto-clocked out | Attempt new clock-in | New clock-in succeeds immediately, old entry stays closed, no false “already clocked in” error |
| TT-21 | Open app when active entry already auto-closed | User had active entry that server auto-closed while kiosk idle | Return to dashboard | App shows closed/auto-clocked-out state instead of treating it as still active |
| TT-22 | Scheduled auto clock-out transaction safety | Active entry due for auto clock-out and session points to that entry | Run scheduled function | No Firestore transaction-ordering error, entry closes and session clears |
| TT-23 | Missing session doc during clock out | Entry exists but session doc is absent | Clock out | Clock-out still succeeds, entry closes, no crash |
| TT-24 | Missing session doc during clock in | User has no session doc yet | Clock in | Clock-in creates entry and writes session state cleanly |
| TT-25 | Clock out already-closed entry retry | Entry already closed from earlier request | Retry clock-out request | App returns existing closed state and does not corrupt data |
| TT-26 | Network retry during clock out | Simulate flaky network during manual clock out | Retry request after reconnect | Final stored state has one closed entry and cleared session |
| TT-27 | Network retry during clock in | Simulate flaky network during clock in | Retry request after reconnect | Final stored state has one open entry, not duplicates |
| TT-28 | Browser tab reopened after logout | User signed out to PIN page | Reopen or revisit app | User remains signed out unless session is still valid for that device |

## High-Risk Regression Set

Run these first after any time-tracking code change:
- `TT-01` Standard clock in
- `TT-02` Standard clock out
- `TT-08` Prevent duplicate tap on clock out
- `TT-09` Prevent duplicate tap on clock in
- `TT-10` Switch tutoring to teaching/admin
- `TT-15` Second device sign-in
- `TT-18` Auto clock-out at 12-hour limit
- `TT-19` Auto clock-out at end-of-day cutoff
- `TT-20` Re-clock in after auto clock-out
- `TT-22` Scheduled auto clock-out transaction safety

## Pass / Fail Checklist

Mark each case with:
- `Pass`
- `Fail`
- `Blocked`
- `Not Run`

For failed cases, capture:
- Test case ID
- Exact timestamp
- Account used
- Device/browser used
- Screenshot if UI-visible
- Firestore document ids involved
- Console or function log error text

## Notes

Known areas worth extra attention:
- Firestore transactions must perform all reads before writes
- Session state and time entry state must stay in sync across devices
- Auto clock-out can be triggered both from the client flow and the scheduled backend job
