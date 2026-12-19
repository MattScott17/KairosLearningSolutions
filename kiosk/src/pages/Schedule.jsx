import { useState, useEffect, useCallback, useMemo } from 'react';
import useConfirm from '../hooks/useConfirm';
import { Calendar, luxonLocalizer, Views } from 'react-big-calendar';
import 'react-big-calendar/lib/css/react-big-calendar.css';
import '../styles/schedule-calendar.css';
import { DateTime } from 'luxon';
import { RRule } from 'rrule';
import Modal from '../components/Modal';
import Notice from '../components/ui/Notice';
import {
  listCalendarEvents,
  createCalendarEvent,
  updateCalendarEvent,
  deleteCalendarEvent,
  reserveEventRoomSlot
} from '../services/calendarService';
import {
  ROOMS, OPERATING_HOURS, formatHourLabel, cancelRoomReservation, normalizeTimezone,
  getTodayInTimezone, subscribeToRoomData, getHourStatus
} from '../services/roomsService';
import { getSettings } from '../services/settingsService';
import { isAdmin } from '../services/authService';
import { cardStyle, inputStyle, labelStyle } from '../styles/common';

// Week/day views default to operating hours instead of the full 24h, which
// otherwise wastes ~40% of the grid on empty overnight rows. The window is
// widened to fit any loaded event (long events, legacy events, or a viewer
// whose browser timezone differs from the business's — the grid lays out in
// browser-local time) so nothing gets clipped out of the time grid.
const getCalendarTimeRange = (events) => {
  let startHour = OPERATING_HOURS.start;
  let endHour = OPERATING_HOURS.end;
  events.forEach(({ start, end }) => {
    if (start.toDateString() !== end.toDateString()) {
      startHour = 0;
      endHour = 24;
      return;
    }
    startHour = Math.min(startHour, start.getHours());
    endHour = Math.max(endHour, end.getHours() + (end.getMinutes() > 0 ? 1 : 0));
  });
  return {
    min: new Date(1970, 0, 1, startHour, 0),
    max: endHour >= 24 ? new Date(1970, 0, 1, 23, 59) : new Date(1970, 0, 1, endHour, 0)
  };
};

const localizer = luxonLocalizer(DateTime, { firstDayOfWeek: 1 }); // Monday-first, matching this app's DAYS convention elsewhere

const EVENT_TYPE_LABELS = { session: 'Tutoring Session', tour: 'Tour', freeform: 'Event' };

const RECURRENCE_OPTIONS = [
  { value: '', label: 'Does not repeat' },
  { value: 'daily', label: 'Daily' },
  { value: 'weekly', label: 'Weekly' },
  { value: 'custom', label: 'Custom days' }
];

const WEEKDAY_OPTIONS = [
  { key: 'MO', label: 'Mon', rrule: RRule.MO },
  { key: 'TU', label: 'Tue', rrule: RRule.TU },
  { key: 'WE', label: 'Wed', rrule: RRule.WE },
  { key: 'TH', label: 'Thu', rrule: RRule.TH },
  { key: 'FR', label: 'Fri', rrule: RRule.FR },
  { key: 'SA', label: 'Sat', rrule: RRule.SA },
  { key: 'SU', label: 'Sun', rrule: RRule.SU }
];

const HOURS = Array.from(
  { length: OPERATING_HOURS.end - OPERATING_HOURS.start },
  (_, i) => OPERATING_HOURS.start + i
);

const EVENT_COLORS = [
  { value: '#4e6b35', label: 'Green' },
  { value: '#2563eb', label: 'Blue' },
  { value: '#7c3aed', label: 'Purple' },
  { value: '#d97706', label: 'Orange' },
  { value: '#dc2626', label: 'Red' }
];

const primaryButtonStyle = (disabled) => ({
  padding: '14px 18px',
  borderRadius: '10px',
  border: 'none',
  fontSize: '15px',
  fontWeight: 600,
  cursor: disabled ? 'default' : 'pointer',
  backgroundColor: '#4e6b35',
  color: 'white',
  opacity: disabled ? 0.6 : 1,
  minHeight: '48px'
});

const secondaryButtonStyle = {
  padding: '12px 16px',
  borderRadius: '10px',
  border: '1px solid #d1d5db',
  background: 'white',
  fontSize: '14px',
  fontWeight: 600,
  cursor: 'pointer',
  color: '#374151',
  minHeight: '48px'
};

const dangerButtonStyle = {
  ...secondaryButtonStyle,
  border: 'none',
  background: '#dc2626',
  color: 'white'
};

