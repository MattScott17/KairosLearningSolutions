// Keeps numbers and rules in one place. Each rule names something that must
// come from functions/shared, and the few files still allowed to do it their
// own way. `left` may only shrink: when a file is cleaned up, lower it here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const list = (dir) => readdirSync(root + dir, { withFileTypes: true }).flatMap((item) => {
  const path = `${dir}/${item.name}`;
  if (item.isDirectory()) return ['node_modules', 'test', 'shared'].includes(item.name) ? [] : list(path);
  return /\.(js|jsx|mjs)$/.test(item.name) ? [path] : [];
});
// Comments may talk about the old way.
const code = (path) => readFileSync(root + path, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '');
const files = [...list('src'), ...list('functions')].map((path) => ({ path, text: code(path) }));

const RULES = [
  { name: 'a time zone typed into the code', find: /['"]America\/\w+['"]/g, use: 'businessZone (shared/time-zone.mjs)' },
  { name: "the device's own time zone", find: /resolvedOptions\(\)\.timeZone/g, use: 'businessZone (shared/time-zone.mjs)' },
  { name: 'turning milliseconds into hours', find: /\/ ?(3600000|36e5)/g, use: 'entryHours (shared/hours.mjs)',
    left: { 'src/pages/Dashboard.jsx': 1 } }, // the running timer
  { name: 'rounding hours', find: /\broundHours\b|roundToNearest15|\* 4\) \/ 4/g, use: 'entryHours (shared/hours.mjs)' },
  { name: 'adding up hours', find: /[hH]ours \+= /g, use: 'summarizeHours (shared/payroll.mjs)' },
  { name: 'hours as text', find: /[hH]ours\)?\.toFixed\(/g, use: 'hoursText (shared/format.mjs)' },
  { name: 'dollars as text', find: /\$\{?[^\n]*\.toFixed\(2\)|[aA]mount\)?\.toFixed\(/g, use: 'formatUsd (shared/money.mjs)' },
  { name: 'hours times a rate', find: /[hH]ours \* \w*\.?rate|\* \w+\.rate\b/g, use: 'sessionCents (shared/tutoring-bill.mjs)' },
  { name: 'pay period default dates', find: /['"]2025-01-26['"]/g, use: 'DEFAULT_PAY_PERIOD_START (shared/pay-period.mjs)' },
  { name: 'the auto clock out rule in words', find: /12 hours or at|12-hour limit/g, use: 'AUTO_CLOCK_OUT_RULE (shared/hours.mjs)' },
  { name: "a date in the device's zone", find: /toLocale(Date|Time)String\(|from 'date-fns'/g, use: 'dayText or dateTimeText (shared/format.mjs)',
    left: { 'src/pages/ParentPortalSchedule.jsx': 3, 'src/pages/ClientIntake.jsx': 1 } }, // plain calendar days, and "3 hours ago"
  { name: 'turning 15:30 into 3:30 PM', find: /[hH](ours?|)\w* % 12\b|'PM'/g, use: 'clockTimeText (shared/format.mjs)' },
  { name: 'a list of day names', find: /['"](mon|monday)['"],\s*['"]tue|(mon|label: 'Mon'|: 'Monday')[^\n]*,\s*\{?[^\n]*(tue|: 'Tuesday')/gi, use: 'WEEKDAYS (shared/weekdays.mjs)',
    left: { 'src/services/websiteService.js': 1 } }, // which days are open by default
  { name: 'office phone, email, address or kiosk link', find: /500-2520|operations@|836 S|time-kiosk\.vercel/g, use: 'OFFICE, KIOSK_URL (shared/contact.mjs)' },
  { name: 'checking an email address', find: /@\]\+@|@\/\]\+@|\\S\+@/g, use: 'isEmail (shared/contact.mjs)' },
  { name: 'checking a PIN', find: /\^\\d\{4\}\$|\b[pP]in\.length [<=]+ \d|4-digit/g, use: 'isPin, PIN_LENGTH (shared/lists.mjs)' },
  { name: 'rooms and opening hours', find: /OPERATING_HOURS = |'room1'/g, use: 'shared/rooms.mjs',
    left: { 'src/components/rooms/FloorPlan.jsx': 1 } }, // where each room is drawn
  // What is left draws something a plain button can't be: a day, a room, a
  // time slot, a whole row, a menu line. The parent portal has its own look.
  { name: 'an email page of its own', find: /<html>|&lt;'\)/g, use: 'brandedEmailHtml, escapeHtml (shared/email-layout.mjs)' },
  { name: 'a PDF or spreadsheet of its own', find: /import\('jspdf'\)|replace\(\/"\/g/g, use: 'startPdf, toCsv (services/reports.js)',
    left: { 'src/services/reports.js': 2 } },
  { name: 'a raw error on the screen', find: /\b(err|error)\??\.message\b/g, use: 'errorText (services/callableErrors.js)', only: 'src/',
    left: {
      'src/components/ErrorScreen.jsx': 1, // tells an old version from a crash, never shown
      'src/pages/AddPaymentMethod.jsx': 1, // the card form's own words
      'src/pages/SignWaiver.jsx': 1, // tells "expired" from "already signed"
      'src/services/callableErrors.js': 1
    } },
  { name: 'the size of the screen', find: /inner(Width|Height)/g, use: 'useBreakpoint (hooks/useBreakpoint.js)',
    left: { 'src/hooks/useBreakpoint.js': 2 } },
  { name: 'words only a screen reader sees', find: /clip: 'rect/g, use: 'VisuallyHidden (components/ui)',
    left: { 'src/components/ui/VisuallyHidden.jsx': 1 } },
  { name: 'a hand made dollar box', find: />\s*\$\s*<\/span>/g, use: 'MoneyInput (components/ui)',
    left: { 'src/components/ui/MoneyInput.jsx': 1 } },
  { name: 'a hand made pill', find: /radius\.pill/g, use: 'Badge or CountPill (components/ui)',
    left: {
      'src/components/admin/SettingsTab.jsx': 1, // a subject with its remove button
      'src/components/classes/ClassRosterModal.jsx': 1, // the seats bar
      'src/components/ui/Badge.jsx': 1
    } },
  { name: 'a hand made button', find: /<button\b/g, use: 'Button, IconButton, ToggleButton or PinKeys (components/ui)',
    left: {
      'src/components/CalendarView.jsx': 1,
      'src/components/PaymentMethodFields.jsx': 1,
      'src/components/admin/AdminMobileNav.jsx': 2,
      'src/components/admin/AdminSidebar.jsx': 1,
      'src/components/admin/EmployeeEntriesCard.jsx': 3,
      'src/components/admin/MoreMenu.jsx': 1,
      'src/components/classes/ClassRosterModal.jsx': 1,
      'src/components/classes/ClassesPanel.jsx': 1,
      'src/components/dashboard/MobileBottomNav.jsx': 1,
      'src/components/dashboard/Sidebar.jsx': 1,
      'src/components/dashboard/StudentSelect.jsx': 1,
      'src/components/rooms/AdminRoomsTab.jsx': 2,
      'src/components/rooms/FloorPlan.jsx': 1,
      'src/components/rooms/RoomDetailModal.jsx': 1,
      'src/components/tutors/TutorAvailabilityEditor.jsx': 1,
      'src/components/ui/Button.jsx': 1,
      'src/components/ui/CollapsibleCard.jsx': 1,
      'src/components/ui/IconButton.jsx': 1,
      'src/components/ui/PinKeys.jsx': 3,
      'src/components/ui/ToggleButton.jsx': 1,
      'src/pages/ParentPortal.jsx': 6,
      'src/pages/ParentPortalSchedule.jsx': 5
    } },
  { name: 'a color typed into the code', find: /#(?:[0-9a-f]{6}|[0-9a-f]{3})\b(?!;)|rgb\(/gi, use: 'colors (shared/colors.mjs)' },
  { name: 'a text size, corner or shadow of its own', find: /(fontSize|borderRadius|boxShadow): [^,\n]*?['`][^'`,\n]*\d(px|%|em)/g, use: 'textSize, radius, shadow (styles/scale.js)', only: 'src/',
    left: { 'src/components/rooms/FloorPlan.jsx': 2, 'src/components/classes/ClassFormModal.jsx': 1 } }, // map labels that grow with the map, and a focus ring
  { name: 'grades', find: /'Pre-K'/g, use: 'GRADE_LEVELS (shared/lists.mjs)' }
];

for (const rule of RULES) {
  test(`only the shared files do this: ${rule.name}`, () => {
    const found = Object.fromEntries(files
      .filter(({ path }) => path.startsWith(rule.only || ''))
      .map(({ path, text }) => [path, (text.match(rule.find) || []).length])
      .filter(([, count]) => count > 0));
    assert.deepEqual(found, rule.left || {}, `Use ${rule.use}. If a listed count went down, lower it here.`);
  });
}
