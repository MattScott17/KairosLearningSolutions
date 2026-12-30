// Checks the hours, pay period and payroll report maths the kiosk screens use.
// Expected answers are worked out by hand (hours-answer-sheet.json) or by plain
// calendar arithmetic below, never by calling the code under test.
//
// Nothing here touches Firebase: the app is loaded in emulator mode and no
// request is ever made.
//
// A `todo` test is a known bug: it fails today and is listed in
// docs/regression-catalog.md. When it is fixed, remove the `todo`.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

process.env.VITE_USE_FIREBASE_EMULATOR = 'true';
const sheet = JSON.parse(readFileSync(new URL('./hours-answer-sheet.json', import.meta.url)));

const DAY = 86400000;
const SALINAS = 'America/Los_Angeles';
let vite;
let time;
let report;
let pdf;

before(async () => {
  vite = await createServer({
    root: fileURLToPath(new URL('..', import.meta.url)),
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    logLevel: 'error',
    optimizeDeps: { noDiscovery: true },
    // Load the browser build of the PDF library, as the app does.
    resolve: { alias: [{ find: /^jspdf$/, replacement: 'jspdf/dist/jspdf.es.min.js' }] },
    ssr: { noExternal: ['jspdf', 'jspdf-autotable'] }
  });
  time = await vite.ssrLoadModule('/src/services/timeEntriesService.js');
  report = await vite.ssrLoadModule('/src/services/emailService.js');
  pdf = await vite.ssrLoadModule('/src/services/resendService.js');
});
after(() => vite.close());

const rawHours = (shift) => (Date.parse(shift.out) - Date.parse(shift.in)) / 3600000;

// The calendar date in a zone, from the browser's own Intl (not luxon).
const dateIn = (ms, zone) => new Intl.DateTimeFormat('en-CA', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
}).format(ms);
// Whole-day arithmetic on dates only, so clock changes cannot matter.
const expectedStart = (dateStr, reference, length) => {
  const days = (Date.parse(dateStr) - Date.parse(reference)) / DAY;
  return new Date(Date.parse(reference) + Math.floor(days / length) * length * DAY).toISOString().slice(0, 10);
};

test('every shift on the answer sheet gets the right hours', () => {
  for (const shift of sheet.shifts) {
    assert.equal(time.roundHours(rawHours(shift), shift.type), shift.hours, `${shift.type}: ${shift.why}`);
  }
});

test('tutoring is right for every length from 0 to 12 hours, second by second', () => {
  for (let s = 0; s <= 43200; s += 1) {
    assert.equal(time.roundHours(s / 3600, 'tutoring'), Math.trunc(s / 900) / 4, `${s} seconds`);
  }
});

test('teaching and admin are right for every length from 0 to 12 hours, second by second', {
  todo: 'a shift that lands exactly on half a hundredth, like 1 h 0 min 18 s, can lose 0.01 h'
}, () => {
  const wrong = [];
  for (let s = 0; s <= 43200; s += 1) {
    // Nearest hundredth of an hour (36 s), halves up, in whole numbers.
    const expected = Math.floor((s + 18) / 36) / 100;
    if (time.roundHours(s / 3600, 'teaching') !== expected) wrong.push(s);
  }
  assert.equal(wrong.length, 0, `${wrong.length} of 43201 lengths are wrong, first at ${wrong[0]} seconds`);
});

test('pay period starts match the answer sheet', () => {
  for (const c of sheet.payPeriods) {
    assert.equal(time.getPayPeriodStart(new Date(c.at), '2025-01-26', 14, c.zone), c.start, c.why);
  }
});

test('the pay period is right at both ends of every day for two years', () => {
  for (const [zone, length] of [[SALINAS, 14], [SALINAS, 7], [SALINAS, 30], ['America/New_York', 14]]) {
    for (let ms = Date.parse('2025-01-20T00:00:00Z'); ms < Date.parse('2027-01-20T00:00:00Z'); ms += DAY) {
      // Midnight is 7 or 8 hours after UTC in Salinas, 4 or 5 in New York.
      for (const offset of [4, 5, 7, 8]) {
        for (const at of [ms + offset * 3600000 - 1000, ms + offset * 3600000]) {
          const expected = expectedStart(dateIn(at, zone), '2025-01-26', length);
          assert.equal(time.getPayPeriodStart(new Date(at), '2025-01-26', length, zone), expected,
            `${new Date(at).toISOString()} ${zone} ${length} days`);
        }
      }
    }
  }
});

test('the list of pay periods has no gap and no overlap, and today is in the newest one', () => {
  for (const length of [7, 14, 30]) {
    const periods = time.getAllPayPeriods('2025-01-26', length, SALINAS).reverse();
    assert.equal(periods[0].id, '2025-01-26');
    periods.forEach((period, i) => {
      assert.equal(dateIn(period.start, SALINAS), period.id);
      const next = new Date(Date.parse(period.id) + length * DAY).toISOString().slice(0, 10);
      assert.equal(dateIn(period.end, SALINAS), next);
      if (periods[i + 1]) assert.equal(period.end.getTime(), periods[i + 1].start.getTime());
    });
    const last = periods.at(-1);
    assert.ok(last.start <= new Date() && new Date() < last.end);
    const current = time.getCurrentPayPeriod('2025-01-26', length, SALINAS);
    assert.deepEqual(current, last);
  }
});

