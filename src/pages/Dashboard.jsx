import { useState, useEffect } from 'react';
import { format } from 'date-fns';
import Modal from '../components/Modal';
import PINPad from '../components/PINPad';
import CalendarView from '../components/CalendarView';
import PayPeriodOverview from '../components/PayPeriodOverview';
import KairosLogo from '../components/KairosLogo';
import {
  clockIn,
  clockOut,
  getActiveEntry,
  editTimeEntry,
  getEmployeeEntries
} from '../services/timeEntriesService';
import { getActiveStudents, addStudent } from '../services/studentsService';
import { verifyAdminPin, logout, isAdmin } from '../services/authService';

const Dashboard = ({ user, onLogout, onViewAdmin }) => {
  const [activeEntry, setActiveEntry] = useState(null);
  const [students, setStudents] = useState([]);
  const [showStudentModal, setShowStudentModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showAddStudentModal, setShowAddStudentModal] = useState(false);
  const [showNotesModal, setShowNotesModal] = useState(false);
  const [showCalendarModal, setShowCalendarModal] = useState(false);
  const [showPayPeriodModal, setShowPayPeriodModal] = useState(false);
  const [clockInType, setClockInType] = useState(null);
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [newStudentName, setNewStudentName] = useState('');
  const [notes, setNotes] = useState('');
  const [now, setNow] = useState(new Date());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [myEntries, setMyEntries] = useState([]);

  const [editComment, setEditComment] = useState('');
  const [showAdminPinModal, setShowAdminPinModal] = useState(false);
  const [adminPinVerified, setAdminPinVerified] = useState(false);

  useEffect(() => {
    loadActiveEntry();
    loadStudents();
    loadMyEntries();
  }, [user]);

  const loadMyEntries = async () => {
    try {
      const entries = await getEmployeeEntries(user.id);
      setMyEntries(entries);
    } catch (err) {
      console.error('Error loading entries:', err);
    }
  };

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let timeout;
    const resetTimeout = () => {
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(() => handleLogout(), 15 * 60 * 1000);
    };
    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'];
    events.forEach(event => document.addEventListener(event, resetTimeout));
    resetTimeout();
    return () => {
      if (timeout) clearTimeout(timeout);
      events.forEach(event => document.removeEventListener(event, resetTimeout));
    };
  }, []);

  const loadActiveEntry = async () => {
    try {
      const entry = await getActiveEntry(user.id);
      if (entry && entry.isAutoClockOut) {
        setActiveEntry(entry);
        setShowEditModal(true);
        setError('You were automatically clocked out after 8 hours.');
      } else {
        setActiveEntry(entry);
      }
    } catch (err) {
      console.error('Error loading active entry:', err);
    }
  };

  const loadStudents = async () => {
    try {
      const studentsData = await getActiveStudents();
      setStudents(studentsData);
    } catch (err) {
      console.error('Error loading students:', err);
    }
  };

  const handleClockInClick = (type) => {
    setClockInType(type);
    if (type === 'tutoring') {
      setShowStudentModal(true);
    } else {
      setShowNotesModal(true);
    }
  };

  const handleStudentSelect = (student) => {
    setSelectedStudent(student);
    setShowStudentModal(false);
    setShowNotesModal(true);
  };

  const handleNotesSubmit = () => {
    setShowNotesModal(false);
    if (clockInType === 'tutoring' && selectedStudent) {
      handleClockIn('tutoring', selectedStudent.id, selectedStudent.name, notes);
    } else {
      handleClockIn('teaching', null, null, notes);
    }
    setNotes('');
  };

  const handleClockIn = async (type, studentId, studentName, sessionNotes) => {
    setLoading(true);
    setError('');
    try {
      const entry = await clockIn(user.id, user.name, type, studentId, studentName, sessionNotes);
      setActiveEntry(entry);
      await loadMyEntries();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleClockOut = async () => {
    if (!activeEntry) return;
    setLoading(true);
    setError('');
    try {
      await clockOut(activeEntry.id);
      setActiveEntry(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleAddStudent = async (e) => {
    e.preventDefault();
    if (!newStudentName.trim()) return;
    try {
      const student = await addStudent(newStudentName, user.id);
      setStudents([...students, student]);
      setNewStudentName('');
      setShowAddStudentModal(false);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleAdminPinSubmit = async (pin) => {
    const isValid = await verifyAdminPin(pin);
    if (isValid) {
      setAdminPinVerified(true);
      setShowAdminPinModal(false);
    } else {
      setError('Invalid admin PIN');
      setTimeout(() => setError(''), 3000);
    }
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!adminPinVerified) {
      setShowAdminPinModal(true);
      return;
    }
    if (!editComment.trim()) {
      setError('Comment is required');
      return;
    }
    try {
      await editTimeEntry(activeEntry.id, { isAutoClockOut: false }, adminPinVerified, editComment, user.name);
      setShowEditModal(false);
      setEditComment('');
      setAdminPinVerified(false);
      setActiveEntry(null);
    } catch (err) {
      setError(err.message);
    }
  };

  const handleLogout = () => {
    logout();
    onLogout();
  };

  const getElapsedTime = () => {
    if (!activeEntry || !activeEntry.clockIn) return '00:00:00';
    const start = new Date(activeEntry.clockIn);
    const diffMs = now - start;
    const hours = Math.floor(diffMs / 3600000);
    const minutes = Math.floor((diffMs % 3600000) / 60000);
    const seconds = Math.floor((diffMs % 60000) / 1000);
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  };

  const hour = now.getHours();
  const minute = now.getMinutes().toString().padStart(2, '0');
  const isPM = hour >= 12;
  const displayHour = hour % 12 || 12;

  const buttonStyle = {
    width: '100%',
    padding: '24px',
    borderRadius: '16px',
    border: 'none',
    fontSize: '18px',
    fontWeight: 600,
    cursor: 'pointer',
    transition: 'background-color 0.15s'
  };

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      {/* Left Panel */}
      <div style={{
        width: '400px',
        minHeight: '100vh',
        backgroundColor: '#4e6b35',
        color: 'white',
        padding: '40px',
        display: 'flex',
        flexDirection: 'column'
      }}>
        <div>
          <div style={{ fontSize: '14px', opacity: 0.8 }}>
            {now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
          </div>
          <div style={{ marginTop: '8px', display: 'flex', alignItems: 'baseline' }}>
            <span style={{ fontSize: '80px', fontWeight: 300, letterSpacing: '-2px' }}>
              {displayHour}:{minute}
            </span>
            <span style={{ fontSize: '28px', marginLeft: '8px', opacity: 0.8 }}>
              {isPM ? 'pm' : 'am'}
            </span>
          </div>
        </div>

        {/* Clock In Status */}
        {activeEntry && (
          <div style={{
            marginTop: '32px',
            padding: '20px',
            backgroundColor: 'rgba(255,255,255,0.1)',
            borderRadius: '12px'
          }}>
            <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: '#8fbc3f' }}>
              Clocked In
            </div>
            <div style={{ fontSize: '36px', fontWeight: 300, fontFamily: 'monospace', marginTop: '8px' }}>
              {getElapsedTime()}
            </div>
            <div style={{ fontSize: '14px', opacity: 0.8, marginTop: '8px', textTransform: 'capitalize' }}>
              {activeEntry.type}{activeEntry.studentName && ` • ${activeEntry.studentName}`}
            </div>
          </div>
        )}

        {/* Quick Actions */}
        <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          <button
            onClick={() => setShowPayPeriodModal(true)}
            style={{
              width: '100%',
              padding: '12px 16px',
              backgroundColor: 'rgba(255,255,255,0.1)',
              border: 'none',
              borderRadius: '8px',
              color: 'white',
              textAlign: 'left',
              cursor: 'pointer',
              fontSize: '14px'
            }}
          >
            View Pay Period
          </button>
          <button
            onClick={() => setShowCalendarModal(true)}
            style={{
              width: '100%',
              padding: '12px 16px',
              backgroundColor: 'rgba(255,255,255,0.1)',
              border: 'none',
              borderRadius: '8px',
              color: 'white',
              textAlign: 'left',
              cursor: 'pointer',
              fontSize: '14px'
            }}
          >
            View Calendar
          </button>
          {isAdmin(user) && (
            <button
              onClick={onViewAdmin}
              style={{
                width: '100%',
                padding: '12px 16px',
                backgroundColor: 'rgba(255,255,255,0.1)',
                border: 'none',
                borderRadius: '8px',
                color: 'white',
                textAlign: 'left',
                cursor: 'pointer',
                fontSize: '14px'
              }}
            >
              Admin Panel
            </button>
          )}
        </div>

        <div style={{ marginTop: '32px', paddingTop: '32px', borderTop: '1px solid rgba(255,255,255,0.2)' }}>
          <KairosLogo size="sm" className="brightness-0 invert" />
          <p style={{ fontSize: '12px', marginTop: '8px', opacity: 0.7 }}>Time Tracker Kiosk</p>
        </div>
      </div>

      {/* Right Panel */}
      <div style={{ flex: 1, backgroundColor: '#f9fafb', display: 'flex', flexDirection: 'column' }}>
        {/* Header */}
        <div style={{
          backgroundColor: 'white',
          borderBottom: '1px solid #e5e7eb',
          padding: '16px 32px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <div>
            <h1 style={{ fontSize: '20px', fontWeight: 600, color: '#111827', margin: 0 }}>
              Hi, {user.name.split(' ')[0]}
            </h1>
            <p style={{ fontSize: '14px', color: '#6b7280', margin: '4px 0 0 0' }}>
              {activeEntry ? 'You are currently clocked in' : 'Ready to clock in?'}
            </p>
          </div>
          <button
            onClick={handleLogout}
            style={{
              background: 'none',
              border: 'none',
              color: '#6b7280',
              fontWeight: 500,
              cursor: 'pointer',
              fontSize: '14px'
            }}
          >
            Sign Out
          </button>
        </div>

        {/* Error */}
        {error && (
          <div style={{
            margin: '24px 32px 0',
            padding: '12px 16px',
            backgroundColor: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: '8px',
            color: '#dc2626',
            fontSize: '14px'
          }}>
            {error}
          </div>
        )}

        {/* Main Content */}
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '32px' }}>
          <div style={{ width: '100%', maxWidth: '400px' }}>
            {!activeEntry ? (
              <div>
                <p style={{ textAlign: 'center', color: '#6b7280', marginBottom: '24px' }}>
                  What are you working on?
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                  <button
                    onClick={() => handleClockInClick('tutoring')}
                    disabled={loading}
                    style={{
                      ...buttonStyle,
                      backgroundColor: '#4e6b35',
                      color: 'white'
                    }}
                  >
                    Clock In - Tutoring
                  </button>
                  <button
                    onClick={() => handleClockInClick('teaching')}
                    disabled={loading}
                    style={{
                      ...buttonStyle,
                      backgroundColor: '#6b8e23',
                      color: 'white'
                    }}
                  >
                    Clock In - Teaching
                  </button>
                </div>
              </div>
            ) : (
              <div style={{ textAlign: 'center' }}>
                <div style={{
                  width: '96px',
                  height: '96px',
                  margin: '0 auto 24px',
                  borderRadius: '50%',
                  backgroundColor: 'rgba(143, 188, 63, 0.2)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}>
                  <div style={{
                    width: '16px',
                    height: '16px',
                    borderRadius: '50%',
                    backgroundColor: '#6b8e23',
                    animation: 'pulse 2s infinite'
                  }} />
                </div>
                <h2 style={{ fontSize: '24px', fontWeight: 600, color: '#111827', marginBottom: '8px' }}>
                  Session in Progress
                </h2>
                <p style={{ color: '#6b7280', textTransform: 'capitalize', marginBottom: '4px' }}>
                  {activeEntry.type}{activeEntry.studentName && ` with ${activeEntry.studentName}`}
                </p>
                <p style={{ color: '#9ca3af', fontSize: '14px', marginBottom: '32px' }}>
                  Started at {format(new Date(activeEntry.clockIn), 'h:mm a')}
                </p>
                <button
                  onClick={handleClockOut}
                  disabled={loading}
                  style={{
                    ...buttonStyle,
                    backgroundColor: '#dc2626',
                    color: 'white'
                  }}
                >
                  Clock Out
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modals */}
      <Modal isOpen={showStudentModal} onClose={() => setShowStudentModal(false)} title="Select Student" size="md">
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '400px', overflowY: 'auto' }}>
          {students.map((student) => (
            <button
              key={student.id}
              onClick={() => handleStudentSelect(student)}
              style={{
                width: '100%',
                padding: '16px',
                textAlign: 'left',
                backgroundColor: '#f9fafb',
                border: 'none',
                borderRadius: '12px',
                cursor: 'pointer',
                fontSize: '16px',
                fontWeight: 500
              }}
            >
              {student.name}
            </button>
          ))}
        </div>
        <div style={{ marginTop: '24px', paddingTop: '24px', borderTop: '1px solid #e5e7eb' }}>
          <button
            onClick={() => { setShowStudentModal(false); setShowAddStudentModal(true); }}
            style={{ width: '100%', padding: '12px', background: 'none', border: 'none', color: '#4e6b35', fontWeight: 500, cursor: 'pointer' }}
          >
            + Add New Student
          </button>
        </div>
      </Modal>

      <Modal isOpen={showAddStudentModal} onClose={() => setShowAddStudentModal(false)} title="Add New Student" size="sm">
        <form onSubmit={handleAddStudent}>
          <input
            type="text"
            value={newStudentName}
            onChange={(e) => setNewStudentName(e.target.value)}
            placeholder="Student name"
            autoFocus
            style={{ width: '100%', padding: '12px 16px', border: '1px solid #d1d5db', borderRadius: '12px', fontSize: '16px', marginBottom: '24px', boxSizing: 'border-box' }}
          />
          <div style={{ display: 'flex', gap: '12px' }}>
            <button type="button" onClick={() => setShowAddStudentModal(false)} style={{ flex: 1, padding: '12px', border: '1px solid #d1d5db', borderRadius: '12px', background: 'white', cursor: 'pointer' }}>Cancel</button>
            <button type="submit" style={{ flex: 1, padding: '12px', border: 'none', borderRadius: '12px', backgroundColor: '#4e6b35', color: 'white', cursor: 'pointer' }}>Add</button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={showNotesModal} onClose={() => { setShowNotesModal(false); setNotes(''); }} title="Session Notes" size="md">
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="Add notes about this session (optional)"
          rows="4"
          style={{ width: '100%', padding: '12px 16px', border: '1px solid #d1d5db', borderRadius: '12px', fontSize: '16px', marginBottom: '24px', resize: 'none', boxSizing: 'border-box' }}
        />
        <div style={{ display: 'flex', gap: '12px' }}>
          <button onClick={() => { setShowNotesModal(false); setNotes(''); }} style={{ flex: 1, padding: '12px', border: '1px solid #d1d5db', borderRadius: '12px', background: 'white', cursor: 'pointer' }}>Skip</button>
          <button onClick={handleNotesSubmit} style={{ flex: 1, padding: '12px', border: 'none', borderRadius: '12px', backgroundColor: '#4e6b35', color: 'white', cursor: 'pointer' }}>Clock In</button>
        </div>
      </Modal>

      <Modal isOpen={showPayPeriodModal} onClose={() => setShowPayPeriodModal(false)} title="Pay Period Overview" size="lg">
        <PayPeriodOverview employeeId={user.id} />
      </Modal>

      <Modal isOpen={showCalendarModal} onClose={() => setShowCalendarModal(false)} title="My Calendar" size="xl">
        <CalendarView entries={myEntries} onClose={() => setShowCalendarModal(false)} />
      </Modal>

      <Modal isOpen={showEditModal} onClose={() => {}} title="Verify Time Entry" size="md">
        <div style={{ marginBottom: '24px', padding: '16px', backgroundColor: '#fefce8', border: '1px solid #fde68a', borderRadius: '12px' }}>
          <p style={{ color: '#92400e', fontWeight: 500 }}>You were automatically clocked out after 8 hours.</p>
        </div>
        {activeEntry && (
          <div style={{ marginBottom: '24px', fontSize: '14px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f3f4f6' }}>
              <span style={{ color: '#6b7280' }}>Type</span>
              <span style={{ fontWeight: 500, textTransform: 'capitalize' }}>{activeEntry.type}</span>
            </div>
            {activeEntry.studentName && (
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f3f4f6' }}>
                <span style={{ color: '#6b7280' }}>Student</span>
                <span style={{ fontWeight: 500 }}>{activeEntry.studentName}</span>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f3f4f6' }}>
              <span style={{ color: '#6b7280' }}>Clock In</span>
              <span style={{ fontWeight: 500 }}>{format(new Date(activeEntry.clockIn), 'h:mm a')}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f3f4f6' }}>
              <span style={{ color: '#6b7280' }}>Clock Out</span>
              <span style={{ fontWeight: 500 }}>{format(new Date(activeEntry.clockOut), 'h:mm a')}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0' }}>
              <span style={{ color: '#6b7280' }}>Total Hours</span>
              <span style={{ fontWeight: 500 }}>{activeEntry.totalHours}h</span>
            </div>
          </div>
        )}
        <form onSubmit={handleEditSubmit}>
          <textarea
            value={editComment}
            onChange={(e) => setEditComment(e.target.value)}
            placeholder="Add a comment (required)"
            rows="3"
            required
            style={{ width: '100%', padding: '12px 16px', border: '1px solid #d1d5db', borderRadius: '12px', fontSize: '16px', marginBottom: '16px', resize: 'none', boxSizing: 'border-box' }}
          />
          <button type="submit" style={{ width: '100%', padding: '12px', border: 'none', borderRadius: '12px', backgroundColor: '#4e6b35', color: 'white', cursor: 'pointer', fontWeight: 500 }}>Confirm</button>
        </form>
      </Modal>

      <Modal isOpen={showAdminPinModal} onClose={() => setShowAdminPinModal(false)} title="Admin PIN Required" size="sm">
        <PINPad onComplete={handleAdminPinSubmit} variant="kiosk" />
      </Modal>

      <style>{`
        @keyframes pulse {
          0%, 100% { opacity: 1; }
          50% { opacity: 0.5; }
        }
      `}</style>
    </div>
  );
};

export default Dashboard;
