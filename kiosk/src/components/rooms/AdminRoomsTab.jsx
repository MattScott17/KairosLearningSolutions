import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useConfirm from '../../hooks/useConfirm';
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
import { WEEKDAY_ABBREVIATIONS } from '../../constants/schedule';

const recurrenceOptions = [
  { value: 'once', label: 'Once' },
  { value: 'daily', label: 'Every Day' },
  { value: 'weekdays', label: 'Weekdays' },
  { value: 'weekends', label: 'Weekends' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'custom', label: 'Custom' }
];

const bookableRooms = ROOMS.filter((room) => room.bookable);

const formatSingleTime = (hour) => (
  hour < 12 ? `${hour}:00 AM` : hour === 12 ? '12:00 PM' : `${hour - 12}:00 PM`
);

const buildSelectTriggerStyle = (inputStyle) => ({
  ...inputStyle,
  backgroundColor: 'white',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: '12px',
  fontWeight: 500,
  color: '#111827',
  boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
  cursor: 'pointer',
  textAlign: 'left'
});

const dropdownMenuStyle = {
  position: 'absolute',
  top: 'calc(100% + 8px)',
  left: 0,
  right: 0,
  backgroundColor: 'white',
  border: '1px solid #d1d5db',
  borderRadius: '14px',
  boxShadow: '0 16px 38px rgba(15, 23, 42, 0.18)',
  padding: '8px',
  zIndex: 30,
  maxHeight: '260px',
  overflowY: 'auto'
};

const fieldLabelStyle = {
  display: 'block',
  fontSize: '13px',
  fontWeight: 700,
  color: '#374151',
  marginBottom: '8px'
};

