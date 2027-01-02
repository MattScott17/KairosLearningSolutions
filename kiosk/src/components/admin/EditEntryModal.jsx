import { textSize, radius } from '../../styles/scale';
import { useState } from 'react';
import { DateTime } from 'luxon';
import Modal from '../Modal';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import useConfirm from '../../hooks/useConfirm';
import usePrompt from '../../hooks/usePrompt';
import { editTimeEntry, deleteTimeEntry } from '../../services/timeEntriesService';
import { inputStyle, autoFitGrid, helpTextStyle, labelStyle } from '../../styles/common';
import { colors } from '@shared/colors.mjs';
import { errorText } from '../../services/callableErrors';

// The form shows and takes the business's wall-clock (settings.timezone),
// not the admin's browser zone — pay periods, billing weeks and auto
// clock-out are all cut in the business zone.
const toZonedIso = (dateStr, timeStr, timezone) => (
  DateTime.fromISO(`${dateStr}T${timeStr}`, { zone: timezone }).toUTC().toISO()
);
const inZone = (iso, timezone) => DateTime.fromISO(iso).setZone(timezone);

// Mounted only while an entry is being edited, so the form state below is
// initialised fresh from `entry` each time. Errors show inside the modal —
// a page-level banner would sit behind the modal backdrop.
const EditEntryModal = ({ entry, user, timezone, onClose, onSaved, onDeleted, onSuccess }) => {
  const confirm = useConfirm();
  const prompt = usePrompt();
  const clockInAt = inZone(entry.clockIn, timezone);
  const clockOutAt = entry.clockOut ? inZone(entry.clockOut, timezone) : null;
  const initialClockIn = clockInAt.toFormat('HH:mm');
  const initialClockInDate = clockInAt.toFormat('yyyy-MM-dd');
  const initialClockOut = clockOutAt ? clockOutAt.toFormat('HH:mm') : '';
  const initialClockOutDate = clockOutAt ? clockOutAt.toFormat('yyyy-MM-dd') : '';
  const [editClockIn, setEditClockIn] = useState(initialClockIn);
  const [editClockInDate, setEditClockInDate] = useState(initialClockInDate);
  const [editClockOut, setEditClockOut] = useState(initialClockOut);
  const [editClockOutDate, setEditClockOutDate] = useState(initialClockOutDate);
  const [editComment, setEditComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  // Backdrop click, Escape, the header ×, and the Cancel button all end up
  // here — "Reason for Edit" is required text the admin just typed, so
  // discarding it with no warning would lose real, non-trivial input.
  const handleClose = async () => {
    if (editComment.trim() && !(await confirm({
      title: 'Discard edit reason?',
      message: 'Discard this edit reason and close without saving?',
      tone: 'discard',
    }))) {
      return;
    }
    onClose();
  };

  const handleSave = async () => {
    if (!editComment.trim()) {
      setError('A comment is required when editing time entries');
      return;
    }
    // An emptied box would otherwise be skipped without a word.
    if (!editClockIn || !editClockInDate) {
      setError('Fill in both the clock in date and time.');
      return;
    }
    if (clockOutAt && !editClockOut && !editClockOutDate) {
      setError('This shift has ended, so it needs a clock out. To remove the shift, delete the entry.');
      return;
    }
    if (Boolean(editClockOut) !== Boolean(editClockOutDate)) {
      setError('Fill in both the clock out date and time.');
      return;
    }
    // Only send a time the admin actually changed. The inputs are
    // minute-precision, so resending an untouched time would drop its
    // seconds — recomputing (and possibly re-rounding) paid hours, logging a
    // spurious change, and even tripping the overlap check against an
    // adjacent entry that ends a few seconds after this one's true start.
    const updates = {};
    if (editClockIn !== initialClockIn || editClockInDate !== initialClockInDate) {
      updates.clockIn = toZonedIso(editClockInDate, editClockIn, timezone);
    }
    if (editClockOut && editClockOutDate
      && (editClockOut !== initialClockOut || editClockOutDate !== initialClockOutDate)) {
      updates.clockOut = toZonedIso(editClockOutDate, editClockOut, timezone);
    }
    if (Object.keys(updates).length === 0) {
      setError('No changes to save — change a date or time first.');
      return;
    }
    setBusy(true);
    setError('');
    try {

      await editTimeEntry(entry.id, updates, editComment, user.name, user);
      onSuccess('Time entry updated successfully!');
      await onSaved();
    } catch (err) {
      setError(errorText(err, 'Failed to update time entry'));
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!(await confirm({
      title: 'Delete time entry?',
      message: `Delete this time entry for ${entry.employeeName} on ${clockInAt.toFormat('MMM d, yyyy')}? It comes off their hours and pay. You can put it back from Deleted Entries.`,
      confirmLabel: 'Delete entry',
      tone: 'danger',
    }))) {
      return;
    }
    const reason = await prompt({
      title: 'Reason for deleting',
      message: 'Reason for deleting this entry (required for the audit log)',
      label: 'Reason',
      confirmLabel: 'Delete entry',
      validate: (value) => (value.trim() ? '' : 'A reason is required to delete a time entry')
    });
    if (reason === null) return;
    setBusy(true);
    setError('');
    try {
      await deleteTimeEntry(entry.id, reason.trim(), user);
      onSuccess('Time entry deleted successfully!');
      await onDeleted();
    } catch (err) {
      setError(errorText(err, 'Failed to delete time entry'));
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onClose={handleClose} title="Edit Time Entry" size="md">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {error && <Notice tone="error" onDismiss={() => setError('')}>{error}</Notice>}
        <div style={{
          padding: '12px 16px', backgroundColor: colors.panel, borderRadius: radius.box,
          border: `1px solid ${colors.line}`, fontSize: textSize.body
        }}>
          <strong>{entry.employeeName}</strong> — <span style={{ textTransform: 'capitalize' }}>{entry.type}</span>
          {entry.studentName && ` with ${entry.studentName}`}
          {' '}on {clockInAt.toFormat('MM/dd/yyyy')}
        </div>

        <div style={autoFitGrid}>
          <div>
            <label htmlFor="edit-in-date" style={labelStyle}>Clock In Date</label>
            <input id="edit-in-date" type="date" value={editClockInDate} onChange={(e) => setEditClockInDate(e.target.value)} style={inputStyle} />
          </div>
          <div>
            <label htmlFor="edit-in-time" style={labelStyle}>Clock In Time</label>
            <input id="edit-in-time" type="time" value={editClockIn} onChange={(e) => setEditClockIn(e.target.value)} style={inputStyle} />
          </div>
          <div>
            <label htmlFor="edit-out-date" style={labelStyle}>Clock Out Date</label>
            <input id="edit-out-date" type="date" value={editClockOutDate} onChange={(e) => setEditClockOutDate(e.target.value)} style={inputStyle} />
          </div>
          <div>
            <label htmlFor="edit-out-time" style={labelStyle}>Clock Out Time</label>
            <input id="edit-out-time" type="time" value={editClockOut} onChange={(e) => setEditClockOut(e.target.value)} style={inputStyle} />
          </div>
        </div>
        {!clockOutAt && !editClockOut && (
          <p style={{ ...helpTextStyle, marginTop: '-12px' }}>Leave clock out empty if still clocked in</p>
        )}

        <div>
          <label htmlFor="edit-reason" style={labelStyle}>
            Reason for Edit <span style={{ color: colors.danger }}>*</span>
          </label>
          <textarea
            id="edit-reason"
            value={editComment}
            onChange={(e) => setEditComment(e.target.value)}
            placeholder="e.g. Employee forgot to clock in, adjusting start time"
            rows="3"
            style={{ ...inputStyle, resize: 'none' }}
          />
        </div>

        <div style={{ display: 'flex', gap: '12px' }}>
          <Button variant="secondary" onClick={handleClose} style={{ flex: 1 }}>Cancel</Button>
          <Button onClick={handleSave} disabled={busy || !editComment.trim()} style={{ flex: 1 }}>
            Save Changes
          </Button>
        </div>

        <div style={{ borderTop: `1px solid ${colors.line}`, paddingTop: '16px', marginTop: '4px' }}>
          <Button variant="dangerSoft" fullWidth onClick={handleDelete} disabled={busy}>
            Delete This Entry
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default EditEntryModal;
