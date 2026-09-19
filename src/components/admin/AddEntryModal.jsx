import { useEffect, useState } from 'react';
import { format } from 'date-fns';
import Modal from '../Modal';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import useConfirm from '../../hooks/useConfirm';
import { createManualEntry } from '../../services/timeEntriesService';
import { getActiveStudents } from '../../services/studentsService';
import { inputStyle } from '../../styles/common';
import { fieldLabelStyle, autoFitGrid } from './adminStyles';

const initialForm = () => ({
  employeeId: '',
  type: 'tutoring',
  studentId: '',
  date: format(new Date(), 'yyyy-MM-dd'),
  clockIn: '09:00',
  clockOut: '10:00',
  notes: ''
});

const estimateHours = (clockIn, clockOut) => {
  const [inH, inM] = clockIn.split(':').map(Number);
  const [outH, outM] = clockOut.split(':').map(Number);
  let diff = (outH * 60 + outM) - (inH * 60 + inM);
  if (diff <= 0) diff += 24 * 60;
  return (Math.round((diff / 60) * 4) / 4).toFixed(2);
};

// Mounted only while open (fresh form each time). Loads the active-student
// list itself on open. Errors show inside the modal.
const AddEntryModal = ({ user, employees, onClose, onCreated, onSuccess }) => {
  const confirm = useConfirm();
  const [form, setForm] = useState(initialForm);
  const [activeStudents, setActiveStudents] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    getActiveStudents()
      .then((students) => { if (!cancelled) setActiveStudents(students); })
      .catch((err) => {
        console.error('Failed to load active students:', err);
        if (!cancelled) setError('Failed to load the student list. Please close this form and try again.');
      });
    return () => { cancelled = true; };
  }, []);

  const handleChange = (field, value) => setForm((prev) => ({ ...prev, [field]: value }));

  // Backdrop click, Escape, the header ×, and the Cancel button all end up
  // here — an admin who picked an employee/date/times (or typed notes)
  // before deciding to close shouldn't lose that with no warning.
  const handleClose = async () => {
    const initial = initialForm();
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

      const [year, month, day] = form.date.split('-').map(Number);
      const [clockInHour, clockInMin] = form.clockIn.split(':').map(Number);
      const [clockOutHour, clockOutMin] = form.clockOut.split(':').map(Number);

      const clockInDate = new Date(year, month - 1, day, clockInHour, clockInMin, 0, 0);
      const clockOutDate = new Date(year, month - 1, day, clockOutHour, clockOutMin, 0, 0);

      if (clockOutDate <= clockInDate) {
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
        clockOutDate.setDate(clockOutDate.getDate() + 1);
      }

      if (clockInDate > new Date()) {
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
        clockIn: clockInDate.toISOString(),
        clockOut: clockOutDate.toISOString(),
        notes: form.notes,
        createdBy: user.name
      }, user);

      onSuccess('Manual time entry created successfully!');
      await onCreated();
    } catch (err) {
      setError(err.message || 'Failed to create manual time entry.');
      setBusy(false);
    }
  };

  const canSubmit = !busy && form.employeeId && form.date && form.clockIn && form.clockOut;
  const required = <span style={{ color: '#dc2626' }}>*</span>;

  return (
    <Modal isOpen onClose={handleClose} title="Add Manual Time Entry" size="lg">
      <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {error && <Notice tone="error" onDismiss={() => setError('')}>{error}</Notice>}
        <div style={{
          padding: '12px 16px', backgroundColor: '#eff6ff', border: '1px solid #bfdbfe',
          borderRadius: '8px', fontSize: '13px', color: '#1e40af'
        }}>
          Use this form to add hours that were not tracked through the normal clock in/out process.
          This entry will be marked as manually created for audit purposes.
        </div>

        <div style={autoFitGrid}>
          <div>
            <label htmlFor="add-employee" style={fieldLabelStyle}>Employee {required}</label>
            <select id="add-employee" value={form.employeeId} onChange={(e) => handleChange('employeeId', e.target.value)} style={inputStyle}>
              <option value="">Select an employee...</option>
              {employees.filter((e) => e.isActive !== false).map((emp) => (
                <option key={emp.id} value={emp.id}>{emp.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="add-type" style={fieldLabelStyle}>Type {required}</label>
            <select id="add-type" value={form.type} onChange={(e) => handleChange('type', e.target.value)} style={inputStyle}>
              <option value="tutoring">Tutoring</option>
              <option value="teaching">Teaching</option>
              <option value="admin">Admin</option>
            </select>
          </div>
        </div>

        {form.type === 'tutoring' && (
          <div>
            <label htmlFor="add-student" style={fieldLabelStyle}>Student {required}</label>
            <select id="add-student" value={form.studentId} onChange={(e) => handleChange('studentId', e.target.value)} style={inputStyle}>
              <option value="">Select a student...</option>
              {activeStudents.map((student) => (
                <option key={student.id} value={student.id}>{student.name}</option>
              ))}
            </select>
          </div>
        )}

        <div style={{ ...autoFitGrid, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
          <div>
            <label htmlFor="add-date" style={fieldLabelStyle}>Date {required}</label>
            <input
              id="add-date"
              type="date"
              value={form.date}
              max={format(new Date(), 'yyyy-MM-dd')}
              onChange={(e) => handleChange('date', e.target.value)}
              style={inputStyle}
            />
          </div>
          <div>
            <label htmlFor="add-in" style={fieldLabelStyle}>Clock In Time {required}</label>
            <input id="add-in" type="time" value={form.clockIn} onChange={(e) => handleChange('clockIn', e.target.value)} style={inputStyle} />
          </div>
          <div>
            <label htmlFor="add-out" style={fieldLabelStyle}>Clock Out Time {required}</label>
            <input id="add-out" type="time" value={form.clockOut} onChange={(e) => handleChange('clockOut', e.target.value)} style={inputStyle} />
          </div>
        </div>

        {form.clockIn && form.clockOut && (
          <div style={{
            padding: '10px 16px', backgroundColor: '#f9fafb', borderRadius: '8px',
            border: '1px solid #e5e7eb', fontSize: '14px', color: '#374151'
          }}>
            <strong>Estimated hours:</strong> {estimateHours(form.clockIn, form.clockOut)}
            <span style={{ fontSize: '12px', color: '#6b7280', marginLeft: '8px' }}>(rounded to nearest 15 min)</span>
          </div>
        )}

        <div>
          <label htmlFor="add-notes" style={fieldLabelStyle}>Notes</label>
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
            {busy ? 'Creating...' : 'Create Entry'}
          </Button>
        </div>
      </div>
    </Modal>
  );
};

export default AddEntryModal;
