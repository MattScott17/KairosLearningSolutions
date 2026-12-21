import { Download } from "lucide-react";
import {
  calendarLegend,
  eventMonth,
  eventsOn,
  formatRange,
  kindOn,
  monthGrids,
  type CalendarEvent,
  type CalendarKind,
  type SchoolCalendar as SchoolCalendarData,
} from "@/lib/calendar";

const cellStyle: Record<CalendarKind, string> = {
  first: "bg-forest-700 font-semibold text-cream",
  last: "bg-forest-900 font-semibold text-cream",
  holiday: "bg-gold-400 font-semibold text-ink",
  break: "bg-forest-200 font-medium text-forest-950",
  program: "bg-sand text-forest-800 ring-1 ring-inset ring-forest-300",
};

const WEEKDAYS = ["M", "T", "W", "T", "F"];

function Swatch({ kind }: { kind: CalendarKind }) {
  return <span className={`inline-block h-4 w-4 shrink-0 rounded ${cellStyle[kind]}`} aria-hidden />;
}

/**
 * The school year at a glance. Wider screens get Monday-to-Friday month grids; phones get
 * the same dates as a short list, since twelve grids are hard to read at that width.
 */
export function SchoolCalendar({ calendar }: { calendar: SchoolCalendarData }) {
  const months = monthGrids(calendar);
  const byMonth = calendar.events.reduce<Record<string, CalendarEvent[]>>((acc, e) => {
    (acc[eventMonth(e)] ||= []).push(e);
    return acc;
  }, {});

  return (
    <div>
      <ul className="flex flex-wrap gap-x-6 gap-y-2 text-sm text-ink/80">
        {calendarLegend.map((l) => (
          <li key={l.kind} className="flex items-center gap-2">
            <Swatch kind={l.kind} />
            {l.label}
          </li>
        ))}
      </ul>

      {/* Month grids: tablet and up */}
      <div className="mt-8 hidden gap-5 sm:grid sm:grid-cols-2 lg:grid-cols-4">
        {months.map((m) => (
          <div key={m.key} className="rounded-lg border border-forest-100 bg-cream p-4">
            <h3 className="font-display text-lg font-semibold text-forest-900">
              {m.name} <span className="font-sans text-sm font-normal text-ink/60">{m.year}</span>
            </h3>
            <div className="mt-3 grid grid-cols-5 gap-1 text-center text-sm">
              {WEEKDAYS.map((d, i) => (
                <div key={i} className="pb-1 text-xs font-medium text-ink/50" aria-hidden>
                  {d}
                </div>
              ))}
              {m.days.map((d, i) => {
                if (!d) return <div key={`pad-${i}`} />;
                const kind = kindOn(calendar, d.date);
                const labels = eventsOn(calendar, d.date).map((e) => e.label).join(", ");
                return (
                  <div
                    key={d.day}
                    title={labels || undefined}
                    aria-label={labels ? `${m.name} ${d.day}: ${labels}` : undefined}
                    className={`flex aspect-square items-center justify-center rounded ${kind ? cellStyle[kind] : "text-ink/80"}`}
                  >
                    {d.day}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      {/* Key dates list: phones */}
      <div className="mt-8 space-y-6 sm:hidden">
        {Object.entries(byMonth).map(([month, events]) => (
          <div key={month}>
            <h3 className="font-display text-lg font-semibold text-forest-900">{month}</h3>
            <ul className="mt-2 divide-y divide-forest-100 rounded-lg border border-forest-100 bg-cream">
              {events.map((e) => (
                <li key={e.label + e.start} className="flex items-start gap-3 px-4 py-3">
                  <Swatch kind={e.kind} />
                  <div className="-mt-0.5 min-w-0">
                    <p className="font-medium text-ink">{e.label}</p>
                    <p className="text-sm text-ink/70">{formatRange(e)}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {calendar.pdf && (
        <a
          href={calendar.pdf}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-8 inline-flex items-center gap-2 py-2 text-sm font-semibold text-forest-700 hover:underline"
        >
          <Download className="h-4 w-4" aria-hidden />
          Download the printable calendar (PDF)
        </a>
      )}
    </div>
  );
}
