import { textSize, radius } from '../../styles/scale';
import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import Modal from '../Modal';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import useConfirm from '../../hooks/useConfirm';
import { createManualEntry } from '../../services/timeEntriesService';
import { businessZone } from '@shared/time-zone.mjs';
import { entryHours } from '@shared/hours.mjs';
import { hoursText, isoDay } from '@shared/format.mjs';
import { getActiveStudents } from '../../services/studentsService';
import { inputStyle, autoFitGrid, labelStyle } from '../../styles/common';
import { WORK_TYPES } from '@shared/lists.mjs';
import { colors } from '@shared/colors.mjs';
import { errorText } from '../../services/callableErrors';

// Dates/times on this form are the business's wall-clock (settings.timezone),
// not the admin's browser zone — pay periods, billing weeks and auto
// clock-out are all cut in the business zone.

const initialForm = (timezone) => ({
  employeeId: '',
  type: 'tutoring',
  studentId: '',
  date: isoDay(new Date(), timezone),
  clockIn: '09:00',
  clockOut: '10:00',
  notes: ''
});

// The start and end the form describes. An end at or before the start means the
// next day.
const shiftTimes = ({ date, clockIn, clockOut }, timezone) => {
  const zone = businessZone(timezone);
  const start = DateTime.fromISO(`${date}T${clockIn}`, { zone });
  let end = DateTime.fromISO(`${date}T${clockOut}`, { zone });
  const overnight = end <= start;
  if (overnight) end = end.plus({ days: 1 });
  return { start, end, overnight, valid: start.isValid && end.isValid };
};

