// The 2026 to 2027 school calendar, copied from Jackie's PDF (public/files/...).
// Update this list each year: the Contact page calendar, the phone list and the
// APEX question about breaks are all built from it.

export type CalendarKind = "first" | "last" | "holiday" | "break" | "program";

export type CalendarEvent = {
  /** First day, YYYY-MM-DD. */
  start: string;
  /** Last day for a range, YYYY-MM-DD. Leave out for a single day. */
  end?: string;
  label: string;
  kind: CalendarKind;
};

export const schoolYear = {
  label: "2026 to 2027",
  /** First month shown, YYYY-MM. Twelve months are shown from here. */
  firstMonth: "2026-08",
  pdf: "/files/kairos-2026-2027-school-calendar.pdf",
};

export const calendarEvents: CalendarEvent[] = [
  { start: "2026-08-05", label: "First day of APEX and homeschool", kind: "first" },
  { start: "2026-08-05", end: "2026-08-31", label: "Special August programming", kind: "program" },
  { start: "2026-09-01", label: "First day of classes", kind: "first" },
  { start: "2026-09-07", label: "Labor Day", kind: "holiday" },
  { start: "2026-10-12", label: "National holiday", kind: "holiday" },
  { start: "2026-11-11", label: "Veterans Day", kind: "holiday" },
  { start: "2026-11-23", end: "2026-11-27", label: "Thanksgiving break", kind: "holiday" },
  { start: "2026-12-18", end: "2027-01-04", label: "Winter break", kind: "break" },
  { start: "2027-01-18", label: "Martin Luther King Jr. Day", kind: "holiday" },
  { start: "2027-02-15", label: "Presidents' Day", kind: "holiday" },
  { start: "2027-03-22", end: "2027-03-26", label: "Spring break", kind: "break" },
  { start: "2027-03-29", label: "Easter Monday", kind: "holiday" },
  { start: "2027-05-27", label: "Last day of school", kind: "last" },
  { start: "2027-05-31", label: "Memorial Day", kind: "holiday" },
  { start: "2027-07-19", end: "2027-07-30", label: "Back-to-school bootcamp", kind: "program" },
];

export const calendarLegend: { kind: CalendarKind; label: string }[] = [
  { kind: "first", label: "First day" },
  { kind: "holiday", label: "Closed for a holiday" },
  { kind: "break", label: "Winter or spring break" },
  { kind: "last", label: "Last day of school" },
  { kind: "program", label: "August programming and bootcamp" },
];

// When two events share a day, the higher one wins the color.
const priority: Record<CalendarKind, number> = { first: 5, last: 4, holiday: 3, break: 2, program: 1 };

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** Dates are handled as plain calendar days in UTC so the server's time zone never shifts them. */
function parse(d: string) {
  const [y, m, day] = d.split("-").map(Number);
  return Date.UTC(y, m - 1, day);
}

export function eventsOn(day: number): CalendarEvent[] {
  return calendarEvents.filter((e) => day >= parse(e.start) && day <= parse(e.end ?? e.start));
}

export function kindOn(day: number): CalendarKind | null {
  const evs = eventsOn(day);
  if (!evs.length) return null;
  return evs.reduce((a, b) => (priority[b.kind] > priority[a.kind] ? b : a)).kind;
}

export type MonthGrid = {
  key: string;
  name: string;
  year: number;
  /** Weekdays only, Monday to Friday. null pads the first week. */
  days: ({ date: number; day: number } | null)[];
};

/** Twelve Monday-to-Friday month grids starting at schoolYear.firstMonth. */
export function monthGrids(): MonthGrid[] {
  const [y0, m0] = schoolYear.firstMonth.split("-").map(Number);
  return Array.from({ length: 12 }, (_, i) => {
    const year = y0 + Math.floor((m0 - 1 + i) / 12);
    const month = (m0 - 1 + i) % 12;
    const days: MonthGrid["days"] = [];
    const count = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    for (let d = 1; d <= count; d++) {
      const t = Date.UTC(year, month, d);
      const wd = new Date(t).getUTCDay(); // 0 Sun ... 6 Sat
      if (wd === 0 || wd === 6) continue;
      if (!days.length) for (let pad = 1; pad < wd; pad++) days.push(null);
      days.push({ date: t, day: d });
    }
    return { key: `${year}-${month + 1}`, name: MONTHS[month], year, days };
  });
}

/** "August 5" or "December 18 to January 4". */
export function formatRange(e: CalendarEvent) {
  const f = (s: string) => {
    const [, m, d] = s.split("-").map(Number);
    return `${MONTHS[m - 1]} ${d}`;
  };
  if (!e.end) return f(e.start);
  // Same month: "November 23 to 27".
  if (e.start.slice(0, 7) === e.end.slice(0, 7)) return `${f(e.start)} to ${Number(e.end.slice(8))}`;
  return `${f(e.start)} to ${f(e.end)}`;
}

/** The month an event starts in, for grouping the phone list. */
export function eventMonth(e: CalendarEvent) {
  const [y, m] = e.start.split("-").map(Number);
  return `${MONTHS[m - 1]} ${y}`;
}

export function findEvent(label: string) {
  const e = calendarEvents.find((x) => x.label === label);
  if (!e) throw new Error(`No calendar event called "${label}"`);
  return e;
}