const EMPTY_FORM = {
  title: '',
  color: EVENT_COLORS[0].value,
  startDate: DateTime.now().toFormat('yyyy-MM-dd'),
  startHour: OPERATING_HOURS.start,
  durationMinutes: 60,
  recurrenceType: '',
  recurrenceDays: [],
  endDate: '',
  showToParents: false
};

// Ticked events show on the parent portal's calendar. Everything else on
// this calendar stays staff-only.
const ShowToParentsField = ({ id, checked, onChange }) => (
  <label htmlFor={id} style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', fontSize: '14px', color: '#374151', cursor: 'pointer' }}>
    <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ marginTop: '3px', width: '18px', height: '18px' }} />
    <span>
      <strong>Show to parents</strong>
      <span style={{ display: 'block', color: '#4b5563', fontSize: '13px' }}>Families see this on their portal calendar. Leave it off for staff-only events.</span>
    </span>
  </label>
);

// Builds an RFC5545 rrule string (with DTSTART embedded) from the create
// form's fields — the server only ever reads calendar DATES out of this
// (see functions/index.js's buildCalendarEventInstancesForSeries comment),
// applying its own startHour/durationMinutes template, so the exact
// UTC-midnight anchor here just needs to land on the right calendar day.
const buildRruleString = (form) => {
  const [year, month, day] = form.startDate.split('-').map(Number);
  const dtstart = new Date(Date.UTC(year, month - 1, day));
  const until = form.endDate
    ? (() => {
      const [y, m, d] = form.endDate.split('-').map(Number);
      return new Date(Date.UTC(y, m - 1, d, 23, 59, 59));
    })()
    : undefined;

  if (form.recurrenceType === 'daily') {
    return new RRule({ freq: RRule.DAILY, dtstart, until }).toString();
  }
  if (form.recurrenceType === 'weekly') {
    const weekday = WEEKDAY_OPTIONS[(dtstart.getUTCDay() + 6) % 7].rrule;
    return new RRule({ freq: RRule.WEEKLY, dtstart, until, byweekday: [weekday] }).toString();
  }
  if (form.recurrenceType === 'custom') {
    const byweekday = WEEKDAY_OPTIONS.filter((d) => form.recurrenceDays.includes(d.key)).map((d) => d.rrule);
    return new RRule({ freq: RRule.WEEKLY, dtstart, until, byweekday }).toString();
  }
  return null;
};

