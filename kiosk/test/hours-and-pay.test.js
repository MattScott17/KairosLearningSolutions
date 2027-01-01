// Checks the hours, pay period and payroll report maths the kiosk screens use.
// Expected answers are worked out by hand (hours-answer-sheet.json) or by plain
// calendar arithmetic below, never by calling the code under test.
//
// Nothing here touches Firebase: the app is loaded in emulator mode and no
// request is ever made.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';
import { createServer } from 'vite';
import { autoClockOut, billedHours, billedHoursOf, entryHours, leftAt, payHours } from '../functions/shared/hours.mjs';
import { payPeriodAt, payPeriodsUntil } from '../functions/shared/pay-period.mjs';
import { estimatedPayCents, summarizeByEmployee, summarizeHours } from '../functions/shared/payroll.mjs';
import { businessZone } from '../functions/shared/time-zone.mjs';

process.env.VITE_USE_FIREBASE_EMULATOR = 'true';
const sheet = JSON.parse(readFileSync(new URL('./hours-answer-sheet.json', import.meta.url)));

const DAY = 86400000;
const SALINAS = 'America/Los_Angeles';
let vite;
let report;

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
  // The browser gets the report's font from the app; here it comes off the disk.
  globalThis.fetch = async (url) => new Response(readFileSync(new URL(`..${String(url).split('?')[0]}`, import.meta.url)));
  report = await vite.ssrLoadModule('/src/services/payReport.js');
});
const realFetch = globalThis.fetch;
after(() => {
  globalThis.fetch = realFetch;
  return vite.close();
});

const settings = (zone, start = '2025-01-26', length = 14) => ({ timezone: zone, payPeriodStartDate: start, payPeriodLengthDays: length });

// The calendar date in a zone, from the browser's own Intl (not luxon).
const dateIn = (ms, zone) => new Intl.DateTimeFormat('en-CA', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit'
}).format(ms);
// Whole-day arithmetic on dates only, so clock changes cannot matter.
const expectedStart = (dateStr, reference, length) => {
  const days = (Date.parse(dateStr) - Date.parse(reference)) / DAY;
  return new Date(Date.parse(reference) + Math.floor(days / length) * length * DAY).toISOString().slice(0, 10);
};

test('every shift on the answer sheet gets the right pay and billed hours', () => {
  for (const shift of sheet.shifts) {
    assert.deepEqual(entryHours(shift.in, shift.out, shift.type),
      { totalHours: shift.hours, billedHours: shift.billed ?? null }, `${shift.type}: ${shift.why}`);
  }
});

test('pay and billing are right for every length from 0 to 12 hours, second by second', () => {
  for (let s = 0; s <= 43200; s += 1) {
    // Pay: nearest hundredth of an hour (36 s), halves up. Billing: whole quarters.
    assert.equal(payHours(0, new Date(s * 1000)), Math.floor((s + 18) / 36) / 100, `pay, ${s} seconds`);
    assert.equal(billedHours(0, new Date(s * 1000)), Math.trunc(s / 900) / 4, `billed, ${s} seconds`);
  }
});

test('an old entry with one number bills that number, and only tutoring is billed', () => {
  assert.equal(billedHoursOf({ type: 'tutoring', totalHours: 1.75 }), 1.75);
  assert.equal(billedHoursOf({ type: 'tutoring', totalHours: 0.17, billedHours: 0 }), 0);
  assert.equal(billedHoursOf({ type: 'teaching', totalHours: 2 }), 0);
});

test('the business zone is the saved one, and California when none is saved', () => {
  assert.equal(businessZone({ timezone: 'America/New_York' }), 'America/New_York');
  for (const none of [undefined, null, {}, { timezone: '' }, { timezone: 'Mars/Base' }]) assert.equal(businessZone(none), SALINAS);
});

test('pay period starts match the answer sheet', () => {
  for (const c of sheet.payPeriods) {
    assert.equal(payPeriodAt(c.at, settings(c.zone)).id, c.start, c.why);
  }
});

