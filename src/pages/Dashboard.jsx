import { useState, useEffect } from 'react';
import { format, differenceInMinutes } from 'date-fns';
import Button from '../components/Button';
import Modal from '../components/Modal';
import PINPad from '../components/PINPad';
import {
  clockIn,
  clockOut,
  getActiveEntry,
  editTimeEntry
} from '../services/timeEntriesService';
import { getActiveStudents, addStudent } from '../services/studentsService';
import { verifyAdminPin, logout, isAdmin } from '../services/authService';

const Dashboard = ({ user, onLogout, onViewAdmin }) => {
  const [activeEntry, setActiveEntry] = useState(null);
  const [students, setStudents] = useState([]);
  const [showClockInModal, setShowClockInModal] = useState(false);
  const [showStudentModal, setShowStudentModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showAddStudentModal, setShowAddStudentModal] = useState(false);
  const [clockInType, setClockInType] = useState(null); // 'tutoring' or 'teaching'
  const [selectedStudent, setSelectedStudent] = useState(null);
  const [newStudentName, setNewStudentName] = useState('');
  const [currentTime, setCurrentTime] = useState(new Date());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Edit modal states
  const [editComment, setEditComment] = useState('');
  const [showAdminPinModal, setShowAdminPinModal] = useState(false);
  const [adminPinVerified, setAdminPinVerified] = useState(false);

  // Load active entry and students on mount
  useEffect(() => {
    loadActiveEntry();
    loadStudents();
  }, [user]);

  // Update current time every second
  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(new Date());
    }, 1000);

    return () => clearInterval(timer);
  }, []);

  // Auto logout after 15 minutes of inactivity
  useEffect(() => {
    let timeout;

    const resetTimeout = () => {
      if (timeout) clearTimeout(timeout);
      timeout = setTimeout(() => {
        handleLogout();
      }, 15 * 60 * 1000); // 15 minutes
    };

    const events = ['mousedown', 'keydown', 'scroll', 'touchstart'];
    events.forEach(event => {
      document.addEventListener(event, resetTimeout);
    });

    resetTimeout();

    return () => {
      if (timeout) clearTimeout(timeout);
      events.forEach(event => {
        document.removeEventListener(event, resetTimeout);
      });
    };
  }, []);

  const loadActiveEntry = async () => {
    try {
      const entry = await getActiveEntry(user.id);

      // Check if they forgot to clock out and auto-clocked out
      if (entry && entry.isAutoClockOut) {
        setActiveEntry(entry);
        setShowEditModal(true);
        setError('You were automatically clocked out after 8 hours. Please verify and edit if needed.');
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
      handleClockIn(type, null, null);
    }
  };

  const handleStudentSelect = (student) => {
    setSelectedStudent(student);
    setShowStudentModal(false);
    handleClockIn('tutoring', student.id, student.name);
  };

  const handleClockIn = async (type, studentId, studentName) => {
    setLoading(true);
    setError('');

    try {
      const entry = await clockIn(user.id, user.name, type, studentId, studentName);
      setActiveEntry(entry);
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
      alert('Clocked out successfully!');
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
      alert('Student added successfully!');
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
      // For auto clock-out, we just need to confirm the times are correct
      // Or allow them to edit if needed
      await editTimeEntry(
        activeEntry.id,
        { isAutoClockOut: false }, // Clear the auto clock-out flag
        adminPinVerified,
        editComment,
        user.name
      );

      setShowEditModal(false);
      setEditComment('');
      setAdminPinVerified(false);
      setActiveEntry(null);
      alert('Time entry updated successfully!');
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
    const diffMs = currentTime - start;
    const hours = Math.floor(diffMs / 3600000);
    const minutes = Math.floor((diffMs % 3600000) / 60000);
    const seconds = Math.floor((diffMs % 60000) / 1000);

    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  };

  return (
    <div className="min-h-screen bg-gray-100">
      {/* Header */}
      <div className="bg-white shadow">
        <div className="max-w-4xl mx-auto px-4 py-4 flex justify-between items-center">
          <div>
            <h1 className="text-2xl font-bold text-blue-600">Time Tracker</h1>
            <p className="text-gray-600">Welcome, {user.name}</p>
          </div>
          <div className="flex gap-2">
            {isAdmin(user) && (
              <Button onClick={onViewAdmin} variant="secondary" size="md">
                Admin Panel
              </Button>
            )}
            <Button onClick={handleLogout} variant="danger" size="md">
              Logout
            </Button>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-4xl mx-auto px-4 py-8">
        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700">
            {error}
          </div>
        )}

        {/* Status Card */}
        <div className="bg-white rounded-lg shadow-lg p-8 mb-6">
          <div className="text-center">
            <div className="text-6xl font-bold mb-4">
              {currentTime.toLocaleTimeString('en-US', {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: true
              })}
            </div>
            <div className="text-xl text-gray-600 mb-6">
              {format(currentTime, 'EEEE, MMMM d, yyyy')}
            </div>

            {activeEntry ? (
              <div className="bg-green-50 border-2 border-green-500 rounded-lg p-6">
                <div className="text-2xl font-bold text-green-700 mb-2">
                  CLOCKED IN
                </div>
                <div className="text-lg text-gray-700 mb-2">
                  Type: <span className="font-semibold capitalize">{activeEntry.type}</span>
                </div>
                {activeEntry.studentName && (
                  <div className="text-lg text-gray-700 mb-2">
                    Student: <span className="font-semibold">{activeEntry.studentName}</span>
                  </div>
                )}
                <div className="text-4xl font-mono font-bold text-green-700 my-4">
                  {getElapsedTime()}
                </div>
                <div className="text-sm text-gray-600">
                  Clocked in at {format(new Date(activeEntry.clockIn), 'h:mm a')}
                </div>
              </div>
            ) : (
              <div className="bg-gray-50 border-2 border-gray-300 rounded-lg p-6">
                <div className="text-2xl font-bold text-gray-700">
                  NOT CLOCKED IN
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Action Buttons */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {!activeEntry ? (
            <>
              <Button
                onClick={() => handleClockInClick('tutoring')}
                variant="primary"
                size="xl"
                fullWidth
                disabled={loading}
              >
                Clock In - Tutoring
              </Button>
              <Button
                onClick={() => handleClockInClick('teaching')}
                variant="success"
                size="xl"
                fullWidth
                disabled={loading}
              >
                Clock In - Teaching
              </Button>
            </>
          ) : (
            <Button
              onClick={handleClockOut}
              variant="danger"
              size="xl"
              fullWidth
              disabled={loading}
            >
              Clock Out
            </Button>
          )}
        </div>
      </div>

      {/* Student Selection Modal */}
      <Modal
        isOpen={showStudentModal}
        onClose={() => setShowStudentModal(false)}
        title="Select Student"
        size="md"
      >
        <div className="space-y-3 max-h-96 overflow-y-auto">
          {students.map((student) => (
            <button
              key={student.id}
              onClick={() => handleStudentSelect(student)}
              className="w-full p-4 text-left border-2 border-gray-300 rounded-lg hover:border-blue-500 hover:bg-blue-50 transition-colors"
            >
              <div className="font-semibold text-lg">{student.name}</div>
            </button>
          ))}
        </div>

        <div className="mt-6 pt-6 border-t">
          <Button
            onClick={() => {
              setShowStudentModal(false);
              setShowAddStudentModal(true);
            }}
            variant="outline"
            fullWidth
          >
            + Add New Student
          </Button>
        </div>
      </Modal>

      {/* Add Student Modal */}
      <Modal
        isOpen={showAddStudentModal}
        onClose={() => setShowAddStudentModal(false)}
        title="Add New Student"
        size="sm"
      >
        <form onSubmit={handleAddStudent}>
          <div className="mb-6">
            <label className="block text-lg font-semibold mb-2">
              Student Name
            </label>
            <input
              type="text"
              value={newStudentName}
              onChange={(e) => setNewStudentName(e.target.value)}
              className="w-full px-4 py-3 text-lg border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
              placeholder="Enter student name"
              autoFocus
            />
          </div>

          <div className="flex gap-4">
            <Button
              type="button"
              onClick={() => setShowAddStudentModal(false)}
              variant="outline"
              fullWidth
            >
              Cancel
            </Button>
            <Button type="submit" fullWidth>
              Add Student
            </Button>
          </div>
        </form>
      </Modal>

      {/* Edit Modal for Auto Clock-Out */}
      <Modal
        isOpen={showEditModal}
        onClose={() => {}}
        title="Verify Time Entry"
        size="md"
      >
        <div className="mb-6 p-4 bg-yellow-50 border border-yellow-300 rounded">
          <p className="text-yellow-800 font-semibold">
            You were automatically clocked out after 8 hours.
          </p>
          <p className="text-sm text-yellow-700 mt-2">
            Please verify the times below and provide a comment to confirm or make changes.
          </p>
        </div>

        {activeEntry && (
          <div className="mb-6 space-y-2">
            <div className="flex justify-between">
              <span className="font-semibold">Type:</span>
              <span className="capitalize">{activeEntry.type}</span>
            </div>
            {activeEntry.studentName && (
              <div className="flex justify-between">
                <span className="font-semibold">Student:</span>
                <span>{activeEntry.studentName}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="font-semibold">Clock In:</span>
              <span>{format(new Date(activeEntry.clockIn), 'MM/dd/yyyy h:mm a')}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-semibold">Clock Out:</span>
              <span>{format(new Date(activeEntry.clockOut), 'MM/dd/yyyy h:mm a')}</span>
            </div>
            <div className="flex justify-between">
              <span className="font-semibold">Total Hours:</span>
              <span>{activeEntry.totalHours} hours</span>
            </div>
          </div>
        )}

        <form onSubmit={handleEditSubmit}>
          <div className="mb-6">
            <label className="block text-lg font-semibold mb-2">
              Comment (Required)
            </label>
            <textarea
              value={editComment}
              onChange={(e) => setEditComment(e.target.value)}
              className="w-full px-4 py-3 text-lg border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
              rows="3"
              placeholder="Explain why this entry was edited..."
              required
            />
          </div>

          {!adminPinVerified && (
            <div className="mb-4 p-3 bg-blue-50 border border-blue-200 rounded text-blue-800 text-sm">
              Admin PIN will be required to submit
            </div>
          )}

          <Button type="submit" fullWidth>
            Confirm & Continue
          </Button>
        </form>
      </Modal>

      {/* Admin PIN Modal */}
      <Modal
        isOpen={showAdminPinModal}
        onClose={() => setShowAdminPinModal(false)}
        title="Admin PIN Required"
        size="sm"
      >
        <PINPad
          title="Enter Admin PIN"
          onComplete={handleAdminPinSubmit}
        />
      </Modal>
    </div>
  );
};

export default Dashboard;