const Schedule = ({ user, onBack }) => {
  const confirm = useConfirm();
  const [events, setEvents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [view, setView] = useState(Views.WEEK);
  const [date, setDate] = useState(new Date());

  const [selectedEvent, setSelectedEvent] = useState(null);
  const [editingOccurrence, setEditingOccurrence] = useState(false);
  const [pendingSeriesAction, setPendingSeriesAction] = useState(null); // { action: 'edit' | 'delete' }

  const [roomId, setRoomId] = useState('');
  const [savingRoom, setSavingRoom] = useState(false);
  // Rooms already booked/blocked for the selected event's hour range — fed
  // to the room picker below so a conflict is visible BEFORE the staff
  // member commits, not just as an "already-exists" error after they hit
  // Reserve Room (reserveEventRoomSlot's transaction still has the final
  // say, this is purely an upfront hint against a race with someone else
  // booking the same slot in between).
  const [roomAvailability, setRoomAvailability] = useState({ bookings: [], blocks: [] });

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createForm, setCreateForm] = useState(EMPTY_FORM);
  const [editForm, setEditForm] = useState(EMPTY_FORM);
  const [editBaseline, setEditBaseline] = useState(null);
  const [saving, setSaving] = useState(false);

  // Falls back to the browser's local zone only until the business's
  // configured timezone (settings.timezone) loads — every room-reservation
  // date/hour computation below must land on the business's calendar day
  // and hour, not the viewing browser's, since that's what
  // reserveEventRoomSlot/OPERATING_HOURS enforce server-side. A kiosk
  // browser running in a different zone than the business (or the app
  // opened remotely) would otherwise silently reserve the wrong hour, or
  // create a new event on the wrong calendar day near midnight.
  const [timezone, setTimezone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone);

  useEffect(() => {
    let cancelled = false;
    getSettings().then((settings) => {
      if (cancelled) return;
      setTimezone(normalizeTimezone(settings?.timezone));
    }).catch((err) => {
      console.error('Failed to load app timezone, defaulting to browser local:', err);
    });
    return () => { cancelled = true; };
  }, []);

  const owner = isAdmin(user);

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const data = await listCalendarEvents(user);
      setEvents(data);
    } catch (err) {
      console.error('Failed to load calendar events:', err);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  useEffect(() => {
    if (!success && !error) return undefined;
    const timeout = setTimeout(() => {
      setSuccess('');
      setError('');
    }, 4000);
    return () => clearTimeout(timeout);
  }, [success, error]);

  const calendarEvents = useMemo(() => events.map((event) => ({
    ...event,
    start: new Date(event.start),
    end: new Date(event.end)
  })), [events]);

  const calendarTimeRange = useMemo(() => getCalendarTimeRange(calendarEvents), [calendarEvents]);

  const eventPropGetter = useCallback((event) => ({
    style: {
      backgroundColor: event.color || '#4e6b35',
      borderRadius: '6px',
      border: 'none',
      color: 'white'
    }
  }), []);

  const closeDetail = () => {
    setSelectedEvent(null);
    setEditingOccurrence(false);
    setEditBaseline(null);
    setPendingSeriesAction(null);
    setRoomId('');
  };

  // Backdrop click, Escape, the header ×, and the modal-level Cancel all
  // route here while an occurrence edit is in progress — same discard-guard
  // pattern as closeCreateModal above. editBaseline is what startEditing
  // Occurrence loaded the form with, so any difference means real unsaved
  // edits. Only relevant while editingOccurrence is true; otherwise there's
  // nothing to discard and this behaves exactly like the plain closeDetail.
  const closeDetailModal = async () => {
    if (editingOccurrence && editBaseline) {
      const isDirty = editForm.title.trim() !== editBaseline.title
        || editForm.color !== editBaseline.color
        || String(editForm.startHour) !== String(editBaseline.startHour)
        || String(editForm.durationMinutes) !== String(editBaseline.durationMinutes)
        || Boolean(editForm.showToParents) !== Boolean(editBaseline.showToParents);
      if (isDirty && !(await confirm({
        title: 'Discard event changes?',
        message: 'Discard your changes to this event?',
        tone: 'discard'
      }))) {
        return;
      }
    }
    closeDetail();
  };

  const openDetail = (event) => {
    setSelectedEvent(event);
    setRoomId(event.roomId || '');
    setEditingOccurrence(false);
    setPendingSeriesAction(null);
  };

  // The event's own hours, rounded up to whole hours, per this feature's
  // "round duration up to whole hours" rule — matches what
  // reserveEventRoomSlot itself will book. Returns null for an event that
  // crosses midnight (start and end on different calendar days) — hour
  // arithmetic alone can't represent that correctly, and
  // reserveEventRoomSlot only accepts a single `date` anyway, so a
  // midnight-crossing event structurally can't be room-reserved today.
  const eventHourRange = (event) => {
    const zonedStart = DateTime.fromJSDate(event.start).setZone(timezone);
    const zonedEnd = DateTime.fromJSDate(event.end).setZone(timezone);
    if (zonedStart.toFormat('yyyy-MM-dd') !== zonedEnd.toFormat('yyyy-MM-dd')) return null;

    const startHour = zonedStart.hour;
    const endMinutesTotal = zonedEnd.hour * 60 + zonedEnd.minute;
    const endHour = Math.ceil(endMinutesTotal / 60);
    return { startHour, endHour: Math.max(endHour, startHour + 1) };
  };

  // Live room-availability feed for whichever event is open in the detail
  // modal, so the room picker can mark rooms that are already taken before
  // the staff member tries to reserve one.
  useEffect(() => {
    if (!selectedEvent || selectedEvent.roomId) {
      setRoomAvailability({ bookings: [], blocks: [] });
      return undefined;
    }
    const dateStr = DateTime.fromJSDate(selectedEvent.start).setZone(timezone).toFormat('yyyy-MM-dd');
    const unsubscribe = subscribeToRoomData(dateStr, ({ bookings, blocks }) => {
      setRoomAvailability({ bookings, blocks });
    });
    return unsubscribe;
  }, [selectedEvent, timezone]);

  const isRoomUnavailable = (room) => {
    const hourRange = selectedEvent ? eventHourRange(selectedEvent) : null;
    if (!hourRange) return false;
    const dateStr = DateTime.fromJSDate(selectedEvent.start).setZone(timezone).toFormat('yyyy-MM-dd');
    for (let hour = hourRange.startHour; hour < hourRange.endHour; hour += 1) {
      const status = getHourStatus(room.id, hour, roomAvailability.bookings, roomAvailability.blocks, dateStr, timezone).status;
      if (status === 'booked' || status === 'blocked') return true;
    }
    return false;
  };

  const handleReserveRoom = async () => {
    if (!selectedEvent || !roomId) return;
    const hourRange = eventHourRange(selectedEvent);
    if (!hourRange) {
      setError('This event spans midnight and can\'t be room-reserved.');
      return;
    }
    setSavingRoom(true);
    setError('');
    try {
      const { startHour, endHour } = hourRange;
      const dateStr = DateTime.fromJSDate(selectedEvent.start).setZone(timezone).toFormat('yyyy-MM-dd');
      await reserveEventRoomSlot({ eventId: selectedEvent.id, roomId, date: dateStr, startHour, endHour }, user);
      setSuccess('Room reserved.');
      closeDetail();
      await refresh();
    } catch (err) {
      console.error('Failed to reserve room:', err);
      setError(err.message || 'Failed to reserve room.');
    } finally {
      setSavingRoom(false);
    }
  };

  const handleRemoveRoom = async () => {
    if (!selectedEvent?.roomReservationIds?.length) return;
    setSavingRoom(true);
    setError('');
    try {
      // One at a time: each cancel also rewrites the event's
      // roomReservationIds, and parallel calls used to race on that.
      for (const id of selectedEvent.roomReservationIds) {
        await cancelRoomReservation({ bookingId: id, currentUser: user });
      }
      setSuccess('Room reservation removed.');
      closeDetail();
      await refresh();
    } catch (err) {
      console.error('Failed to remove room reservation:', err);
      setError(err.message || 'Failed to remove room reservation.');
    } finally {
      setSavingRoom(false);
    }
  };

  // Backdrop click, Escape, and Cancel all route here — same discard-guard
  // pattern already used for the tour/schedule modals in ClientIntake.jsx.
  // A blank title is enough to tell "untouched" apart from "the user
  // actually filled something in" — durationMinutes/startHour keep their
  // non-empty defaults either way, so they're not useful signals here.
  const closeCreateModal = async () => {
    const hasUnsavedCreateForm = createForm.title.trim() !== ''
      || createForm.recurrenceType !== ''
      || createForm.endDate !== '';
    if (hasUnsavedCreateForm && !(await confirm({
      title: 'Discard new event?',
      message: 'Discard this new event?',
      tone: 'discard'
    }))) {
      return;
    }
    setShowCreateModal(false);
    // Discarded means gone — otherwise reopening "+ New Event" brings the
    // discarded title/recurrence back (and re-prompts on the next close).
    setCreateForm(EMPTY_FORM);
  };

  const handleCreateSubmit = async (e) => {
    e.preventDefault();
    if (!createForm.title.trim()) {
      setError('Title is required.');
      return;
    }
    if (!(Number(createForm.durationMinutes) > 0)) {
      setError('Duration must be greater than 0 minutes.');
      return;
    }
    if (createForm.recurrenceType === 'custom' && createForm.recurrenceDays.length === 0) {
      setError('Pick at least one day for a custom recurring event.');
      return;
    }
    // An end before the start yields a rule with zero occurrences — the
    // series would be "created" with nothing on the calendar.
    if (createForm.recurrenceType && createForm.endDate && createForm.endDate < createForm.startDate) {
      setError('End date cannot be before the start date.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const rruleString = buildRruleString(createForm);
      await createCalendarEvent({
        title: createForm.title.trim(),
        color: createForm.color,
        startDate: createForm.startDate,
        startHour: Number(createForm.startHour),
        durationMinutes: Number(createForm.durationMinutes),
        rrule: rruleString || undefined,
        showToParents: createForm.showToParents === true
      }, user);
      setShowCreateModal(false);
      setCreateForm(EMPTY_FORM);
      setSuccess('Event created.');
      await refresh();
    } catch (err) {
      console.error('Failed to create event:', err);
      setError(err.message || 'Failed to create event.');
    } finally {
      setSaving(false);
    }
  };

  const startEditingOccurrence = () => {
    if (!selectedEvent) return;
    const baseline = {
      title: selectedEvent.title,
      color: selectedEvent.color,
      startHour: DateTime.fromJSDate(selectedEvent.start).setZone(timezone).hour,
      durationMinutes: Math.round((selectedEvent.end - selectedEvent.start) / 60000),
      showToParents: selectedEvent.parentVisible === true
    };
    setEditForm({ ...EMPTY_FORM, ...baseline });
    // Snapshot of what this editor loaded — `events` is only refreshed on
    // explicit actions (no live subscription), so this modal can sit open
    // for a while. Compared against a fresh fetch right before saving so a
    // concurrent edit from another owner isn't silently overwritten.
    setEditBaseline(baseline);
    setEditingOccurrence(true);
  };

  const submitEdit = async (scope) => {
    if (!selectedEvent) return;
    // The Title input's `required` attribute doesn't reject whitespace-only
    // text, and durationMinutes' min/step are soft UI hints only — nothing
    // stops the field being cleared (Number('') === 0) or set negative
    // before submit, which the create form already guards against but this
    // one didn't.
    if (!editForm.title.trim()) {
      setError('Title is required.');
      return;
    }
    if (!(Number(editForm.durationMinutes) > 0)) {
      setError('Duration must be greater than 0 minutes.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      if (editBaseline) {
        const latestEvents = await listCalendarEvents(user);
        const latest = latestEvents.find((item) => item.id === selectedEvent.id);
        if (latest) {
          // listCalendarEvents returns start/end as ISO strings (only the
          // calendarEvents state converts them to Dates).
          const latestStart = new Date(latest.start);
          const latestEnd = new Date(latest.end);
          const latestFields = {
            title: latest.title,
            color: latest.color,
            startHour: DateTime.fromJSDate(latestStart).setZone(timezone).hour,
            durationMinutes: Math.round((latestEnd - latestStart) / 60000),
            showToParents: latest.parentVisible === true
          };
          const changedElsewhere = Object.keys(editBaseline).some((key) => (
            String(latestFields[key]) !== String(editBaseline[key])
          ));
          if (changedElsewhere) {
            const proceed = await confirm({
              title: 'Overwrite changes?',
              message: 'This event was changed elsewhere since you opened this editor. Saving now will overwrite those changes. Continue anyway?',
              confirmLabel: 'Overwrite'
            });
            if (!proceed) {
              setError('Save cancelled. Reload to see the latest changes before saving.');
              return;
            }
          }
        }
      }
      const result = await updateCalendarEvent(selectedEvent.id, scope, {
        title: editForm.title.trim(),
        color: editForm.color,
        startHour: Number(editForm.startHour),
        durationMinutes: Number(editForm.durationMinutes),
        showToParents: editForm.showToParents === true
      }, user);
      // A time change releases the (hour-specific) room hold — say so, so
      // the room gets re-reserved for the new time.
      setSuccess(result?.roomReleased || result?.roomsReleased
        ? 'Event updated. Its room reservation was released because the time changed — reserve a room for the new time.'
        : 'Event updated.');
      closeDetail();
      await refresh();
    } catch (err) {
      console.error('Failed to update event:', err);
      setError(err.message || 'Failed to update event.');
    } finally {
      setSaving(false);
    }
  };

  // If this occurrence belongs to a series, submitting prompts for
  // occurrence-vs-series scope instead of saving immediately — the actual
  // save happens via the two explicit scope buttons rendered below, not
  // by resubmitting this form.
  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (pendingSeriesAction) return;
    if (selectedEvent.seriesId) {
      setPendingSeriesAction({ action: 'edit' });
      return;
    }
    await submitEdit('occurrence');
  };

  const handleDeleteClick = () => {
    if (selectedEvent.seriesId) {
      setPendingSeriesAction({ action: 'delete' });
      return;
    }
    submitDelete('occurrence');
  };

  const submitDelete = async (scope) => {
    // Every other permanent delete in this app (time entries, room blocks,
    // students) confirms first — this one didn't, so a single stray tap on
    // "Delete" (or "Whole series", which removes every future occurrence)
    // silently and permanently removed a schedule event with no undo.
    const confirmMessage = scope === 'series'
      ? 'Delete this recurring series? This removes every upcoming occurrence of the series (past occurrences stay on the calendar) and cannot be undone.'
      : 'Delete this event? This cannot be undone.';
    if (!(await confirm({
      title: scope === 'series' ? 'Delete recurring series?' : 'Delete event?',
      message: confirmMessage,
      confirmLabel: scope === 'series' ? 'Delete series' : 'Delete event',
      tone: 'danger'
    }))) return;

    setSaving(true);
    setError('');
    try {
      await deleteCalendarEvent(selectedEvent.id, scope, user);
      setSuccess('Event deleted.');
      closeDetail();
      await refresh();
    } catch (err) {
      console.error('Failed to delete event:', err);
      setError(err.message || 'Failed to delete event.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f3f4f6', padding: '24px' }}>
      <div style={{ maxWidth: '1200px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>

        <div style={{
          backgroundColor: '#4e6b35',
          color: 'white',
          padding: '20px 24px',
          borderRadius: '12px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px'
        }}>
          <div>
            <h2 style={{ fontSize: '20px', fontWeight: 700, margin: '0 0 4px' }}>Company Schedule</h2>
            <p style={{ fontSize: '14px', opacity: 0.85, margin: 0 }}>
              {owner ? 'Every tutoring session, tour, and company event.' : 'Your sessions and every company-wide event.'}
            </p>
          </div>
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            {owner && (
              <button
                onClick={() => {
                  setCreateForm((prev) => ({ ...prev, startDate: getTodayInTimezone(timezone) }));
                  setShowCreateModal(true);
                }}
                style={{ ...secondaryButtonStyle, backgroundColor: 'white', color: '#4e6b35' }}
              >
                + New Event
              </button>
            )}
            <button onClick={onBack} style={{ ...secondaryButtonStyle, backgroundColor: 'rgba(255,255,255,0.15)', color: 'white', border: 'none' }}>
              Back to Dashboard
            </button>
          </div>
        </div>

        {loadError && (
          <Notice tone="error" onRetry={refresh}>Failed to load the schedule.</Notice>
        )}

        {(error || success) && (
          // Sticky, same reasoning as ClientIntake's banner — a room
          // reservation or event action can be taken from a calendar event
          // that's well down the page, so this needs to stay visible
          // through a scroll rather than only appearing at the top.
          <Notice
            tone={error ? 'error' : 'success'}
            onDismiss={() => { setError(''); setSuccess(''); }}
            style={{ position: 'sticky', top: '12px', zIndex: 20, fontWeight: 600, boxShadow: '0 2px 8px rgba(0,0,0,0.08)' }}
          >
            {error || success}
          </Notice>
        )}

        <div style={{ display: 'flex', gap: '20px', flexWrap: 'wrap', fontSize: '14px', color: '#4b5563', margin: '4px 0 8px' }}>
          <span><span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '3px', backgroundColor: '#4e6b35', marginRight: '6px' }} />Tutoring Sessions</span>
          <span><span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '3px', backgroundColor: '#2563eb', marginRight: '6px' }} />Tours</span>
          <span><span style={{ display: 'inline-block', width: '10px', height: '10px', borderRadius: '3px', backgroundColor: '#7c3aed', marginRight: '6px' }} />Company Events</span>
        </div>

        <div className="schedule-calendar" style={{ ...cardStyle, height: '80vh', minHeight: '760px' }}>
          {loading ? (
            <p style={{ textAlign: 'center', color: '#6b7280' }}>Loading schedule…</p>
          ) : (
            <Calendar
              localizer={localizer}
              events={calendarEvents}
              startAccessor="start"
              endAccessor="end"
              titleAccessor="title"
              views={[Views.MONTH, Views.WEEK, Views.DAY, Views.AGENDA]}
              view={view}
              onView={setView}
              date={date}
              onNavigate={setDate}
              onSelectEvent={openDetail}
              eventPropGetter={eventPropGetter}
              min={calendarTimeRange.min}
              max={calendarTimeRange.max}
              scrollToTime={calendarTimeRange.min}
              style={{ height: '100%' }}
              popup
            />
          )}
        </div>
      </div>

      {/* Event Detail Modal — read-only for staff except the Reserve/Change/
          Remove Room control; owners additionally get Edit/Delete on
          freeform events. */}
      <Modal isOpen={!!selectedEvent} onClose={closeDetailModal} title={selectedEvent ? EVENT_TYPE_LABELS[selectedEvent.type] : ''} size="sm">
        {selectedEvent && !editingOccurrence && (
          <div>
            <h4 style={{ fontSize: '17px', fontWeight: 700, margin: '0 0 6px' }}>{selectedEvent.title}</h4>
            <p style={{ fontSize: '14px', color: '#6b7280', margin: '0 0 16px' }}>
              {DateTime.fromJSDate(selectedEvent.start).setZone(timezone).toLocaleString(DateTime.DATETIME_MED)} – {DateTime.fromJSDate(selectedEvent.end).setZone(timezone).toLocaleString(DateTime.TIME_SIMPLE)}
            </p>

            <div style={{ borderTop: '1px solid #e5e7eb', paddingTop: '16px', marginBottom: '16px' }}>
              <label style={labelStyle}>Room</label>
              {selectedEvent.roomId ? (
                <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
                  <span style={{ fontSize: '14px', fontWeight: 600 }}>
                    {ROOMS.find((r) => r.id === selectedEvent.roomId)?.label || selectedEvent.roomId}
                  </span>
                  <button onClick={handleRemoveRoom} disabled={savingRoom} style={dangerButtonStyle}>
                    {savingRoom ? 'Removing…' : 'Remove Room'}
                  </button>
                </div>
              ) : !eventHourRange(selectedEvent) ? (
                <p style={{ fontSize: '13px', color: '#6b7280', margin: 0 }}>
                  This event spans midnight and can't be room-reserved.
                </p>
              ) : (
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                  <select style={{ ...inputStyle, flex: '1 1 160px' }} value={roomId} onChange={(e) => setRoomId(e.target.value)}>
                    <option value="">Select a room…</option>
                    {ROOMS.filter((r) => r.bookable).map((r) => {
                      const unavailable = isRoomUnavailable(r);
                      return (
                        <option key={r.id} value={r.id} disabled={unavailable}>
                          {r.label}{unavailable ? ' (already booked)' : ''}
                        </option>
                      );
                    })}
                  </select>
                  <button onClick={handleReserveRoom} disabled={savingRoom || !roomId} style={primaryButtonStyle(savingRoom || !roomId)}>
                    {savingRoom ? 'Reserving…' : 'Reserve Room'}
                  </button>
                </div>
              )}
            </div>

            {owner && selectedEvent.type === 'freeform' && (
              <div style={{ display: 'flex', gap: '10px', borderTop: '1px solid #e5e7eb', paddingTop: '16px' }}>
                <button onClick={startEditingOccurrence} disabled={saving} style={{ ...secondaryButtonStyle, flex: 1 }}>Edit</button>
                <button onClick={handleDeleteClick} disabled={saving} style={{ ...dangerButtonStyle, flex: 1 }}>
                  {saving ? 'Deleting…' : 'Delete'}
                </button>
              </div>
            )}

            {pendingSeriesAction?.action === 'delete' && (
              <div style={{ marginTop: '16px', padding: '14px', borderRadius: '8px', backgroundColor: '#fef2f2' }}>
                <p style={{ fontSize: '13px', color: '#374151', margin: '0 0 10px', fontWeight: 600 }}>
                  This is part of a recurring series. Delete just this occurrence, or the whole series?
                </p>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button onClick={() => submitDelete('occurrence')} disabled={saving} style={{ ...secondaryButtonStyle, flex: 1 }}>Just this one</button>
                  <button onClick={() => submitDelete('series')} disabled={saving} style={{ ...dangerButtonStyle, flex: 1 }}>Whole series</button>
                </div>
              </div>
            )}
          </div>
        )}

        {selectedEvent && editingOccurrence && (
          <form onSubmit={handleEditSubmit}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <label style={labelStyle} htmlFor="edit-event-title">Title *</label>
                <input id="edit-event-title" style={inputStyle} value={editForm.title} onChange={(e) => setEditForm((p) => ({ ...p, title: e.target.value }))} required />
              </div>
              <div>
                <label style={labelStyle} htmlFor="edit-event-color">Color</label>
                <select id="edit-event-color" style={inputStyle} value={editForm.color} onChange={(e) => setEditForm((p) => ({ ...p, color: e.target.value }))}>
                  {EVENT_COLORS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                </select>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={labelStyle} htmlFor="edit-event-start-hour">Start Time</label>
                  <select id="edit-event-start-hour" style={inputStyle} value={editForm.startHour} onChange={(e) => setEditForm((p) => ({ ...p, startHour: e.target.value }))}>
                    {HOURS.map((h) => <option key={h} value={h}>{formatHourLabel(h)}</option>)}
                  </select>
                </div>
                <div>
                  <label style={labelStyle} htmlFor="edit-event-duration">Duration (minutes)</label>
                  <input id="edit-event-duration" type="number" min="15" step="15" style={inputStyle} value={editForm.durationMinutes} onChange={(e) => setEditForm((p) => ({ ...p, durationMinutes: e.target.value }))} />
                </div>
              </div>
              <ShowToParentsField id="edit-event-parents" checked={Boolean(editForm.showToParents)} onChange={(value) => setEditForm((p) => ({ ...p, showToParents: value }))} />
            </div>

            {pendingSeriesAction?.action === 'edit' && (
              <div style={{ marginTop: '16px', padding: '14px', borderRadius: '8px', backgroundColor: '#fffbeb' }}>
                <p style={{ fontSize: '13px', color: '#374151', margin: '0 0 10px', fontWeight: 600 }}>
                  This is part of a recurring series. Save just this occurrence, or the whole series?
                </p>
                <div style={{ display: 'flex', gap: '10px' }}>
                  <button type="button" onClick={() => submitEdit('occurrence')} disabled={saving} style={{ ...secondaryButtonStyle, flex: 1 }}>Just this one</button>
                  <button type="button" onClick={() => submitEdit('series')} disabled={saving} style={{ ...primaryButtonStyle(saving), flex: 1 }}>Whole series</button>
                </div>
              </div>
            )}

            <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
              <button
                type="button"
                onClick={async () => {
                  const isDirty = editBaseline && (
                    editForm.title.trim() !== editBaseline.title
                    || editForm.color !== editBaseline.color
                    || String(editForm.startHour) !== String(editBaseline.startHour)
                    || String(editForm.durationMinutes) !== String(editBaseline.durationMinutes)
                    || Boolean(editForm.showToParents) !== Boolean(editBaseline.showToParents)
                  );
                  if (isDirty && !(await confirm({
                    title: 'Discard event changes?',
                    message: 'Discard your changes to this event?',
                    tone: 'discard'
                  }))) return;
                  setEditingOccurrence(false);
                  setPendingSeriesAction(null);
                }}
                style={{ ...secondaryButtonStyle, flex: 1 }}
              >
                Cancel
              </button>
              {!pendingSeriesAction && (
                <button type="submit" disabled={saving} style={{ ...primaryButtonStyle(saving), flex: 1 }}>
                  {saving ? 'Saving…' : 'Save'}
                </button>
              )}
            </div>
          </form>
        )}
      </Modal>

      {/* Create Event Modal — owner only */}
      <Modal isOpen={showCreateModal} onClose={closeCreateModal} title="New Event" size="sm">
        <form onSubmit={handleCreateSubmit}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div>
              <label style={labelStyle} htmlFor="create-event-title">Title *</label>
              <input id="create-event-title" style={inputStyle} value={createForm.title} onChange={(e) => setCreateForm((p) => ({ ...p, title: e.target.value }))} required />
            </div>
            <div>
              <label style={labelStyle} htmlFor="create-event-color">Color</label>
              <select id="create-event-color" style={inputStyle} value={createForm.color} onChange={(e) => setCreateForm((p) => ({ ...p, color: e.target.value }))}>
                {EVENT_COLORS.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
              </select>
            </div>
            <div>
              <label style={labelStyle} htmlFor="create-event-start-date">Start Date *</label>
              <input id="create-event-start-date" type="date" style={inputStyle} value={createForm.startDate} onChange={(e) => setCreateForm((p) => ({ ...p, startDate: e.target.value }))} required />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              <div>
                <label style={labelStyle} htmlFor="create-event-start-hour">Start Time</label>
                <select id="create-event-start-hour" style={inputStyle} value={createForm.startHour} onChange={(e) => setCreateForm((p) => ({ ...p, startHour: e.target.value }))}>
                  {HOURS.map((h) => <option key={h} value={h}>{formatHourLabel(h)}</option>)}
                </select>
              </div>
              <div>
                <label style={labelStyle} htmlFor="create-event-duration">Duration (minutes)</label>
                <input id="create-event-duration" type="number" min="15" step="15" style={inputStyle} value={createForm.durationMinutes} onChange={(e) => setCreateForm((p) => ({ ...p, durationMinutes: e.target.value }))} />
              </div>
            </div>
            <ShowToParentsField id="create-event-parents" checked={createForm.showToParents} onChange={(value) => setCreateForm((p) => ({ ...p, showToParents: value }))} />
            <div>
              <label style={labelStyle} htmlFor="create-event-recurrence">Repeats</label>
              <select id="create-event-recurrence" style={inputStyle} value={createForm.recurrenceType} onChange={(e) => setCreateForm((p) => ({ ...p, recurrenceType: e.target.value, recurrenceDays: [] }))}>
                {RECURRENCE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
            </div>
            {createForm.recurrenceType === 'custom' && (
              <div>
                <label style={labelStyle}>Days</label>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {WEEKDAY_OPTIONS.map((d) => {
                    const active = createForm.recurrenceDays.includes(d.key);
                    return (
                      <button
                        type="button"
                        key={d.key}
                        onClick={() => setCreateForm((p) => ({
                          ...p,
                          recurrenceDays: active ? p.recurrenceDays.filter((k) => k !== d.key) : [...p.recurrenceDays, d.key]
                        }))}
                        style={{
                          padding: '10px 14px',
                          borderRadius: '8px',
                          border: active ? '2px solid #4e6b35' : '1px solid #d1d5db',
                          backgroundColor: active ? '#f0fdf4' : 'white',
                          color: active ? '#166534' : '#374151',
                          fontWeight: 600,
                          cursor: 'pointer',
                          minHeight: '44px'
                        }}
                      >
                        {d.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {createForm.recurrenceType && (
              <div>
                <label style={labelStyle} htmlFor="create-event-end-date">Ends (optional)</label>
                <input id="create-event-end-date" type="date" style={inputStyle} value={createForm.endDate} onChange={(e) => setCreateForm((p) => ({ ...p, endDate: e.target.value }))} />
              </div>
            )}
          </div>
          <div style={{ display: 'flex', gap: '10px', marginTop: '20px' }}>
            <button type="button" onClick={closeCreateModal} style={{ ...secondaryButtonStyle, flex: 1 }}>Cancel</button>
            <button type="submit" disabled={saving} style={{ ...primaryButtonStyle(saving), flex: 1 }}>
              {saving ? 'Creating…' : 'Create Event'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default Schedule;
