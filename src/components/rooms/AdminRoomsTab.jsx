import { useCallback, useEffect, useState } from 'react';
import {
  ROOMS,
  cancelRoomReservation,
  createRoomBlockRule,
  deleteRoomBlockRule,
  describeRecurrence,
  formatHourLabel,
  getAllBlockRules,
  getTodayInTimezone,
  getUpcomingBookings
} from '../../services/roomsService';

const recurrenceOptions = [
  { value: 'once', label: 'Once' },
  { value: 'daily', label: 'Every Day' },
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'weekends', label: 'Weekends' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'custom', label: 'Custom' }
];

const weekdayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const bookableRooms = ROOMS.filter((room) => room.bookable);

const AdminRoomsTab = ({
  isMobile,
  cardStyle,
  inputStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  timezone
}) => {
  const [bookings, setBookings] = useState([]);
  const [rules, setRules] = useState([]);
  const [loading, setLoading] = useState(true);
  const [adminPin, setAdminPin] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [form, setForm] = useState({
    roomId: bookableRooms[0]?.id || '',
    title: '',
    startHour: 9,
    endHour: 10,
    recurrenceType: 'once',
    recurrenceDays: [],
    startDate: getTodayInTimezone(timezone),
    endDate: ''
  });

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const today = getTodayInTimezone(timezone);
      const [nextBookings, nextRules] = await Promise.all([
        getUpcomingBookings(today),
        getAllBlockRules()
      ]);
      setBookings(nextBookings);
      setRules(nextRules);
      setError('');
    } catch (err) {
      setError(err.message || 'Failed to load room data.');
    } finally {
      setLoading(false);
    }
  }, [timezone]);

  useEffect(() => {
    setForm((current) => ({
      ...current,
      startDate: getTodayInTimezone(timezone)
    }));
    loadData();
  }, [timezone, loadData]);

  const showSuccess = (message) => {
    setSuccess(message);
    setTimeout(() => setSuccess(''), 3000);
  };

  const requireAdminPin = () => {
    if (!adminPin.trim()) {
      throw new Error('Enter your admin PIN first.');
    }
  };

  const handleCreateRule = async (event) => {
    event.preventDefault();
    setSubmitting(true);
    setError('');

    try {
      requireAdminPin();
      await createRoomBlockRule({
        roomId: form.roomId,
        title: form.title,
        startHour: Number(form.startHour),
        endHour: Number(form.endHour),
        recurrenceType: form.recurrenceType,
        recurrenceDays: form.recurrenceType === 'custom' ? form.recurrenceDays : [],
        startDate: form.startDate,
        endDate: form.endDate || null,
        adminPin
      });

      setForm((current) => ({
        ...current,
        title: '',
        recurrenceType: 'once',
        recurrenceDays: [],
        endDate: ''
      }));
      await loadData();
      showSuccess('Room block created.');
    } catch (err) {
      setError(err.message || 'Failed to create room block.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteRule = async (ruleId) => {
    setError('');
    try {
      requireAdminPin();
      await deleteRoomBlockRule({ ruleId, adminPin });
      await loadData();
      showSuccess('Room block deleted.');
    } catch (err) {
      setError(err.message || 'Failed to delete room block.');
    }
  };

  const handleCancelBooking = async (bookingId) => {
    setError('');
    try {
      requireAdminPin();
      await cancelRoomReservation({ bookingId, pin: adminPin });
      await loadData();
      showSuccess('Booking canceled.');
    } catch (err) {
      setError(err.message || 'Failed to cancel booking.');
    }
  };

  return (
    <div style={{ display: 'grid', gap: '24px' }}>
      {(error || success) && (
        <div style={{
          ...cardStyle,
          border: `1px solid ${error ? '#fecaca' : '#bbf7d0'}`,
          backgroundColor: error ? '#fef2f2' : '#f0fdf4',
          color: error ? '#b91c1c' : '#166534'
        }}>
          {error || success}
        </div>
      )}

      <div style={cardStyle}>
        <div style={{ fontSize: '18px', fontWeight: 700, color: '#111827', marginBottom: '8px' }}>
          Admin PIN
        </div>
        <div style={{ color: '#6b7280', fontSize: '14px', marginBottom: '14px' }}>
          Enter your owner PIN once here to create room blocks or cancel any booking.
        </div>
        <input
          value={adminPin}
          onChange={(event) => setAdminPin(event.target.value)}
          placeholder="Owner PIN"
          maxLength={4}
          style={{ ...inputStyle, maxWidth: '220px' }}
        />
      </div>

      <div style={cardStyle}>
        <div style={{ fontSize: '18px', fontWeight: 700, color: '#111827', marginBottom: '16px' }}>
          Create Room Block
        </div>

        <form onSubmit={handleCreateRule} style={{ display: 'grid', gap: '14px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '14px' }}>
            <select
              value={form.roomId}
              onChange={(event) => setForm((current) => ({ ...current, roomId: event.target.value }))}
              style={inputStyle}
            >
              {bookableRooms.map((room) => (
                <option key={room.id} value={room.id}>{room.label}</option>
              ))}
            </select>

            <input
              value={form.title}
              onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
              placeholder="Reason or title"
              style={inputStyle}
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr 1fr', gap: '14px' }}>
            <select
              value={form.startHour}
              onChange={(event) => {
                const startHour = Number(event.target.value);
                setForm((current) => ({
                  ...current,
                  startHour,
                  endHour: current.endHour <= startHour ? startHour + 1 : current.endHour
                }));
              }}
              style={inputStyle}
            >
              {Array.from({ length: 14 }, (_, index) => index + 7).map((hour) => (
                <option key={hour} value={hour}>{formatHourLabel(hour)}</option>
              ))}
            </select>

            <select
              value={form.endHour}
              onChange={(event) => setForm((current) => ({ ...current, endHour: Number(event.target.value) }))}
              style={inputStyle}
            >
              {Array.from({ length: 14 }, (_, index) => index + 8).map((hour) => (
                <option key={hour} value={hour}>{hour < 12 ? `${hour}:00 AM` : hour === 12 ? '12:00 PM' : `${hour - 12}:00 PM`}</option>
              ))}
            </select>

            <select
              value={form.recurrenceType}
              onChange={(event) => setForm((current) => ({ ...current, recurrenceType: event.target.value }))}
              style={inputStyle}
            >
              {recurrenceOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>

          {form.recurrenceType === 'custom' && (
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {weekdayLabels.map((label, index) => {
                const selected = form.recurrenceDays.includes(index);
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => {
                      setForm((current) => ({
                        ...current,
                        recurrenceDays: selected
                          ? current.recurrenceDays.filter((day) => day !== index)
                          : [...current.recurrenceDays, index].sort((a, b) => a - b)
                      }));
                    }}
                    style={{
                      ...secondaryButtonStyle,
                      padding: '8px 12px',
                      backgroundColor: selected ? '#4e6b35' : secondaryButtonStyle.backgroundColor,
                      color: selected ? 'white' : secondaryButtonStyle.color
                    }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '14px' }}>
            <input
              type="date"
              value={form.startDate}
              onChange={(event) => setForm((current) => ({ ...current, startDate: event.target.value }))}
              style={inputStyle}
            />
            <input
              type="date"
              value={form.endDate}
              onChange={(event) => setForm((current) => ({ ...current, endDate: event.target.value }))}
              style={inputStyle}
            />
          </div>

          <div>
            <button
              type="submit"
              disabled={submitting}
              style={{ ...primaryButtonStyle, opacity: submitting ? 0.7 : 1 }}
            >
              {submitting ? 'Saving...' : 'Create Block'}
            </button>
          </div>
        </form>
      </div>

      <div style={cardStyle}>
        <div style={{ fontSize: '18px', fontWeight: 700, color: '#111827', marginBottom: '16px' }}>
          Upcoming Bookings
        </div>

        {loading ? (
          <div style={{ color: '#6b7280' }}>Loading bookings...</div>
        ) : bookings.length === 0 ? (
          <div style={{ color: '#6b7280' }}>No upcoming room bookings.</div>
        ) : (
          <div style={{ display: 'grid', gap: '12px' }}>
            {bookings.map((booking) => {
              const room = ROOMS.find((item) => item.id === booking.roomId);
              return (
                <div key={booking.id} style={{
                  border: '1px solid #e5e7eb',
                  borderRadius: '12px',
                  padding: '14px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: isMobile ? 'stretch' : 'center',
                  flexDirection: isMobile ? 'column' : 'row',
                  gap: '12px'
                }}>
                  <div>
                    <div style={{ fontWeight: 700, color: '#111827' }}>
                      {room?.label || booking.roomId}
                    </div>
                    <div style={{ marginTop: '4px', color: '#6b7280', fontSize: '14px' }}>
                      {booking.date} · {formatHourLabel(booking.startHour)}
                    </div>
                    <div style={{ marginTop: '4px', color: '#374151', fontSize: '14px' }}>
                      Booked by {booking.employeeName}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleCancelBooking(booking.id)}
                    style={{ ...secondaryButtonStyle, color: '#b91c1c' }}
                  >
                    Cancel
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>

      <div style={cardStyle}>
        <div style={{ fontSize: '18px', fontWeight: 700, color: '#111827', marginBottom: '16px' }}>
          Admin Blocks
        </div>

        {loading ? (
          <div style={{ color: '#6b7280' }}>Loading room blocks...</div>
        ) : rules.length === 0 ? (
          <div style={{ color: '#6b7280' }}>No active room blocks.</div>
        ) : (
          <div style={{ display: 'grid', gap: '12px' }}>
            {rules.map((rule) => {
              const room = ROOMS.find((item) => item.id === rule.roomId);
              return (
                <div key={rule.id} style={{
                  border: '1px solid #e5e7eb',
                  borderRadius: '12px',
                  padding: '14px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: isMobile ? 'stretch' : 'center',
                  flexDirection: isMobile ? 'column' : 'row',
                  gap: '12px'
                }}>
                  <div>
                    <div style={{ fontWeight: 700, color: '#111827' }}>
                      {room?.label || rule.roomId} · {rule.title}
                    </div>
                    <div style={{ marginTop: '4px', color: '#6b7280', fontSize: '14px' }}>
                      {formatHourLabel(rule.startHour).split(' - ')[0]} - {formatHourLabel(rule.endHour - 1).split(' - ')[1]}
                    </div>
                    <div style={{ marginTop: '4px', color: '#374151', fontSize: '14px' }}>
                      {describeRecurrence(rule)}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleDeleteRule(rule.id)}
                    style={{ ...secondaryButtonStyle, color: '#b91c1c' }}
                  >
                    Delete
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminRoomsTab;
