import { useEffect, useMemo, useState } from 'react';
import { getParentCalendar } from '../services/parentPortalService';

// The family's schedule on the parent portal: each kid's classes, days the
// office cancelled class, and Kairos events the owner chose to show
// parents. Two views: a list of the next two weeks (the quick answer to
// "what's coming up?") and a month calendar.

const LIST_DAYS = 14;
const WEEK_HEADS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const pad = (n) => String(n).padStart(2, '0');
const toIso = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const fromIso = (iso) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d, 12);
};
const addDays = (iso, days) => {
  const date = fromIso(iso);
  date.setDate(date.getDate() + days);
  return toIso(date);
};
const monthStart = (iso) => `${iso.slice(0, 7)}-01`;
const monthEnd = (iso) => {
  const date = fromIso(monthStart(iso));
  return toIso(new Date(date.getFullYear(), date.getMonth() + 1, 0, 12));
};
const shiftMonth = (iso, by) => {
  const date = fromIso(monthStart(iso));
  return toIso(new Date(date.getFullYear(), date.getMonth() + by, 1, 12));
};
const monthTitle = (iso) => fromIso(iso).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

const timeText = (hhmm) => {
  if (!hhmm) return '';
  const [h, m] = hhmm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${pad(m)} ${h >= 12 ? 'PM' : 'AM'}`;
};
const dayHeading = (iso, today) => {
  if (iso === today) return 'Today';
  if (iso === addDays(today, 1)) return 'Tomorrow';
  return fromIso(iso).toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric' });
};

const groupByDay = (items) => {
  const days = new Map();
  items.forEach((item) => {
    if (!days.has(item.date)) days.set(item.date, []);
    days.get(item.date).push(item);
  });
  return days;
};

const ItemRow = ({ item }) => (
  <li className={`pp-sched-item pp-sched-${item.kind}`}>
    <div className="pp-sched-time">
      {item.startTime ? timeText(item.startTime) : 'All day'}
    </div>
    <div className="pp-sched-what">
      <div className="pp-sched-title">
        {item.kind === 'no_class' ? <s>{item.title}</s> : item.title}
      </div>
      <div className="pp-small">
        {item.kind === 'event' && <span className="pp-chip pp-chip-event">Kairos event</span>}
        {item.kind === 'no_class' && <span className="pp-chip pp-chip-due">No class</span>}
        {item.childName && <span>{item.childName}</span>}
        {item.kind !== 'no_class' && item.endTime && <span>Until {timeText(item.endTime)}</span>}
      </div>
    </div>
  </li>
);

const DayList = ({ days, today, emptyText }) => {
  if (days.size === 0) return <p className="pp-quiet pp-sched-empty">{emptyText}</p>;
  return (
    <div className="pp-sched-days">
      {Array.from(days.entries()).map(([date, items]) => (
        <section key={date} className="pp-sched-day" aria-label={dayHeading(date, today)}>
          <h3 className="pp-sched-day-head">{dayHeading(date, today)}</h3>
          <ul>{items.map((item, index) => <ItemRow key={`${item.kind}-${item.title}-${index}`} item={item} />)}</ul>
        </section>
      ))}
    </div>
  );
};

const MonthGrid = ({ month, today, byDay, selected, onSelect }) => {
  const first = fromIso(monthStart(month));
  const last = fromIso(monthEnd(month));
  const cells = [];
  for (let i = 0; i < first.getDay(); i += 1) cells.push(null);
  for (let d = 1; d <= last.getDate(); d += 1) cells.push(`${month.slice(0, 7)}-${pad(d)}`);
  while (cells.length % 7) cells.push(null);

  return (
    <div className="pp-month" role="grid" aria-label={monthTitle(month)}>
      <div className="pp-month-row" role="row">
        {WEEK_HEADS.map((head) => <div key={head} className="pp-month-head" role="columnheader">{head.slice(0, 1)}<span className="pp-month-head-rest">{head.slice(1)}</span></div>)}
      </div>
      {Array.from({ length: cells.length / 7 }, (_, week) => (
        <div key={week} className="pp-month-row" role="row">
          {cells.slice(week * 7, week * 7 + 7).map((date, index) => {
            if (!date) return <div key={`blank-${index}`} className="pp-month-cell pp-month-blank" role="gridcell" />;
            const items = byDay.get(date) || [];
            const kinds = new Set(items.map((item) => item.kind));
            const label = `${fromIso(date).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}, ${items.length ? `${items.length} ${items.length === 1 ? 'thing' : 'things'}` : 'nothing scheduled'}`;
            return (
              <div key={date} role="gridcell">
                <button
                  type="button"
                  className={`pp-month-cell${date === today ? ' pp-month-today' : ''}${date === selected ? ' pp-month-selected' : ''}`}
                  aria-label={label}
                  aria-pressed={date === selected}
                  onClick={() => onSelect(date)}
                >
                  <span className="pp-month-num">{Number(date.slice(8))}</span>
                  <span className="pp-month-dots" aria-hidden="true">
                    {kinds.has('class') && <span className="pp-dot pp-dot-class" />}
                    {kinds.has('event') && <span className="pp-dot pp-dot-event" />}
                    {kinds.has('no_class') && <span className="pp-dot pp-dot-off" />}
                  </span>
                </button>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
};

const useCalendar = (start, end) => {
  const [state, setState] = useState({ key: '', items: [], error: '' });
  const key = `${start}|${end}`;
  useEffect(() => {
    let live = true;
    getParentCalendar(start, end)
      .then((data) => { if (live) setState({ key, items: data.items || [], error: '' }); })
      .catch((err) => {
        console.error('Could not load the schedule:', err);
        if (live) setState({ key, items: [], error: 'We could not load the schedule. Please try again in a minute.' });
      });
    return () => { live = false; };
  }, [start, end, key]);
  return { loading: state.key !== key, items: state.key === key ? state.items : [], error: state.key === key ? state.error : '' };
};

const ParentPortalSchedule = () => {
  const today = useMemo(() => toIso(new Date()), []);
  const [view, setView] = useState('list');
  const [month, setMonth] = useState(monthStart(today));
  const [selected, setSelected] = useState(today);

  const range = view === 'list'
    ? { start: today, end: addDays(today, LIST_DAYS - 1) }
    : { start: monthStart(month), end: monthEnd(month) };
  const { loading, items, error } = useCalendar(range.start, range.end);
  const byDay = useMemo(() => groupByDay(items), [items]);

  const changeMonth = (by) => {
    const next = shiftMonth(month, by);
    setMonth(next);
    setSelected(next.slice(0, 7) === today.slice(0, 7) ? today : next);
  };

  const selectedDays = new Map(byDay.has(selected) ? [[selected, byDay.get(selected)]] : []);

  return (
    <section className="pp-section" aria-labelledby="pp-schedule">
      <div className="pp-section-top">
        <h2 id="pp-schedule" className="pp-heading">Schedule</h2>
        <div className="pp-segment" role="group" aria-label="Schedule view">
          <button type="button" aria-pressed={view === 'list'} onClick={() => setView('list')}>Next 2 weeks</button>
          <button type="button" aria-pressed={view === 'month'} onClick={() => setView('month')}>Month</button>
        </div>
      </div>
      <div className="pp-card">
        {view === 'month' && (
          <div className="pp-month-top">
            <button type="button" className="pp-round" onClick={() => changeMonth(-1)} aria-label="Previous month">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
            </button>
            <h3 className="pp-month-title">{monthTitle(month)}</h3>
            <button type="button" className="pp-round" onClick={() => changeMonth(1)} aria-label="Next month">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6" /></svg>
            </button>
          </div>
        )}
        {error && <div className="pp-error" role="alert">{error}</div>}
        <div aria-busy={loading} className={loading ? 'pp-sched-loading' : ''}>
          {view === 'list' && !loading && !error && (
            <DayList days={byDay} today={today} emptyText="Nothing on the schedule for the next two weeks." />
          )}
          {view === 'month' && (
            <>
              <MonthGrid month={month} today={today} byDay={byDay} selected={selected} onSelect={setSelected} />
              <div className="pp-legend" aria-hidden="true">
                <span><span className="pp-dot pp-dot-class" /> Class</span>
                <span><span className="pp-dot pp-dot-event" /> Kairos event</span>
                <span><span className="pp-dot pp-dot-off" /> No class</span>
              </div>
              {!loading && !error && (
                <DayList days={selectedDays} today={today} emptyText={`Nothing scheduled on ${dayHeading(selected, today).replace(/^(Today|Tomorrow)$/, (word) => word.toLowerCase())}.`} />
              )}
            </>
          )}
          {loading && <div className="pp-skeleton" />}
        </div>
      </div>
    </section>
  );
};

export default ParentPortalSchedule;
