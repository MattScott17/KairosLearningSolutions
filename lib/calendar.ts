import { cache } from "react";
import { z } from "zod";
import { getWebsiteDoc } from "@/lib/website-doc";

// The school year calendar. Jackie edits it in the kiosk (Admin > Website > School calendar),
// which saves it to the public settings/website doc. Until she saves one there, or if the kiosk
// can't be reached, the site shows `defaultCalendar` below (copied from her 2026 to 2027 PDF).
// The Contact page calendar, the phone list and the APEX question about breaks are built from it.

export type CalendarKind = "first" | "last" | "holiday" | "break" | "program";

export type CalendarEvent = {
  /** First day, YYYY-MM-DD. */
  start: string;
  /** Last day for a range, YYYY-MM-DD. Leave out for a single day. */
  end?: string;
  label: string;
  kind: CalendarKind;
};

export type SchoolCalendar = {
  /** "2026 to 2027" */
  label: string;
  /** First month shown, YYYY-MM. Twelve months are shown from here. */
  firstMonth: string;
  /** The printable PDF. Only the built-in calendar has one: an edited calendar would outdate it. */
  pdf: string | null;
  events: CalendarEvent[];
};

export const defaultCalendar: SchoolCalendar = {
  label: "2026 to 2027",
  firstMonth: "2026-08",
  pdf: "/files/kairos-2026-2027-school-calendar.pdf",
  events: [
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
  ],
};

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const calendarSchema = z.object({
  label: z.string().min(1).max(40),
  firstMonth: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/),
  events: z
    .array(
      z.object({
        start: date,
        end: date.nullable().optional(),
        label: z.string().min(1).max(80),
        kind: z.enum(["first", "last", "holiday", "break", "program"]),
      })
    )
    .max(60),
});

/** The calendar saved in the kiosk, or null when there's none or it can't be read. */
export async function fetchKioskCalendar(): Promise<SchoolCalendar | null> {
  const parsed = calendarSchema.safeParse((await getWebsiteDoc())?.calendar);
  if (!parsed.success) return null;
  return {
    label: parsed.data.label,
    firstMonth: parsed.data.firstMonth,
    pdf: null,
    events: parsed.data.events.map((e) => ({ start: e.start, ...(e.end ? { end: e.end } : {}), label: e.label, kind: e.kind })),
  };
}

/** This year's calendar, from the kiosk or the built-in one. Once per render. */
export const getSchoolCalendar = cache(async (): Promise<SchoolCalendar> => (await fetchKioskCalendar()) ?? defaultCalendar);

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

export function eventsOn(cal: SchoolCalendar, day: number): CalendarEvent[] {
  return cal.events.filter((e) => day >= parse(e.start) && day <= parse(e.end ?? e.start));
}

export function kindOn(cal: SchoolCalendar, day: number): CalendarKind | null {
  const evs = eventsOn(cal, day);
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

/** Twelve Monday-to-Friday month grids starting at the calendar's first month. */
export function monthGrids(cal: SchoolCalendar): MonthGrid[] {
  const [y0, m0] = cal.firstMonth.split("-").map(Number);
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

/**
 * The APEX "when does school start, when are the breaks" answer, built from whatever the
 * calendar holds: the earliest first day, the last day, and any break named winter or spring.
 */
export function breaksAnswer(cal: SchoolCalendar) {
  const first = cal.events.filter((e) => e.kind === "first").sort((a, b) => a.start.localeCompare(b.start))[0];
  const last = cal.events.find((e) => e.kind === "last");
  const named = (word: string) => cal.events.find((e) => e.kind === "break" && e.label.toLowerCase().includes(word));
  const winter = named("winter");
  const spring = named("spring");
  const parts: string[] = [];
  if (first && last) parts.push(`School starts ${formatRange(first)} and the last day is ${formatRange(last)}.`);
  else if (first) parts.push(`School starts ${formatRange(first)}.`);
  if (winter && spring) parts.push(`Winter break is ${formatRange(winter)} and spring break is ${formatRange(spring)}.`);
  else if (winter) parts.push(`Winter break is ${formatRange(winter)}.`);
  else if (spring) parts.push(`Spring break is ${formatRange(spring)}.`);
  parts.push(
    parts.length
      ? "We're also closed for a few holidays, which are all on the school calendar."
      : "Our first day, breaks and holidays are all on the school calendar."
  );
  return parts.join(" ");
}
