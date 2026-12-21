import { cache } from "react";
import { z } from "zod";

// Business hours. Jackie edits them in the kiosk (Admin > Website), which saves them to the
// public settings/website doc in the kiosk's Firestore. The site reads that doc on the server,
// cached five minutes, and falls back to `defaultWeek` (today's hours) if the kiosk has never
// saved hours or can't be reached, so the hours are never blank.

export type DayStatus = "open" | "appointment" | "closed";
export type DayHours = {
  day: DayKey;
  status: DayStatus;
  opens: string | null;
  closes: string | null;
};
export type HoursRow = { day: string; time: string };

const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
type DayKey = (typeof DAY_KEYS)[number];
const DAY_NAMES: Record<DayKey, string> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

/** Used until the kiosk has hours saved. Keep in step with kiosk/src/services/websiteService.js. */
export const defaultWeek: DayHours[] = DAY_KEYS.map((day) =>
  ["mon", "tue", "wed", "thu"].includes(day)
    ? { day, status: "open", opens: "09:00", closes: "18:00" }
    : {
        day,
        status: day === "fri" ? "appointment" : "closed",
        opens: null,
        closes: null,
      }
);

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const weekSchema = z
  .array(
    z.object({
      day: z.enum(DAY_KEYS),
      status: z.enum(["open", "appointment", "closed"]),
      opens: time.nullable(),
      closes: time.nullable(),
    })
  )
  .length(7)
  .refine((days) => days.every((d, i) => d.day === DAY_KEYS[i]))
  .refine((days) => days.every((d) => d.status !== "open" || (d.opens && d.closes && d.closes > d.opens)));

const PROJECT = "kairostimetracker";
const DEFAULT_DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

/** Turns a Firestore REST value into plain JSON. Only the types the website doc uses. */
type FsValue = {
  stringValue?: string;
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  arrayValue?: { values?: FsValue[] };
  mapValue?: { fields?: Record<string, FsValue> };
};
export function fromFirestore(v: FsValue | undefined): unknown {
  if (!v) return undefined;
  if ("stringValue" in v) return v.stringValue;
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if (v.arrayValue) return (v.arrayValue.values ?? []).map(fromFirestore);
  if (v.mapValue) {
    return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, fromFirestore(x)]));
  }
  return undefined;
}

/** The week as saved in the kiosk, or null when there's none or it can't be read. */
export async function fetchKioskWeek(): Promise<DayHours[] | null> {
  const base = (process.env.KIOSK_FIRESTORE_URL || DEFAULT_DOCS).replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/settings/website`, {
      cache: "force-cache",
      next: { revalidate: 300, tags: ["kiosk-website"] },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { fields?: Record<string, FsValue> };
    const parsed = weekSchema.safeParse(fromFirestore(body.fields?.hours));
    return parsed.success ? (parsed.data as DayHours[]) : null;
  } catch {
    return null;
  }
}

/** This week's hours, from the kiosk or the default. Once per render. */
export const getWeek = cache(async (): Promise<DayHours[]> => (await fetchKioskWeek()) ?? defaultWeek);

/** "09:00" -> "9:00 AM" */
export function formatTime(t: string) {
  const [h, m] = t.split(":").map(Number);
  const suffix = h < 12 ? "AM" : "PM";
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, "0")} ${suffix}`;
}

function dayTime(d: DayHours) {
  if (d.status === "open") return `${formatTime(d.opens!)} – ${formatTime(d.closes!)}`;
  return d.status === "appointment" ? "By appointment" : "Closed";
}

type Group = {
  first: DayKey;
  last: DayKey;
  count: number;
  time: string;
  open: boolean;
};

/** Days with the same hours side by side, grouped. */
function groupDays(week: DayHours[]): Group[] {
  const groups: Group[] = [];
  for (const d of week) {
    const time = dayTime(d);
    const prev = groups[groups.length - 1];
    if (prev && prev.time === time) {
      prev.last = d.day;
      prev.count += 1;
    } else
      groups.push({
        first: d.day,
        last: d.day,
        count: 1,
        time,
        open: d.status === "open",
      });
  }
  return groups;
}

/** "Monday – Thursday" / "9:00 AM – 6:00 PM", "Friday" / "By appointment", ... */
export function hoursRows(week: DayHours[]): HoursRow[] {
  return groupDays(week).map((g) => ({
    day: g.count === 1 ? DAY_NAMES[g.first] : `${DAY_NAMES[g.first]} – ${DAY_NAMES[g.last]}`,
    time: g.time,
  }));
}

const short = (d: DayKey) => DAY_NAMES[d].slice(0, 3);
const shortTime = (t: string) => t.replaceAll(":00", "").replace(" – ", " to ");

/** Shorter rows for tight spots: "Mon to Thu" / "9 AM to 6 PM", "Sat and Sun" / "Closed". */
export function shortHoursRows(week: DayHours[]): HoursRow[] {
  return groupDays(week).map((g) => ({
    day: g.count === 1 ? DAY_NAMES[g.first] : `${short(g.first)} ${g.count === 2 ? "and" : "to"} ${short(g.last)}`,
    time: shortTime(g.time),
  }));
}

/** The first open stretch for a sentence: "Monday to Thursday, 9 AM to 6 PM". Null if never open. */
export function openSummary(week: DayHours[], { abbreviate = false } = {}) {
  const g = groupDays(week).find((x) => x.open);
  if (!g) return null;
  const name = abbreviate ? short : (d: DayKey) => DAY_NAMES[d];
  const days = g.count === 1 ? name(g.first) : `${name(g.first)} ${g.count === 2 ? "and" : "to"} ${name(g.last)}`;
  return `${days}, ${shortTime(g.time)}`;
}

/** One line for running text: "Monday – Thursday: 9:00 AM – 6:00 PM · Friday: By appointment". */
export function hoursLine(week: DayHours[]) {
  return hoursRows(week)
    .filter((r) => r.time !== "Closed")
    .map((r) => `${r.day}: ${r.time}`)
    .join(" · ");
}

/** schema.org openingHoursSpecification: one entry per distinct open/close pair. */
export function openingHoursSpecification(week: DayHours[]) {
  const groups = new Map<string, { opens: string; closes: string; days: string[] }>();
  for (const d of week) {
    if (d.status !== "open") continue;
    const key = `${d.opens}-${d.closes}`;
    const g = groups.get(key) ?? {
      opens: d.opens!,
      closes: d.closes!,
      days: [],
    };
    g.days.push(DAY_NAMES[d.day]);
    groups.set(key, g);
  }
  return [...groups.values()].map((g) => ({
    "@type": "OpeningHoursSpecification",
    dayOfWeek: g.days,
    opens: g.opens,
    closes: g.closes,
  }));
}
