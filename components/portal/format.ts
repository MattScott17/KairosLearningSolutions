// Display helpers for the parent portal. Dates arrive as "YYYY-MM-DD" or ISO instants, times as
// "HH:mm", and class weekdays as ISO numbers (1 is Monday, 7 is Sunday).

export const money = (cents: number) => {
  const amount = Number(cents || 0) / 100;
  return `${amount < 0 ? "-" : ""}$${Math.abs(amount).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

export function dateText(iso: string | null) {
  if (!iso) return "";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      });
}

export function timeText(hhmm: string | null, withSuffix = true) {
  if (!hhmm) return "";
  const [h, m] = hhmm.split(":").map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, "0")}${withSuffix ? ` ${h >= 12 ? "PM" : "AM"}` : ""}`;
}

const ISO_WEEKDAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const joinDays = (days: string[]) =>
  days.length <= 1
    ? days.join("")
    : `${days.slice(0, -1).join(", ")} and ${days[days.length - 1]}`;

export type Schedule = {
  weekdays: number[];
  startTime: string | null;
  endTime: string | null;
} | null;

export function scheduleText(schedule: Schedule) {
  if (!schedule) return "";
  const days = joinDays(
    (schedule.weekdays || []).map((d) => ISO_WEEKDAYS[d]).filter(Boolean),
  );
  let time = "";
  if (schedule.startTime && schedule.endTime) {
    const sameHalf =
      Number(schedule.startTime.split(":")[0]) >= 12 ===
      Number(schedule.endTime.split(":")[0]) >= 12;
    time = `${timeText(schedule.startTime, !sameHalf)} to ${timeText(schedule.endTime)}`;
  } else if (schedule.startTime) time = timeText(schedule.startTime);
  return [days, time].filter(Boolean).join(", ");
}

export const firstName = (name: string | null) =>
  String(name || "")
    .trim()
    .split(/\s+/)[0] || "";
export const initialsOf = (name: string) =>
  name
    .trim()
    .split(/\s+/)
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();

// Local calendar days, so "today" is the parent's today.
const pad = (n: number) => String(n).padStart(2, "0");
export const toIso = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export function fromIso(iso: string) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d, 12);
}
export function addDays(iso: string, days: number) {
  const d = fromIso(iso);
  d.setDate(d.getDate() + days);
  return toIso(d);
}
export const monthStart = (iso: string) => `${iso.slice(0, 7)}-01`;
export function monthEnd(iso: string) {
  const d = fromIso(monthStart(iso));
  return toIso(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12));
}
export function shiftMonth(iso: string, by: number) {
  const d = fromIso(monthStart(iso));
  return toIso(new Date(d.getFullYear(), d.getMonth() + by, 1, 12));
}
export const monthTitle = (iso: string) =>
  fromIso(iso).toLocaleDateString("en-US", { month: "long", year: "numeric" });
export function dayHeading(iso: string, today: string) {
  if (iso === today) return "Today";
  if (iso === addDays(today, 1)) return "Tomorrow";
  return fromIso(iso).toLocaleDateString("en-US", {
    weekday: "long",
    month: "short",
    day: "numeric",
  });
}
