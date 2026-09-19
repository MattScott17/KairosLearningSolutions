import { useState } from 'react';
import { format } from 'date-fns';
import Modal from '../Modal';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import useConfirm from '../../hooks/useConfirm';
import usePrompt from '../../hooks/usePrompt';
import { editTimeEntry, deleteTimeEntry } from '../../services/timeEntriesService';
import { inputStyle } from '../../styles/common';
import { fieldLabelStyle, helpTextStyle, autoFitGrid } from './adminStyles';

const toLocalDate = (dateStr, timeStr) => {
  const [year, month, day] = dateStr.split('-').map(Number);
  const [hours, minutes] = timeStr.split(':').map(Number);
  return new Date(year, month - 1, day, hours, minutes, 0, 0);
};

// Mounted only while an entry is being edited, so the form state below is
// initialised fresh from `entry` each time. Errors show inside the modal —
// a page-level banner would sit behind the modal backdrop.
const EditEntryModal = ({ entry, user, onClose, onSaved, onDeleted, onSuccess }) => {
  const confirm = useConfirm();
  const prompt = usePrompt();
  const clockInAt = new Date(entry.clockIn);
  const clockOutAt = entry.clockOut ? new Date(entry.clockOut) : null;
  const [editClockIn, setEditClockIn] = useState(format(clockInAt, 'HH:mm'));
  const [editClockInDate, setEditClockInDate] = useState(format(clockInAt, 'yyyy-MM-dd'));
  const [editClockOut, setEditClockOut] = useState(clockOutAt ? format(clockOutAt, 'HH:mm') : '');
  const [editClockOutDate, setEditClockOutDate] = useState(clockOutAt ? format(clockOutAt, 'yyyy-MM-dd') : '');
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
    setBusy(true);
    setError('');
    try {
      const updates = {};
      if (editClockIn && editClockInDate) {
        updates.clockIn = toLocalDate(editClockInDate, editClockIn).toISOString();
      }
      if (editClockOut && editClockOutDate) {
        updates.clockOut = toLocalDate(editClockOutDate, editClockOut).toISOString();
      }

      await editTimeEntry(entry.id, updates, editComment, user.name, user);
      onSuccess('Time entry updated successfully!');
      await onSaved();
    } catch (err) {
      setError(err.message || 'Failed to update time entry');
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!(await confirm({
      title: 'Delete time entry?',
      message: `Are you sure you want to permanently delete this time entry for ${entry.employeeName} on ${format(new Date(entry.clockIn), 'MMM d, yyyy')}? This cannot be undone.`,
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
      setError(err.message || 'Failed to delete time entry');
      setBusy(false);
    }
  };

  return (
    <Modal isOpen onClose={handleClose} title="Edit Time Entry" size="md">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {error && <Notice tone="error" onDismiss={() => setError('')}>{error}</Notice>}
        <div style={{
          padding: '12px 16px', backgroundColor: '#f9fafb', borderRadius: '8px',
          border: '1px solid #e5e7eb', fontSize: '14px'
        }}>
          <strong>{entry.employeeName}</strong> — <span style={{ textTransform: 'capitalize' }}>{entry.type}</span>
          {entry.studentName && ` with ${entry.studentName}`}
          {' '}on {format(new Date(entry.clockIn), 'MM/dd/yyyy')}
        </div>

        <div style={autoFitGrid}>
          <div>
            <label htmlFor="edit-in-date" style={fieldLabelStyle}>Clock In Date</label>
            <input id="edit-in-date" type="date" value={editClockInDate} onChange={(e) => setEditClockInDate(e.target.value)} style={inputStyle} />
          </div>
          <div>
            <label htmlFor="edit-in-time" style={fieldLabelStyle}>Clock In Time</label>
            <input id="edit-in-time" type="time" value={editClockIn} onChange={(e) => setEditClockIn(e.target.value)} style={inputStyle} />
          </div>
          <div>
            <label htmlFor="edit-out-date" style={fieldLabelStyle}>Clock Out Date</label>
            <input id="edit-out-date" type="date" value={editClockOutDate} onChange={(e) => setEditClockOutDate(e.target.value)} style={inputStyle} />
          </div>
          <div>
            <label htmlFor="edit-out-time" style={fieldLabelStyle}>Clock Out Time</label>
            <input id="edit-out-time" type="time" value={editClockOut} onChange={(e) => setEditClockOut(e.target.value)} style={inputStyle} />
          </div>
        </div>
        {!editClockOut && (
          <p style={{ ...helpTextStyle, marginTop: '-12px' }}>Leave clock out empty if still clocked in</p>
        )}

        <div>
          <label htmlFor="edit-reason" style={fieldLabelStyle}>
            Reason for Edit <span style={{ color: '#dc2626' }}>*</span>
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

        <div style={{ borderTop: '1px solid #e5e7eb', paddingTop: '16px', marginTop: '4px' }}>
          <Button variant="dangerSoft" fullWidth onClick={handleDelete} disabled={busy}>
            Delete This Entry
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default EditEntryModal;
