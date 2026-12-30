import { useState } from 'react';
import { DateTime } from 'luxon';
import { businessZone } from '@shared/time-zone.mjs';
import { formatInZone, hoursText, timeText } from '@shared/format.mjs';
import { summarizeHours } from '@shared/payroll.mjs';
import { SUNDAY_FIRST } from '@shared/weekdays.mjs';
import { colors } from '@shared/colors.mjs';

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
  const zone = businessZone(timezone);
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
    const date = formatInZone(entry.clockIn, zone, DATE_KEY_FORMAT);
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
  const selectedDateHours = summarizeHours(selectedEntries).totalHours;
  const selectedDateTime = selectedDateKey ? DateTime.fromFormat(selectedDateKey, DATE_KEY_FORMAT, { zone }) : null;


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
              backgroundColor: colors.page,
              color: colors.textBody,
              fontSize: '16px',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <span aria-hidden="true">‹</span>
          </button>
          <div style={{ fontSize: '18px', fontWeight: 700, color: colors.text }}>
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
              backgroundColor: colors.page,
              color: colors.textBody,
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
          {SUNDAY_FIRST.map((day) => (
            <div
              key={day.key}
              style={{
                textAlign: 'center',
                fontSize: '13px',
                fontWeight: 600,
                color: colors.textSoft,
                padding: '6px 0'
              }}
            >
              {day.short}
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
            const dayHours = summarizeHours(dayEntries).totalHours;

            return (
              <button
                key={index}
                onClick={() => setSelectedDateKey(dateKey)}
                aria-pressed={isSelected}
                aria-current={isToday ? 'date' : undefined}
                aria-label={`${day.toFormat('LLLL d, yyyy')}${isToday ? ' (today)' : ''}${dayHasEntries ? `, ${hoursText(dayHours)} hours logged` : ', no entries'}`}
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
                  backgroundColor: isSelected ? colors.brand : isToday ? colors.brandTint : 'transparent',
                  transition: 'background-color 0.15s'
                }}>
                  <span style={{
                    fontSize: '17px',
                    fontWeight: isToday || isSelected ? 600 : 400,
                    color: isSelected ? 'white' : !isCurrentMonth ? colors.textSoft : isToday ? colors.brand : colors.text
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
                    backgroundColor: colors.brand,
                    position: 'absolute',
                    bottom: '4px'
                  }} />
                )}
                {/* Hours badge for selected day */}
                {dayHasEntries && isSelected && (
                  <div style={{
                    fontSize: '11px',
                    color: colors.brand,
                    position: 'absolute',
                    bottom: '0px',
                    fontWeight: 600
                  }}>
                    {hoursText(dayHours)}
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
          borderBottom: `1px solid ${colors.page}`,
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <div>
            <div style={{ fontSize: '12px', color: colors.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              {selectedDateTime ? selectedDateTime.toFormat('EEEE') : 'Select a day'}
            </div>
            <div style={{ fontSize: '19px', fontWeight: 600, color: colors.text, marginTop: '2px' }}>
              {selectedDateTime ? selectedDateTime.toFormat('LLL d, yyyy') : ' '}
            </div>
          </div>
          {selectedEntries.length > 0 && (
            <div style={{
              backgroundColor: colors.brand,
              color: 'white',
              padding: '6px 12px',
              borderRadius: '14px',
              fontSize: '14px',
              fontWeight: 600
            }}>
              {hoursText(selectedDateHours)} hours
            </div>
          )}
        </div>

        {/* Entries List */}
        <div style={{ maxHeight: '320px', overflowY: 'auto' }}>
          {selectedEntries.length === 0 ? (
            <div style={{
              padding: '32px 20px',
              textAlign: 'center',
              color: colors.textSoft
            }}>
              <div style={{ fontSize: '14px' }}>No entries for this day</div>
            </div>
          ) : (
            selectedEntries.map((entry, index) => (
              <div
                key={entry.id || index}
                style={{
                  padding: '14px 20px',
                  borderBottom: index < selectedEntries.length - 1 ? `1px solid ${colors.page}` : 'none',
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
                  backgroundColor: entry.type === 'tutoring' ? colors.brand : entry.type === 'admin' ? colors.textMuted : colors.brand,
                  flexShrink: 0
                }} />

                {/* Entry Info */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{
                    fontSize: '15px',
                    fontWeight: 600,
                    color: colors.text,
                    textTransform: 'capitalize'
                  }}>
                    {entry.type}
                    {entry.studentName && (
                      <span style={{ fontWeight: 400, color: colors.textMuted }}> • {entry.studentName}</span>
                    )}
                  </div>
                  <div style={{ fontSize: '13px', color: colors.textSoft, marginTop: '3px' }}>
                    {timeText(entry.clockIn, zone)}
                    {entry.clockOut && ` – ${timeText(entry.clockOut, zone)}`}
                  </div>
                </div>

                {/* Hours */}
                <div style={{
                  fontSize: '15px',
                  fontWeight: 600,
                  color: colors.brand,
                  flexShrink: 0
                }}>
                  {entry.totalHours ? `${hoursText(entry.totalHours)}` : '—'}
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
