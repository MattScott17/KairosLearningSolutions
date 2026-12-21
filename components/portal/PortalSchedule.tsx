"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { callKiosk } from "@/lib/kiosk-functions";
import { parentToken } from "@/lib/parent-auth";
import {
  addDays,
  dayHeading,
  fromIso,
  monthEnd,
  monthStart,
  monthTitle,
  shiftMonth,
  timeText,
  toIso,
} from "./format";

// The family's schedule: each kid's class meetings, days the office cancelled class, and Kairos
// events the owner ticked "Show to parents". A list of the next two weeks answers "what's coming
// up?"; the month view shows the bigger picture.

export type Item = {
  kind: "class" | "no_class" | "event";
  date: string;
  title: string;
  childName?: string;
  startTime: string | null;
  endTime: string | null;
};

const LIST_DAYS = 14;
const WEEK_HEADS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function useCalendar(start: string, end: string) {
  const key = `${start}|${end}`;
  const [state, setState] = useState<{
    key: string;
    items: Item[];
    error: string;
  }>({ key: "", items: [], error: "" });
  useEffect(() => {
    let live = true;
    parentToken()
      .then((token) =>
        callKiosk<{ items: Item[] }>(
          "getParentCalendar",
          { start, end },
          token,
        ),
      )
      .then(
        (data) => live && setState({ key, items: data.items || [], error: "" }),
      )
      .catch(
        () =>
          live &&
          setState({
            key,
            items: [],
            error:
              "We couldn't load the schedule. Please try again in a minute.",
          }),
      );
    return () => {
      live = false;
    };
  }, [start, end, key]);
  return {
    loading: state.key !== key,
    items: state.key === key ? state.items : [],
    error: state.key === key ? state.error : "",
  };
}

function byDay(items: Item[]) {
  const days = new Map<string, Item[]>();
  for (const item of items)
    days.set(item.date, [...(days.get(item.date) ?? []), item]);
  return days;
}

const dot = {
  class: "bg-forest-600",
  event: "bg-gold-500",
  no_class: "bg-red-400",
} as const;

function ItemRow({ item }: { item: Item }) {
  const who =
    item.kind === "event"
      ? "Kairos event"
      : item.kind === "no_class"
        ? `No class${item.childName ? ` for ${item.childName}` : ""}`
        : item.childName;
  return (
    <li className="flex gap-3 py-3 sm:gap-4">
      <span className="w-[4.5rem] shrink-0 pt-0.5 text-sm font-medium tabular-nums text-ink/70">
        {item.startTime ? timeText(item.startTime) : "All day"}
      </span>
      <span
        aria-hidden="true"
        className={`w-1 shrink-0 self-stretch rounded-full ${dot[item.kind]}`}
      />
      <span className="min-w-0">
        <span
          className={`block font-medium ${item.kind === "no_class" ? "text-ink/60 line-through" : "text-ink"}`}
        >
          {item.title}
        </span>
        <span className="mt-0.5 flex flex-wrap items-center gap-x-3 text-sm text-ink/70">
          <span>{who}</span>
          {item.kind !== "no_class" && item.startTime && item.endTime && (
            <span>
              {timeText(item.startTime)} to {timeText(item.endTime)}
            </span>
          )}
        </span>
      </span>
    </li>
  );
}

function DayList({
  days,
  today,
  empty,
  limit,
}: {
  days: Map<string, Item[]>;
  today: string;
  empty: string;
  limit?: number;
}) {
  const [all, setAll] = useState(false);
  if (days.size === 0)
    return <p className="py-4 text-base text-ink/70">{empty}</p>;
  const entries = Array.from(days.entries());
  const shown = limit && !all ? entries.slice(0, limit) : entries;
  return (
    <div className="space-y-5">
      {shown.map(([date, items]) => (
        <section key={date} aria-label={dayHeading(date, today)}>
          <h4
            className={`border-b border-forest-100 pb-1.5 text-sm font-semibold ${date === today ? "text-forest-700" : "text-forest-900"}`}
          >
            {dayHeading(date, today)}
          </h4>
          <ul className="divide-y divide-forest-100/70">
            {items.map((item, i) => (
              <ItemRow key={`${item.kind}-${item.title}-${i}`} item={item} />
            ))}
          </ul>
        </section>
      ))}
      {limit && entries.length > limit && (
        <button
          type="button"
          onClick={() => setAll((v) => !v)}
          aria-expanded={all}
          className="btn-outline w-full"
        >
          {all
            ? "Show less"
            : `Show ${entries.length - limit} more ${entries.length - limit === 1 ? "day" : "days"}`}
        </button>
      )}
    </div>
  );
}