// Mounted only while open (fresh form each time). Loads the active-student
// list itself on open. Errors show inside the modal.
const AddEntryModal = ({ user, employees, timezone, onClose, onCreated, onSuccess }) => {
  const confirm = useConfirm();
  const [form, setForm] = useState(() => initialForm(timezone));
  const [activeStudents, setActiveStudents] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    getActiveStudents(user)
      .then((students) => { if (!cancelled) setActiveStudents(students); })
      .catch((err) => {
        console.error('Failed to load active students:', err);
        if (!cancelled) setError('Failed to load the student list. Please close this form and try again.');
      });
    return () => { cancelled = true; };
  }, [user]);

  const handleChange = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));

  // Backdrop click, Escape, the header ×, and the Cancel button all end up
  // here — an admin who picked an employee/date/times (or typed notes)
  // before deciding to close shouldn't lose that with no warning.
  const handleClose = async () => {
    const initial = initialForm(timezone);
    const isDirty = form.employeeId !== ''
      || form.studentId !== ''
      || form.type !== 'tutoring'
      || form.notes.trim() !== ''
      || form.date !== initial.date
      || form.clockIn !== initial.clockIn
      || form.clockOut !== initial.clockOut;

    if (isDirty && !(await confirm({
      title: 'Discard manual entry?',
      message: 'Discard this manual time entry?',
      tone: 'discard',
    }))) {
      return;
    }
    onClose();
  };

  const handleCreate = async () => {
    setBusy(true);
    setError('');
    try {
      const selectedEmployee = employees.find((e) => e.id === form.employeeId);
      if (!selectedEmployee) {
        setError('Please select an employee.');
        setBusy(false);
        return;
      }

      let studentId = null;
      let studentName = null;
      if (form.type === 'tutoring') {
        if (!form.studentId) {
          setError('Please select a student for tutoring entries.');
          setBusy(false);
          return;
        }
        const selectedStudent = activeStudents.find((s) => s.id === form.studentId);
        studentId = selectedStudent?.id || null;
        studentName = selectedStudent?.name || null;
      }

      const { start, end, overnight, valid } = shiftTimes(form, timezone);
      if (!valid) {
        setError('Please enter a valid date and times.');
        setBusy(false);
        return;
      }

      if (overnight) {
        // A clock-out earlier than clock-in is far more often a typo (e.g.
        // meant 5pm, typed 5am) than a genuine overnight shift, so confirm
        // before silently creating a 12+ hour entry.
        const proceed = await confirm({
          title: 'Overnight shift?',
          message: 'Clock out time is before clock in time. This will be recorded as an overnight shift ending the next day. Continue?',
          confirmLabel: 'Record overnight',
        });
        if (!proceed) {
          setBusy(false);
          return;
        }
      }

      if (start > DateTime.now()) {
        // A future-dated entry is almost always a typo'd date rather than a
        // deliberate pre-credit.
        const proceed = await confirm({
          title: 'Future-dated entry?',
          message: `This entry is dated in the future (${form.date}). Continue?`,
          confirmLabel: 'Add entry',
        });
        if (!proceed) {
          setBusy(false);
          return;
        }
      }

      await createManualEntry({
        employeeId: form.employeeId,
        employeeName: selectedEmployee.name,
        type: form.type,
        studentId,
        studentName,
        clockIn: start.toUTC().toISO(),
        clockOut: end.toUTC().toISO(),
        notes: form.notes,
        createdBy: user.name
      }, user);

      onSuccess('Manual time entry created successfully!');
      await onCreated();
    } catch (err) {
      setError(errorText(err, 'Failed to create manual time entry.'));
      setBusy(false);
    }
  };

  const shift = shiftTimes(form, timezone);
  const hours = shift.valid ? entryHours(shift.start.toISO(), shift.end.toISO(), form.type) : null;
  const canSubmit = !busy && form.employeeId && form.date && form.clockIn && form.clockOut;
  const required = <span style={{ color: colors.danger }}>*</span>;

  return (
    <Modal isOpen onClose={handleClose} title="Add Manual Time Entry" size="lg">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {error && <Notice tone="error" onDismiss={() => setError('')}>{error}</Notice>}
        <div style={{
          padding: '12px 16px', backgroundColor: colors.infoTint, border: `1px solid ${colors.infoBorder}`,
          borderRadius: radius.box, fontSize: textSize.note, color: colors.info
        }}>
          Use this form to add hours that were not tracked through the normal clock in/out process.
          This entry will be marked as manually created for audit purposes.
        </div>

        <div style={autoFitGrid}>
          <div>
            <label htmlFor="add-employee" style={labelStyle}>Employee {required}</label>
            <select id="add-employee" value={form.employeeId} onChange={(e) => handleChange('employeeId', e.target.value)} style={inputStyle}>
              <option value="">Select an employee…</option>
              {employees.filter((e) => e.isActive !== false).map((emp) => (
                <option key={emp.id} value={emp.id}>{emp.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="add-type" style={labelStyle}>Type {required}</label>
            <select id="add-type" value={form.type} onChange={(e) => handleChange('type', e.target.value)} style={inputStyle}>
              {WORK_TYPES.map((work) => <option key={work.type} value={work.type}>{work.label}</option>)}
            </select>
          </div>
        </div>

        {form.type === 'tutoring' && (
          <div>
            <label htmlFor="add-student" style={labelStyle}>Student {required}</label>
            <select id="add-student" value={form.studentId} onChange={(e) => handleChange('studentId', e.target.value)} style={inputStyle}>
              <option value="">Select a student…</option>
              {activeStudents.map((student) => (
                <option key={student.id} value={student.id}>{student.name}</option>
              ))}
            </select>
          </div>
        )}

        <div style={{ ...autoFitGrid, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
          <div>
            <label htmlFor="add-date" style={labelStyle}>Date {required}</label>
            <input
              id="add-date"
              type="date"
              value={form.date}
              max={isoDay(new Date(), timezone)}
              onChange={(e) => handleChange('date', e.target.value)}
              style={inputStyle}
            />
          </div>
          <div>
            <label htmlFor="add-in" style={labelStyle}>Clock In Time {required}</label>
            <input id="add-in" type="time" value={form.clockIn} onChange={(e) => handleChange('clockIn', e.target.value)} style={inputStyle} />
          </div>
          <div>
            <label htmlFor="add-out" style={labelStyle}>Clock Out Time {required}</label>
            <input id="add-out" type="time" value={form.clockOut} onChange={(e) => handleChange('clockOut', e.target.value)} style={inputStyle} />
          </div>
        </div>

        {shift.valid && (
          <div style={{
            padding: '10px 16px', backgroundColor: colors.panel, borderRadius: radius.box,
            border: `1px solid ${colors.line}`, fontSize: textSize.body, color: colors.textBody
          }}>
            <div><strong>Hours to pay:</strong> {hoursText(hours.totalHours)}</div>
            {hours.billedHours !== null && (
              <div><strong>Hours to bill the family:</strong> {hoursText(hours.billedHours)} (rounded down to 15 minutes)</div>
            )}
          </div>
        )}

        <div>
          <label htmlFor="add-notes" style={labelStyle}>Notes</label>
          <textarea
            id="add-notes"
            value={form.notes}
            onChange={(e) => handleChange('notes', e.target.value)}
            placeholder="e.g. Session not tracked due to system issue"
            rows="3"
            style={{ ...inputStyle, resize: 'none' }}
          />
        </div>

        <div style={{ display: 'flex', gap: '12px' }}>
          <Button variant="secondary" onClick={handleClose} style={{ flex: 1 }}>Cancel</Button>
          <Button onClick={handleCreate} disabled={!canSubmit} style={{ flex: 1 }}>
            {busy ? 'Creating…' : 'Create Entry'}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default AddEntryModal;
