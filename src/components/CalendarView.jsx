import { useState } from 'react';
import { DateTime } from 'luxon';

// This whole component works in "the business's configured timezone"
// (`zone`, from settings.timezone) rather than the viewer's browser-local
// timezone — deliberately, and consistently, unlike an earlier version of
// this file which built its month grid using date-fns (browser-local) but
// bucketed entries using luxon in `zone`. Those two reference frames can
// disagree (a kiosk owner checking hours from a browser in a different
// timezone than the business), which made an entry silently fail to show
// up under the calendar cell it actually belonged to, or land on the wrong
// day entirely. Using luxon end-to-end for every date computation here
// (grid generation, "today", the selected-day lookup key) keeps the whole
// screen anchored to one consistent calendar, the same one the kiosk
// itself uses for clock-in/out day boundaries.
const DATE_KEY_FORMAT = 'yyyy-MM-dd';

const startOfWeekSunday = (dt) => dt.minus({ days: dt.weekday % 7 }).startOf('day');

const CalendarView = ({ entries, timezone }) => {
  const zone = timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const todayKey = () => DateTime.now().setZone(zone).toFormat(DATE_KEY_FORMAT);

  const [currentMonthKey, setCurrentMonthKey] = useState(todayKey);
  const [selectedDateKey, setSelectedDateKey] = useState(todayKey);

  const currentMonthStart = DateTime.fromFormat(currentMonthKey, DATE_KEY_FORMAT, { zone }).startOf('month');
  const monthEnd = currentMonthStart.endOf('month');
  const calendarStart = startOfWeekSunday(currentMonthStart);
  const calendarEnd = startOfWeekSunday(monthEnd).plus({ days: 6 });
  const dayCount = Math.round(calendarEnd.diff(calendarStart, 'days').days) + 1;
  const calendarDays = Array.from({ length: dayCount }, (_, i) => calendarStart.plus({ days: i }));

  // Group entries by date — bucketed in the app's configured timezone (the
  // same one used for clock-in/out day boundaries elsewhere), not the
  // viewer's browser-local timezone, so an entry doesn't shift to the wrong
  // calendar day when viewed from a different timezone than the kiosk.
  const entriesByDate = {};
  entries.forEach(entry => {
    const date = DateTime.fromISO(entry.clockIn, { zone: 'utc' }).setZone(zone).toFormat(DATE_KEY_FORMAT);
    if (!entriesByDate[date]) {
      entriesByDate[date] = [];
    }
    entriesByDate[date].push(entry);
  });

  const getDayEntries = (dateKey) => entriesByDate[dateKey] || [];

  const goToPreviousMonth = () => {
    setCurrentMonthKey(currentMonthStart.minus({ months: 1 }).toFormat(DATE_KEY_FORMAT));
    setSelectedDateKey(null);
  };

  const goToNextMonth = () => {
    setCurrentMonthKey(currentMonthStart.plus({ months: 1 }).toFormat(DATE_KEY_FORMAT));
    setSelectedDateKey(null);
  };

  const selectedEntries = selectedDateKey ? getDayEntries(selectedDateKey) : [];
  const selectedDateHours = selectedEntries.reduce((sum, entry) => sum + (entry.totalHours || 0), 0);
  const selectedDateTime = selectedDateKey ? DateTime.fromFormat(selectedDateKey, DATE_KEY_FORMAT, { zone }) : null;

  const weekDays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px', width: '100%' }}>
      {/* Calendar Card */}
      <div style={{
        backgroundColor: 'white',
        borderRadius: '16px',
        padding: '20px',
        boxShadow: '0 1px 3px rgba(0,0,0,0.08)'
      }}>
        {/* Month Navigation */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          marginBottom: '16px'
        }}>
          <button
            onClick={goToPreviousMonth}
            aria-label="Previous month"
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '50%',
              border: 'none',
              backgroundColor: '#f3f4f6',
              color: '#374151',
              fontSize: '16px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <span aria-hidden="true">‹</span>
          </button>
          <div style={{ fontSize: '18px', fontWeight: 700, color: '#000' }}>
            {currentMonthStart.toFormat('LLLL yyyy')}
          </div>
          <button
            onClick={goToNextMonth}
            aria-label="Next month"
            style={{
              width: '44px',
              height: '44px',
              borderRadius: '50%',
              border: 'none',
              backgroundColor: '#f3f4f6',
              color: '#374151',
              fontSize: '16px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <span aria-hidden="true">›</span>
          </button>
        </div>

        {/* Week Day Headers */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(7, 1fr)',
          marginBottom: '6px'
        }}>
          {weekDays.map((day, index) => (
            <div
              key={index}
              style={{
                textAlign: 'center',
                fontSize: '13px',
                fontWeight: 600,
                color: '#6b7280',
                padding: '6px 0'
              }}
            >
              {day}
            </div>
          ))}
        </div>

        {/* Calendar Grid */}
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(7, 1fr)',
          gap: '4px 0'
        }}>
          {calendarDays.map((day, index) => {
            const dateKey = day.toFormat(DATE_KEY_FORMAT);
            const isToday = dateKey === todayKey();
            const isSelected = Boolean(selectedDateKey) && dateKey === selectedDateKey;
            const isCurrentMonth = day.month === currentMonthStart.month && day.year === currentMonthStart.year;
            const dayEntries = getDayEntries(dateKey);
            const dayHasEntries = dayEntries.length > 0;
            const dayHours = dayEntries.reduce((sum, e) => sum + (e.totalHours || 0), 0);

            return (
              <button
                key={index}
                onClick={() => setSelectedDateKey(dateKey)}
                aria-pressed={isSelected}
                aria-current={isToday ? 'date' : undefined}
                aria-label={`${day.toFormat('LLLL d, yyyy')}${isToday ? ' (today)' : ''}${dayHasEntries ? `, ${dayHours.toFixed(1)} hours logged` : ', no entries'}`}
                style={{
                  width: '100%',
                  aspectRatio: '1',
                  // 52px comfortably clears the 44px touch-target minimum
                  // while giving the day number more breathing room.
                  minHeight: '52px',
                  minWidth: 0,
                  border: 'none',
                  backgroundColor: 'transparent',
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: '2px 2px 8px',
                  position: 'relative'
                }}
              >
                <div style={{
                  width: '40px',
                  height: '40px',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  backgroundColor: isSelected ? '#4e6b35' : isToday ? '#e8f0e0' : 'transparent',
                  transition: 'background-color 0.15s'
                }}>
                  <span style={{
                    fontSize: '17px',
                    fontWeight: isToday || isSelected ? 600 : 400,
                    // #6b7280, not the lower-contrast iOS gray (#a1a1a6) this
                    // used to be — that failed contrast for other-month days.
                    color: isSelected ? 'white' : !isCurrentMonth ? '#6b7280' : isToday ? '#4e6b35' : '#000'
                  }}>
                    {day.day}
                  </span>
                </div>
                {/* Entry indicator dot */}
                {dayHasEntries && !isSelected && (
                  <div style={{
                    width: '7px',
                    height: '7px',
                    borderRadius: '50%',
                    backgroundColor: '#4e6b35',
                    position: 'absolute',
                    bottom: '4px'
                  }} />
                )}
                {/* Hours badge for selected day */}
                {dayHasEntries && isSelected && (
                  <div style={{
                    fontSize: '11px',
                    color: '#4e6b35',
                    position: 'absolute',
                    bottom: '0px',
                    fontWeight: 600
                  }}>
                    {dayHours.toFixed(1)}h
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Selected Day Details */}
      <div style={{
        backgroundColor: 'white',
        borderRadius: '16px',
        overflow: 'hidden',
        boxShadow: '0 1px 3px rgba(0,0,0,0.08)'
      }}>
        {/* Date Header */}
        <div style={{
          padding: '16px 20px',
          borderBottom: '1px solid #f2f2f7',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <div>
            <div style={{ fontSize: '12px', color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              {selectedDateTime ? selectedDateTime.toFormat('EEEE') : 'Select a day'}
            </div>
            <div style={{ fontSize: '19px', fontWeight: 600, color: '#000', marginTop: '2px' }}>
              {selectedDateTime ? selectedDateTime.toFormat('LLL d, yyyy') : ' '}
            </div>
          </div>
          {selectedEntries.length > 0 && (
            <div style={{
              backgroundColor: '#4e6b35',
              color: 'white',
              padding: '6px 12px',
              borderRadius: '14px',
              fontSize: '14px',
              fontWeight: 600
            }}>
              {selectedDateHours.toFixed(1)} hrs
            </div>
          )}
        </div>

        {/* Entries List */}
        <div style={{ maxHeight: '320px', overflowY: 'auto' }}>
          {selectedEntries.length === 0 ? (
            <div style={{
              padding: '32px 20px',
              textAlign: 'center',
              color: '#6b7280'
            }}>
              <div style={{ fontSize: '14px' }}>No entries for this day</div>
            </div>
          ) : (
            selectedEntries.map((entry, index) => (
              <div
                key={entry.id || index}
                style={{
                  padding: '14px 20px',
                  borderBottom: index < selectedEntries.length - 1 ? '1px solid #f2f2f7' : 'none',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px'
                }}
              >
                {/* Type Indicator */}
                <div style={{
                  width: '3px',
                  height: '38px',
                  borderRadius: '2px',
                  backgroundColor: entry.type === 'tutoring' ? '#4e6b35' : entry.type === 'admin' ? '#4b5563' : '#4e6b35',
                  flexShrink: 0
                }} />

                {/* Entry Info */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{
                    fontSize: '15px',
                    fontWeight: 600,
                    color: '#000',
                    textTransform: 'capitalize'
                  }}>
                    {entry.type}
                    {entry.studentName && (
                      <span style={{ fontWeight: 400, color: '#4b5563' }}> • {entry.studentName}</span>
                    )}
                  </div>
                  <div style={{ fontSize: '13px', color: '#6b7280', marginTop: '3px' }}>
                    {DateTime.fromISO(entry.clockIn, { zone: 'utc' }).setZone(zone).toFormat('h:mm a')}
                    {entry.clockOut && ` – ${DateTime.fromISO(entry.clockOut, { zone: 'utc' }).setZone(zone).toFormat('h:mm a')}`}
                  </div>
                </div>

                {/* Hours */}
                <div style={{
                  fontSize: '15px',
                  fontWeight: 600,
                  color: '#4e6b35',
                  flexShrink: 0
                }}>
                  {entry.totalHours ? `${entry.totalHours.toFixed(1)}h` : '—'}
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};

export default CalendarView;