const FormSelect = ({ value, options, onChange, style, placeholder }) => {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;

    const handlePointerDown = (event) => {
      if (!wrapperRef.current?.contains(event.target)) {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
    };
  }, [open]);

  const selectedOption = options.find((option) => String(option.value) === String(value));

  return (
    <div ref={wrapperRef} style={{ position: 'relative' }}>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={selectedOption?.label ? `${placeholder || 'Select'}: ${selectedOption.label}` : placeholder}
        style={style}
      >
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {selectedOption?.label || placeholder}
        </span>
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          style={{
            color: '#6b7280',
            flexShrink: 0,
            transform: open ? 'rotate(180deg)' : 'rotate(0deg)',
            transition: 'transform 0.15s ease'
          }}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div role="listbox" style={dropdownMenuStyle}>
          {options.map((option) => {
            const selected = String(option.value) === String(value);

            return (
              <button
                key={option.value}
                type="button"
                role="option"
                aria-selected={selected}
                onClick={() => {
                  onChange(option.value);
                  setOpen(false);
                }}
                style={{
                  width: '100%',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  border: 'none',
                  backgroundColor: selected ? '#ecfdf5' : 'transparent',
                  color: selected ? '#166534' : '#111827',
                  fontSize: '14px',
                  fontWeight: selected ? 700 : 500,
                  textAlign: 'left',
                  cursor: 'pointer'
                }}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

const AdminRoomsTab = ({
  user,
  isMobile,
  cardStyle,
  inputStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  timezone
}) => {
  const confirm = useConfirm();
  const [bookings, setBookings] = useState([]);
  const [rules, setRules] = useState([]);
  const [loading, setLoading] = useState(true);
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

  const selectStyle = buildSelectTriggerStyle(inputStyle);
  const roomOptions = useMemo(() => (
    bookableRooms.map((room) => ({ value: room.id, label: room.label }))
  ), []);
  const startHourOptions = useMemo(() => (
    Array.from({ length: 14 }, (_, index) => {
      const hour = index + 7;
      return { value: hour, label: formatSingleTime(hour) };
    })
  ), []);
  const endHourOptions = useMemo(() => (
    Array.from({ length: 14 }, (_, index) => {
      const hour = index + 8;
      return {
        value: hour,
        label: formatSingleTime(hour)
      };
    }).filter((option) => option.value > form.startHour)
  ), [form.startHour]);
  const recurrenceDropdownOptions = useMemo(() => (
    recurrenceOptions.map((option) => ({ value: option.value, label: option.label }))
  ), []);
  const selectedRoomLabel = roomOptions.find((option) => option.value === form.roomId)?.label || 'Room';
  const selectedRecurrenceLabel = recurrenceDropdownOptions.find((option) => option.value === form.recurrenceType)?.label || 'Once';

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

  useEffect(() => {
    if (form.endHour > form.startHour) return;

    setForm((current) => ({
      ...current,
      endHour: current.startHour + 1
    }));
  }, [form.startHour, form.endHour]);

  const showSuccess = (message) => {
    setSuccess(message);
    setTimeout(() => setSuccess(''), 3000);
  };

  const handleCreateRule = async (event) => {
    event.preventDefault();
    setError('');

    if (form.recurrenceType === 'custom' && form.recurrenceDays.length === 0) {
      setError('Select at least one day for a custom recurrence.');
      return;
    }

    setSubmitting(true);
    try {
      await createRoomBlockRule({
        roomId: form.roomId,
        title: form.title,
        startHour: Number(form.startHour),
        endHour: Number(form.endHour),
        recurrenceType: form.recurrenceType,
        recurrenceDays: form.recurrenceType === 'custom' ? form.recurrenceDays : [],
        startDate: form.startDate,
        endDate: form.endDate || null,
        currentUser: user,
        timezone
      });

      setForm((current) => ({
        ...current,
        title: '',
        recurrenceType: 'once',
        recurrenceDays: [],
        startDate: getTodayInTimezone(timezone),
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

  const handleDeleteRule = async (ruleId, rule) => {
    const label = rule?.title || 'this room block';
    if (!(await confirm({
      title: 'Delete room block?',
      message: `Delete "${label}"? This removes it and all its upcoming instances (up to 90 days out). This cannot be undone.`,
      confirmLabel: 'Delete',
      tone: 'danger'
    }))) {
      return;
    }

    setError('');
    try {
      await deleteRoomBlockRule({ ruleId, currentUser: user });
      await loadData();
      showSuccess('Room block deleted.');
    } catch (err) {
      setError(err.message || 'Failed to delete room block.');
    }
  };

  const handleCancelBooking = async (bookingId, booking) => {
    const room = ROOMS.find((item) => item.id === booking?.roomId);
    const label = room?.label || booking?.roomId || 'this room';
    if (!(await confirm({
      title: 'Cancel booking?',
      message: `Cancel ${booking?.employeeName ? `${booking.employeeName}'s` : 'this'} booking for ${label}${booking?.date ? ` on ${booking.date}` : ''}? This cannot be undone.`,
      confirmLabel: 'Cancel booking',
      tone: 'danger'
    }))) {
      return;
    }
    setError('');
    try {
      await cancelRoomReservation({ bookingId, currentUser: user });
      await loadData();
      showSuccess('Booking canceled.');
    } catch (err) {
      setError(err.message || 'Failed to cancel booking.');
    }
  };

  return (
    <div style={{ display: 'grid', gap: '24px' }}>
      {(error || success) && (
        // Sticky, same reasoning as AdminPanel's own alert banners — the
        // Admin Blocks/Upcoming Bookings lists below can run long, and an
        // action taken on a row near the bottom must not leave this
        // confirmation scrolled out of view above.
        <div style={{
          ...cardStyle,
          position: 'sticky',
          top: '12px',
          zIndex: 20,
          border: `1px solid ${error ? '#fecaca' : '#bbf7d0'}`,
          backgroundColor: error ? '#fef2f2' : '#f0fdf4',
          color: error ? '#b91c1c' : '#166534',
          boxShadow: '0 2px 8px rgba(0,0,0,0.08)'
        }}>
          {error || success}
        </div>
      )}

      <div style={cardStyle}>
        <div style={{ fontSize: '18px', fontWeight: 700, color: '#111827', marginBottom: '16px' }}>
          Create Room Block
        </div>
        <div style={{
          marginBottom: '18px',
          padding: '12px 14px',
          borderRadius: '14px',
          backgroundColor: '#f8fafc',
          border: '1px solid #e5e7eb',
          color: '#475569',
          fontSize: '14px'
        }}>
          <strong style={{ color: '#111827' }}>Summary:</strong>{' '}
          {selectedRoomLabel} from {formatHourLabel(form.startHour).split(' - ')[0]} to {endHourOptions.find((option) => option.value === form.endHour)?.label} · {selectedRecurrenceLabel}
        </div>

        <form onSubmit={handleCreateRule} style={{ display: 'grid', gap: '14px' }}>
          <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '14px' }}>
            <div>
              <label style={fieldLabelStyle}>Room</label>
              <FormSelect
                value={form.roomId}
                onChange={(nextValue) => setForm((current) => ({ ...current, roomId: nextValue }))}
                options={roomOptions}
                style={selectStyle}
                placeholder="Select room"
              />
            </div>

            <div>
              <label style={fieldLabelStyle}>Reason</label>
              <input
                value={form.title}
                onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))}
                placeholder="Example: Reading intervention"
                style={inputStyle}
              />
            </div>
          </div>

          <div>
            <label style={fieldLabelStyle}>Time Block</label>
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr auto 1fr', gap: '12px', alignItems: 'end' }}>
              <div>
                <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '6px' }}>Start time</div>
                <FormSelect
                  value={form.startHour}
                  onChange={(nextValue) => {
                    const startHour = Number(nextValue);
                    setForm((current) => ({
                      ...current,
                      startHour,
                      endHour: current.endHour <= startHour ? startHour + 1 : current.endHour
                    }));
                  }}
                  options={startHourOptions}
                  style={selectStyle}
                  placeholder="Start time"
                />
              </div>

              <div style={{
                paddingBottom: '12px',
                color: '#9ca3af',
                fontSize: '20px',
                fontWeight: 700,
                textAlign: 'center'
              }}>
                →
              </div>

              <div>
                <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '6px' }}>End time</div>
                <FormSelect
                  value={form.endHour}
                  onChange={(nextValue) => setForm((current) => ({ ...current, endHour: Number(nextValue) }))}
                  options={endHourOptions}
                  style={selectStyle}
                  placeholder="End time"
                />
              </div>
            </div>
            <div style={{ marginTop: '8px', color: '#6b7280', fontSize: '12px' }}>
              Choose when the room should start being blocked and when it should open back up.
            </div>
          </div>

          <div>
            <label style={fieldLabelStyle}>Repeats</label>
            <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {recurrenceOptions.map((option) => {
                const selected = form.recurrenceType === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setForm((current) => ({ ...current, recurrenceType: option.value, recurrenceDays: option.value === 'custom' ? current.recurrenceDays : [] }))}
                    style={{
                      ...secondaryButtonStyle,
                      padding: '9px 14px',
                      backgroundColor: selected ? '#4e6b35' : '#f8fafc',
                      borderColor: selected ? '#4e6b35' : '#d1d5db',
                      color: selected ? 'white' : '#374151'
                    }}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          {form.recurrenceType === 'custom' && (
            <div>
              <label style={fieldLabelStyle}>Custom Days</label>
              <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
              {WEEKDAY_ABBREVIATIONS.map((label, index) => {
                const selected = form.recurrenceDays.includes(index);
                return (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={selected}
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
            </div>
          )}

          <div>
            <label style={fieldLabelStyle}>Date Range</label>
            <div style={{ display: 'grid', gridTemplateColumns: isMobile ? '1fr' : '1fr 1fr', gap: '14px' }}>
              <div>
                <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '6px' }}>Start date</div>
                <input
                  type="date"
                  value={form.startDate}
                  onChange={(event) => setForm((current) => ({ ...current, startDate: event.target.value }))}
                  style={inputStyle}
                />
              </div>
              <div>
                <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '6px' }}>End date (optional)</div>
                <input
                  type="date"
                  value={form.endDate}
                  onChange={(event) => setForm((current) => ({ ...current, endDate: event.target.value }))}
                  style={inputStyle}
                />
              </div>
            </div>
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
                    onClick={() => handleCancelBooking(booking.id, booking)}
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
              const isExpired = rule.endDate && rule.endDate < getTodayInTimezone(timezone);
              return (
                <div key={rule.id} style={{
                  border: '1px solid #e5e7eb',
                  borderRadius: '12px',
                  padding: '14px',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: isMobile ? 'stretch' : 'center',
                  flexDirection: isMobile ? 'column' : 'row',
                  gap: '12px',
                  opacity: isExpired ? 0.6 : 1
                }}>
                  <div>
                    <div style={{ fontWeight: 700, color: '#111827' }}>
                      {room?.label || rule.roomId} · {rule.title}
                      {isExpired && (
                        <span style={{
                          marginLeft: '8px',
                          fontSize: '11px',
                          fontWeight: 700,
                          color: '#b91c1c',
                          backgroundColor: '#fef2f2',
                          border: '1px solid #fecaca',
                          borderRadius: '6px',
                          padding: '2px 6px'
                        }}>
                          EXPIRED {rule.endDate}
                        </span>
                      )}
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
                    onClick={() => handleDeleteRule(rule.id, rule)}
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