test('the pay period is right at both ends of every day for two years', () => {
  for (const [zone, length] of [[SALINAS, 14], [SALINAS, 7], [SALINAS, 30], ['America/New_York', 14]]) {
    for (let ms = Date.parse('2025-01-20T00:00:00Z'); ms < Date.parse('2027-01-20T00:00:00Z'); ms += DAY) {
      // Midnight is 7 or 8 hours after UTC in Salinas, 4 or 5 in New York.
      for (const offset of [4, 5, 7, 8]) {
        for (const at of [ms + offset * 3600000 - 1000, ms + offset * 3600000]) {
          const expected = expectedStart(dateIn(at, zone), '2025-01-26', length);
          assert.equal(payPeriodAt(at, settings(zone, '2025-01-26', length)).id, expected,
            `${new Date(at).toISOString()} ${zone} ${length} days`);
        }
      }
    }
  }
});

test('the list of pay periods has no gap and no overlap, and today is in the newest one', () => {
  for (const length of [7, 14, 30]) {
    const periods = payPeriodsUntil(new Date(), settings(SALINAS, '2025-01-26', length)).reverse();
    assert.equal(periods[0].id, '2025-01-26');
    periods.forEach((period, i) => {
      assert.equal(dateIn(period.start, SALINAS), period.id);
      const next = new Date(Date.parse(period.id) + length * DAY).toISOString().slice(0, 10);
      assert.equal(dateIn(period.end, SALINAS), next);
      assert.equal(period.lastDay, dateIn(period.end - 1000, SALINAS));
      if (periods[i + 1]) assert.equal(period.end.getTime(), periods[i + 1].start.getTime());
    });
    const last = periods.at(-1);
    assert.ok(last.start <= new Date() && new Date() < last.end);
    const current = payPeriodAt(new Date(), settings(SALINAS, '2025-01-26', length));
    assert.deepEqual(current, last);
  }
});

test('Pay Period History still lists older periods after the start date setting is changed', () => {
  const today = dateIn(Date.now(), SALINAS);
  const periods = payPeriodsUntil(new Date(), settings(SALINAS, today));
  assert.equal(periods[0].id, today);
  assert.ok(periods.at(-1).id <= '2025-01-26');
});