test('Pay Period History still lists older periods after the start date setting is changed', {
  todo: 'the list begins at the start date setting, so moving it to this month hides every earlier period'
}, () => {
  const today = dateIn(Date.now(), SALINAS);
  assert.ok(time.getAllPayPeriods(today, 14, SALINAS).length > 1);
});

test('the cutoff the screen counts down to matches the answer sheet', () => {
  for (const c of sheet.autoClockOuts) {
    const details = time.getAutoClockOutDetails(c.in, c.zone);
    assert.equal(details.autoClockOutTime.toISOString(), c.out, c.why);
    assert.equal(details.autoClockOutReason, c.reason, c.why);
  }
});

// --- payroll report, CSV and PDF ---------------------------------------------

const entry = (employeeId, employeeName, type, totalHours, extra = {}) => ({
  employeeId, employeeName, type, totalHours, clockIn: '2026-12-15T18:00:00.000Z', clockOut: '2026-12-15T20:00:00.000Z', ...extra
});
const entries = [
  entry('ana', 'Ana Ruiz', 'tutoring', 1.75, { studentName: 'Kid A' }),
  entry('ana', 'Ana Ruiz', 'tutoring', 0.5, { studentName: 'Kid B' }),
  entry('ana', 'Ana Ruiz', 'teaching', 0.33),
  entry('ana', 'Ana Ruiz', 'teaching', 0.33),
  entry('ana', 'Ana Ruiz', 'teaching', 0.33),
  entry('ana', 'Ana Ruiz', 'admin', 1.08),
  entry('ben', 'Ben Cole', 'teaching', 12, { isAutoClockOut: true }),
  // Two people with the same name stay two rows.
  entry('ben2', 'Ben Cole', 'admin', 0.1)
];
// By hand: Ana 2.25 + 0.99 + 1.08 = 4.32. Everyone: 4.32 + 12 + 0.10 = 16.42.
const expectedRows = [
  ['Ana Ruiz', '2.25', '0.99', '1.08', '4.32', 'No'],
  ['Ben Cole', '0.00', '12.00', '0.00', '12.00', 'YES - Needs Review'],
  ['Ben Cole', '0.00', '0.00', '0.10', '0.10', 'No']
];

const pdfText = async (period) => {
  const doc = await pdf.generatePayPeriodPDF(report.generatePayPeriodReport(entries), period);
  return [...doc.output().matchAll(/\((.*?)\) Tj/g)].map((m) => m[1]);
};
const decemberPeriod = (midnightHour) => ({
  start: new Date(`2026-12-13T0${midnightHour}:00:00Z`), end: new Date(`2026-12-27T0${midnightHour}:00:00Z`)
});

test('the CSV has the right hours per person', () => {
  const rows = report.generateCSV(entries).split('\n').slice(1).map((row) => row.slice(1, -1).split('","'));
  assert.deepEqual(rows, expectedRows);
});

test('the report behind the email has the same hours as the CSV', () => {
  const rows = Object.values(report.generatePayPeriodReport(entries)).map((d) => (
    [d.name, d.tutoringHours, d.teachingHours, d.adminHours, d.totalHours].map((v) => (typeof v === 'number' ? v.toFixed(2) : v))
  ));
  assert.deepEqual(rows, expectedRows.map((row) => row.slice(0, 5)));
});

test('the PDF shows the right totals and a row for each person', async () => {
  const text = await pdfText(decemberPeriod(8));
  assert.ok(text.includes('Total Hours \\(All Employees\\): 16.42 hours'), text.join('|'));
  assert.ok(text.includes('Total Tutoring Hours: 2.25 hours'));
  assert.ok(text.includes('Total Teaching Hours: 12.99 hours'));
  assert.ok(text.includes('Total Admin Hours: 1.18 hours'));
  for (const row of expectedRows) for (const value of row.slice(0, 5)) assert.ok(text.includes(value), value);
});

const withDeviceZone = async (zone, fn) => {
  const original = process.env.TZ;
  process.env.TZ = zone;
  try {
    return await fn();
  } finally {
    if (original === undefined) delete process.env.TZ; else process.env.TZ = original;
  }
};

test('the PDF shows the right pay period dates when the device and business zones match', () => (
  withDeviceZone(SALINAS, async () => {
    assert.ok((await pdfText(decemberPeriod(8))).includes('12/13/2026 - 12/26/2026'));
  })
));

test('the PDF shows the right pay period dates on a Salinas device with the New York default', {
  todo: 'the PDF and email use the device zone, so both dates come out a day early'
}, () => (
  withDeviceZone(SALINAS, async () => {
    const text = await pdfText(decemberPeriod(5));
    assert.ok(text.includes('12/13/2026 - 12/26/2026'), text.find((line) => / - /.test(line)));
  })
));
