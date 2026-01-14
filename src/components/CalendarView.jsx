import { useState, useEffect } from 'react';
import { format, startOfMonth, endOfMonth, eachDayOfInterval, isSameDay, isSameMonth, startOfWeek, endOfWeek } from 'date-fns';
import Button from './Button';

const CalendarView = ({ entries, onClose }) => {
  const [currentDate, setCurrentDate] = useState(new Date());

  // Get calendar days for the current month view
  const monthStart = startOfMonth(currentDate);
  const monthEnd = endOfMonth(currentDate);
  const calendarStart = startOfWeek(monthStart, { weekStartsOn: 0 }); // Start on Sunday
  const calendarEnd = endOfWeek(monthEnd, { weekStartsOn: 0 });

  const calendarDays = eachDayOfInterval({ start: calendarStart, end: calendarEnd });

  // Group entries by date
  const entriesByDate = {};
  entries.forEach(entry => {
    const date = format(new Date(entry.clockIn), 'yyyy-MM-dd');
    if (!entriesByDate[date]) {
      entriesByDate[date] = [];
    }
    entriesByDate[date].push(entry);
  });

  const getDayInfo = (day) => {
    const dateKey = format(day, 'yyyy-MM-dd');
    const dayEntries = entriesByDate[dateKey] || [];

    if (dayEntries.length === 0) return null;

    const totalHours = dayEntries.reduce((sum, entry) => sum + (entry.totalHours || 0), 0);
    return {
      count: dayEntries.length,
      hours: totalHours,
      entries: dayEntries
    };
  };

  const goToPreviousMonth = () => {
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1));
  };

  const goToNextMonth = () => {
    setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1));
  };

  const goToToday = () => {
    setCurrentDate(new Date());
  };

  return (
    <div className="bg-white rounded-lg">
      {/* Header */}
      <div className="flex items-center justify-between mb-6">
        <h2 className="text-2xl font-bold text-gray-900">
          {format(currentDate, 'MMMM yyyy')}
        </h2>
        <div className="flex gap-2">
          <button
            onClick={goToPreviousMonth}
            className="px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg font-semibold"
          >
            ←
          </button>
          <button
            onClick={goToToday}
            className="px-4 py-2 bg-blue-100 hover:bg-blue-200 text-blue-700 rounded-lg font-semibold"
          >
            Today
          </button>
          <button
            onClick={goToNextMonth}
            className="px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg font-semibold"
          >
            →
          </button>
        </div>
      </div>

      {/* Calendar Grid */}
      <div className="grid grid-cols-7 gap-2">
        {/* Day headers */}
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map(day => (
          <div key={day} className="text-center font-semibold text-gray-600 py-2">
            {day}
          </div>
        ))}

        {/* Calendar days */}
        {calendarDays.map((day, index) => {
          const dayInfo = getDayInfo(day);
          const isToday = isSameDay(day, new Date());
          const isCurrentMonth = isSameMonth(day, currentDate);

          return (
            <div
              key={index}
              className={`min-h-24 p-2 border rounded-lg ${
                !isCurrentMonth ? 'bg-gray-50 text-gray-400' : 'bg-white'
              } ${isToday ? 'border-blue-500 border-2' : 'border-gray-200'}`}
            >
              <div className={`text-sm font-semibold mb-1 ${isToday ? 'text-blue-600' : ''}`}>
                {format(day, 'd')}
              </div>

              {dayInfo && (
                <div className="space-y-1">
                  <div className="text-xs bg-green-100 text-green-800 px-2 py-1 rounded font-semibold">
                    {dayInfo.hours.toFixed(1)} hrs
                  </div>
                  <div className="text-xs text-gray-600">
                    {dayInfo.count} {dayInfo.count === 1 ? 'entry' : 'entries'}
                  </div>

                  {/* Show entry types */}
                  <div className="space-y-1">
                    {dayInfo.entries.slice(0, 2).map((entry, idx) => (
                      <div
                        key={idx}
                        className={`text-xs px-1 py-0.5 rounded ${
                          entry.type === 'tutoring'
                            ? 'bg-blue-50 text-blue-700'
                            : 'bg-purple-50 text-purple-700'
                        }`}
                      >
                        {entry.type === 'tutoring' && entry.studentName
                          ? entry.studentName.substring(0, 10)
                          : entry.type}
                      </div>
                    ))}
                    {dayInfo.entries.length > 2 && (
                      <div className="text-xs text-gray-500">
                        +{dayInfo.entries.length - 2} more
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Legend */}
      <div className="mt-6 flex items-center gap-6 text-sm">
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 bg-blue-50 border border-blue-200 rounded"></div>
          <span>Tutoring</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 bg-purple-50 border border-purple-200 rounded"></div>
          <span>Teaching</span>
        </div>
        <div className="flex items-center gap-2">
          <div className="w-4 h-4 border-2 border-blue-500 rounded"></div>
          <span>Today</span>
        </div>
      </div>

      {/* Close button */}
      <div className="mt-6">
        <Button onClick={onClose} variant="secondary" fullWidth>
          Close Calendar
        </Button>
      </div>
    </div>
  );
};

export default CalendarView;