test('the cutoff the screen counts down to matches the answer sheet', () => {
  for (const c of sheet.autoClockOuts) {
    const end = autoClockOut(c.in, c.zone);
    assert.equal(end.at.toISOString(), c.out, c.why);
    assert.equal(end.reason, c.reason, c.why);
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

// Reads the words back out of the finished file, the way a PDF reader does:
// each font's own table says which letter each character number stands for.
const pdfText = async (period) => {
  const file = (await report.payReportPdf(entries, period)).output();
  const objects = new Map([...file.matchAll(/(\d+) 0 obj([\s\S]*?)endobj/g)].map(([, id, body]) => {
    const stream = body.match(/stream\r?\n([\s\S]*?)\r?\nendstream/);
    if (!stream) return [id, body];
    const bytes = Buffer.from(stream[1], 'latin1');
    return [id, body.includes('FlateDecode') ? body.slice(0, stream.index) + inflateSync(bytes).toString('latin1') : body];
  }));
  const all = [...objects.values()].join('\n');
  const fonts = new Map();
  for (const [, name, id] of all.matchAll(/\/(F\d+) (\d+) 0 R/g)) {
    const table = objects.get(objects.get(id)?.match(/\/ToUnicode (\d+) 0 R/)?.[1]);
    if (!table) continue;
    fonts.set(name, new Map([...table.matchAll(/<([0-9a-f]{4})><([0-9a-f]{4})>/gi)]
      .map(([, glyph, letter]) => [glyph.toLowerCase(), String.fromCharCode(parseInt(letter, 16))])));
  }
  let font;
  const lines = [];
  for (const [, name, hex] of all.matchAll(/\/(F\d+) [\d.]+ Tf|<([0-9a-f]+)> Tj/gi)) {
    if (name) font = fonts.get(name);
    else lines.push(hex.match(/.{4}/g).map((glyph) => font?.get(glyph.toLowerCase()) ?? '?').join(''));
  }
  return lines;
};
const decemberPeriod = (zone) => payPeriodAt('2026-12-15T18:00:00Z', settings(zone));

test('the CSV has the right hours per person', () => {
  const rows = report.payReportCsv(entries).split('\n').slice(1).map((row) => row.slice(1, -1).split('","'));
  assert.deepEqual(rows, expectedRows);
});

test('the report behind the email has the same hours as the CSV', () => {
  const rows = summarizeByEmployee(entries).map((d) => (
    [d.name, d.tutoringHours, d.teachingHours, d.adminHours, d.totalHours].map((v) => (typeof v === 'number' ? v.toFixed(2) : v))
  ));
  assert.deepEqual(rows, expectedRows.map((row) => row.slice(0, 5)));
});

test('the PDF shows the right totals and a row for each person', async () => {
  const text = await pdfText(decemberPeriod(SALINAS));
  assert.ok(text.includes('Total Hours (All Employees): 16.42 hours'), text.join('|'));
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
    assert.ok((await pdfText(decemberPeriod(SALINAS))).includes('12/13/2026 - 12/26/2026'));
  })
));

test('the PDF shows the right pay period dates on a Salinas device with the New York setting', () => (
  withDeviceZone(SALINAS, async () => {
    const text = await pdfText(decemberPeriod('America/New_York'));
    assert.ok(text.includes('12/13/2026 - 12/26/2026'), text.find((line) => / - /.test(line)));
  })
));

test('estimated pay is exact to the cent, with an exact half cent rounded up', () => {
  const pay = (hours, rates) => estimatedPayCents({ tutoringHours: 0, teachingHours: 0, adminHours: 0, ...hours }, rates);
  // 1.15 x 24.70 = 28.405
  assert.equal(pay({ teachingHours: 1.15 }, { teachingRate: 24.7 }), 2841);
  // 2.50 x 22.50 + 0.99 x 24.70 + 1.08 x 18.25 = 100.413
  assert.equal(pay({ tutoringHours: 2.5, teachingHours: 0.99, adminHours: 1.08 }, { tutoringRate: 22.5, teachingRate: 24.7, adminRate: 18.25 }), 10041);
  assert.equal(pay({ adminHours: 5 }, null), 0);
  assert.equal(pay({ adminHours: 5 }, { adminRate: -10 }), 0);
});

test('totals do not drift: 1,000 entries of 0.1 hours are exactly 100', () => {
  const many = Array.from({ length: 1000 }, () => entry('ana', 'Ana', 'admin', 0.1));
  assert.equal(summarizeHours(many).totalHours, 100);
});

test('the time someone types for a shift the kiosk closed', () => {
  // 8:15:20 AM to the 12 hour limit, Salinas winter time (UTC-8).
  const day = { clockIn: '2026-12-15T16:15:20.000Z', clockOut: '2026-12-16T04:15:20.000Z' };
  assert.equal(leftAt(day, '15:30', SALINAS), '2026-12-15T23:30:00.000Z');
  assert.equal(leftAt(day, '20:15', SALINAS), day.clockOut, 'the same minute keeps the saved time');
  for (const time of ['', '08:15', '07:00', '20:16', '23:00']) assert.equal(leftAt(day, time, SALINAS), null, time);
  // In at 11:59:30 PM, closed at 11:59 PM the next night: 1 AM is the next day.
  const late = { clockIn: '2026-12-16T07:59:30.000Z', clockOut: '2026-12-17T07:59:00.000Z' };
  assert.equal(leftAt(late, '01:00', SALINAS), '2026-12-16T09:00:00.000Z');
  assert.equal(leftAt({ clockIn: day.clockIn, clockOut: null }, '15:30', SALINAS), null);
});