function MonthGrid({
  month,
  today,
  days,
  selected,
  onSelect,
}: {
  month: string;
  today: string;
  days: Map<string, Item[]>;
  selected: string;
  onSelect: (d: string) => void;
}) {
  const first = fromIso(monthStart(month));
  const last = fromIso(monthEnd(month));
  const cells: (string | null)[] = [];
  for (let i = 0; i < first.getDay(); i++) cells.push(null);
  for (let d = 1; d <= last.getDate(); d++)
    cells.push(`${month.slice(0, 7)}-${String(d).padStart(2, "0")}`);
  while (cells.length % 7) cells.push(null);

  return (
    <div role="grid" aria-label={monthTitle(month)} className="mt-4">
      <div
        role="row"
        className="grid grid-cols-7 text-center text-xs font-semibold text-ink/60"
      >
        {WEEK_HEADS.map((h) => (
          <div key={h} role="columnheader" className="py-1">
            {h.slice(0, 1)}
            <span className="hidden sm:inline">{h.slice(1)}</span>
          </div>
        ))}
      </div>
      {Array.from({ length: cells.length / 7 }, (_, week) => (
        <div key={week} role="row" className="grid grid-cols-7 gap-1 py-0.5">
          {cells.slice(week * 7, week * 7 + 7).map((date, i) => {
            if (!date) return <div key={`b${i}`} role="gridcell" />;
            const items = days.get(date) ?? [];
            const kinds = new Set(items.map((it) => it.kind));
            const label = `${fromIso(date).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric" })}, ${
              items.length
                ? `${items.length} ${items.length === 1 ? "thing" : "things"}`
                : "nothing scheduled"
            }`;
            return (
              <div key={date} role="gridcell">
                <button
                  type="button"
                  aria-label={label}
                  aria-pressed={date === selected}
                  onClick={() => onSelect(date)}
                  className={`flex h-12 w-full flex-col items-center justify-center gap-1 rounded-lg text-sm transition-colors sm:h-14 ${
                    date === selected
                      ? "bg-forest-800 text-cream"
                      : date === today
                        ? "bg-forest-50 font-semibold text-forest-900 ring-1 ring-forest-300"
                        : "hover:bg-sand"
                  }`}
                >
                  <span>{Number(date.slice(8))}</span>
                  <span aria-hidden="true" className="flex h-1.5 gap-0.5">
                    {(["class", "event", "no_class"] as const)
                      .filter((k) => kinds.has(k))
                      .map((k) => (
                        <span
                          key={k}
                          className={`h-1.5 w-1.5 rounded-full ${date === selected ? "bg-cream" : dot[k]}`}
                        />
                      ))}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

/** The first class or event from now on, for the "Next up" summary. False means it failed to load. */
function nextUpOf(items: Item[], today: string) {
  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return (
    items
      .filter((it) => it.kind !== "no_class")
      .filter(
        (it) =>
          it.date > today ||
          (it.date === today && (!it.endTime || it.endTime > hhmm)),
      )
      .sort((a, b) =>
        (a.date + (a.startTime ?? "")).localeCompare(
          b.date + (b.startTime ?? ""),
        ),
      )[0] ?? null
  );
}

export function PortalSchedule({
  onNextUp,
}: {
  onNextUp?: (item: Item | null | false) => void;
}) {
  const [today] = useState(() => toIso(new Date()));
  const [view, setView] = useState<"list" | "month">("list");
  const [month, setMonth] = useState(() => monthStart(toIso(new Date())));
  const [selected, setSelected] = useState(today);

  const range =
    view === "list"
      ? { start: today, end: addDays(today, LIST_DAYS - 1) }
      : { start: monthStart(month), end: monthEnd(month) };
  const { loading, items, error } = useCalendar(range.start, range.end);
  const days = useMemo(() => byDay(items), [items]);

  // The first load is the two-week list; tell the summary what's next.
  const listReady = view === "list" && !loading;
  useEffect(() => {
    if (listReady && onNextUp) onNextUp(error ? false : nextUpOf(items, today));
  }, [listReady, error, items, today, onNextUp]);

  const changeMonth = (by: number) => {
    const next = shiftMonth(month, by);
    setMonth(next);
    setSelected(next.slice(0, 7) === today.slice(0, 7) ? today : next);
  };
  const selectedDays = new Map(
    days.has(selected) ? [[selected, days.get(selected)!]] : [],
  );

  const tab = (v: "list" | "month", text: string) => (
    <button
      type="button"
      aria-pressed={view === v}
      onClick={() => setView(v)}
      className={`min-h-11 rounded-md px-3 text-sm font-semibold transition-colors ${view === v ? "bg-cream text-forest-900" : "text-ink/70 hover:text-ink"}`}
    >
      {text}
    </button>
  );

  return (
    <section aria-labelledby="portal-schedule">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="portal-schedule" className="text-2xl font-semibold">
          Schedule
        </h2>
        <div
          role="group"
          aria-label="Schedule view"
          className="flex rounded-lg bg-sand p-1"
        >
          {tab("list", "Next 2 weeks")}
          {tab("month", "Month")}
        </div>
      </div>
      <div className="mt-4 rounded-lg border border-forest-100 p-5 sm:p-6">
        {view === "month" && (
          <div className="flex items-center justify-between">
            <button
              type="button"
              onClick={() => changeMonth(-1)}
              aria-label="Previous month"
              className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-sand"
            >
              <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            </button>
            <h3 className="font-display text-xl font-semibold">
              {monthTitle(month)}
            </h3>
            <button
              type="button"
              onClick={() => changeMonth(1)}
              aria-label="Next month"
              className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-sand"
            >
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        )}
        {error && (
          <p
            role="alert"
            className="rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-base text-red-800"
          >
            {error}
          </p>
        )}
        <div aria-busy={loading}>
          {view === "list" &&
            !error &&
            (loading ? (
              <Skeleton />
            ) : (
              <DayList
                days={days}
                today={today}
                empty="Nothing on the schedule for the next two weeks."
                limit={4}
              />
            ))}
          {view === "month" && (
            <>
              <MonthGrid
                month={month}
                today={today}
                days={days}
                selected={selected}
                onSelect={setSelected}
              />
              <p
                aria-hidden="true"
                className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink/70"
              >
                <span className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${dot.class}`} /> Class
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${dot.event}`} />{" "}
                  Kairos event
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className={`h-2 w-2 rounded-full ${dot.no_class}`} /> No
                  class
                </span>
              </p>
              <div className="mt-4 border-t border-forest-100 pt-4">
                {loading ? (
                  <Skeleton />
                ) : (
                  !error && (
                    <DayList
                      days={selectedDays}
                      today={today}
                      empty={emptyDayText(dayHeading(selected, today))}
                    />
                  )
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

function Skeleton() {
  return (
    <div className="space-y-3 py-2" aria-hidden="true">
      <div className="h-4 w-1/3 animate-pulse rounded bg-sand motion-reduce:animate-none" />
      <div className="h-4 w-2/3 animate-pulse rounded bg-sand motion-reduce:animate-none" />
      <div className="h-4 w-1/2 animate-pulse rounded bg-sand motion-reduce:animate-none" />
    </div>
  );
}

/** "Nothing scheduled today." or "Nothing scheduled on Tuesday, Dec 22." */
function emptyDayText(heading: string) {
  return /^(Today|Tomorrow)$/.test(heading)
    ? `Nothing scheduled ${heading.toLowerCase()}.`
    : `Nothing scheduled on ${heading}.`;
}
