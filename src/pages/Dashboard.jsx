import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import { format } from 'date-fns';
import Modal from '../components/Modal';
import PINPad from '../components/PINPad';
import PayPeriodOverview from '../components/PayPeriodOverview';
import KairosLogo from '../components/KairosLogo';
import FloorPlan from '../components/rooms/FloorPlan';
import {
  clockIn,
  clockOut,
  getEntryById,
  checkAndAutoClockOut,
  getAutoClockOutMessage,
  getAutoClockOutTime,
  subscribeToActiveEntry,
  editTimeEntry,
  getEmployeeEntries,
  keepClockFunctionsWarm,
} from '../services/timeEntriesService';
import { subscribeToActiveStudents, addStudent } from '../services/studentsService';
import { verifyAdminPin, isAdmin } from '../services/authService';
import { getSettings, subscribeToSettings } from '../services/settingsService';
import { getTodayInTimezone, normalizeTimezone, subscribeToRoomData } from '../services/roomsService';

// Only shown after their tab/button is opened, so they stay out of the main
// bundle that has to download before the PIN screen is usable.
const CalendarView = lazy(() => import('../components/CalendarView'));
const TutorAvailabilityEditor = lazy(() => import('../components/tutors/TutorAvailabilityEditor'));

const localTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Los_Angeles';

const RECENT_STUDENT_LIMIT = 5;

// Most recent distinct tutoring students, newest first (entries arrive
// sorted by clockIn desc).
const getRecentTutoringStudentIds = (entries) => {
  const seen = new Set();
  const recent = [];
  for (const entry of entries) {
    if (entry.type === 'tutoring' && entry.studentId && !seen.has(entry.studentId)) {
      seen.add(entry.studentId);
      recent.push(entry.studentId);
      if (recent.length >= RECENT_STUDENT_LIMIT) break;
    }
  }
  return recent;
};

const Dashboard = ({ user, onLogout, onViewAdmin, onViewClientIntake, onViewSchedule }) => {
  const [activeEntry, setActiveEntry] = useState(null);
  const [students, setStudents] = useState([]);
  const [showEditModal, setShowEditModal] = useState(false);
  const [showAddStudentModal, setShowAddStudentModal] = useState(false);
  const [showNotesModal, setShowNotesModal] = useState(false);
  const [clockInType, setClockInType] = useState(null);
  const [newStudentFirstName, setNewStudentFirstName] = useState('');
  const [newStudentLastName, setNewStudentLastName] = useState('');
  const [notes, setNotes] = useState('');
  const [addingStudent, setAddingStudent] = useState(false);
  const [now, setNow] = useState(new Date());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [myEntries, setMyEntries] = useState([]);
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);

  const [editComment, setEditComment] = useState('');
  const [showAdminPinModal, setShowAdminPinModal] = useState(false);
  const [adminPinChecking, setAdminPinChecking] = useState(false);
  const [adminPinVerified, setAdminPinVerified] = useState(false);
  // The actual PIN value, kept only long enough to pass to editTimeEntry's
  // real server-side verification — adminPinVerified alone is just a local
  // UI flag, not something the server can check.
  const [verifiedAdminPin, setVerifiedAdminPin] = useState(null);
  const [clockActionCompleted, setClockActionCompleted] = useState(false);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [settings, setSettings] = useState(null);
  const [showLogoutWarning, setShowLogoutWarning] = useState(false);
  const [logoutCountdown, setLogoutCountdown] = useState(10);
  const [showClockOutConfirm, setShowClockOutConfirm] = useState(false);
  const [staySignedInTrigger, setStaySignedInTrigger] = useState(0);
  const [studentSearch, setStudentSearch] = useState('');
  const [recentStudentIds, setRecentStudentIds] = useState([]);
  const [currentView, setCurrentView] = useState('clockIn');
  const [roomBookings, setRoomBookings] = useState([]);
  const [roomDataStale, setRoomDataStale] = useState(false);
  const [roomBlocks, setRoomBlocks] = useState([]);
  const [roomTimezone, setRoomTimezone] = useState(localTimezone);
  const activeEntryRef = useRef(null);
  const displayedAutoClockOutEntryIdRef = useRef(null);
  // Synchronous (not state-based) re-entry guard: a rapid double-tap on a
  // clock-in button fires two event handlers before React re-renders with
  // loading=true, so a state check alone can't prevent two active entries.
  const clockInInFlightRef = useRef(false);
  const timezone = settings?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone;

  const showAutoClockOutNotice = (entry) => {
    displayedAutoClockOutEntryIdRef.current = entry.id;
    setActiveEntry(entry);
    setShowEditModal(true);
    setShowNotesModal(false);
    setError(getAutoClockOutMessage(entry));
  };

  // Responsive breakpoints - tablet first (iPad portrait ~768-1024px)
  const isDesktop = windowWidth > 1200;
  const isMobile = windowWidth <= 600;
  const isTablet = !isMobile && !isDesktop;

  // Detect portrait orientation on tablet
  const [isPortrait, setIsPortrait] = useState(window.innerHeight > window.innerWidth);

  useEffect(() => {
    const handleResize = () => {
      setWindowWidth(window.innerWidth);
      setIsPortrait(window.innerHeight > window.innerWidth);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // One unbounded history fetch feeds both the calendar and the "recent
  // students" shortcuts — they used to each run their own identical query.
  const loadMyEntries = useCallback(async () => {
    try {
      const entries = await getEmployeeEntries(user.id);
      setMyEntries(entries);
      setRecentStudentIds(getRecentTutoringStudentIds(entries));
    } catch (err) {
      console.error('Error loading entries:', err);
    }
  }, [user.id]);

  const handleLogout = useCallback(async (reason = 'manual_sign_out') => {
    await onLogout(reason);
  }, [onLogout]);

  // Load non-clock data on user change
  useEffect(() => {
    loadMyEntries();
  }, [user, loadMyEntries]);

  useEffect(() => keepClockFunctionsWarm(), []);

  // Live student list — this kiosk can stay open for a long shift, and a
  // one-shot fetch here used to keep a since-archived student selectable
  // (and submittable on a clock-in) until the page remounted.
  useEffect(() => {
    const unsubscribe = subscribeToActiveStudents((list) => setStudents(list));
    return unsubscribe;
  }, []);

  // Live settings subscription — this kiosk can stay open across a pay-period
  // boundary change or timezone edit, and a stale one-shot fetch here used to
  // get baked into a clock-in's stored pay-period bucket (see clockIn calls
  // below) until the next reload.
  useEffect(() => {
    const unsubscribe = subscribeToSettings((s) => setSettings(s));
    return unsubscribe;
  }, []);

  // Real-time listener for active entry — syncs across devices
  useEffect(() => {
    let unmounted = false;
    // Track auto-clock-out entry ID so the follow-up empty snapshot preserves modal state
    let pendingAutoClockOutId = null;

    const unsubscribe = subscribeToActiveEntry(user.id, async (result) => {
      if (unmounted) return;
      const previousEntry = activeEntryRef.current;

      if (result.type === 'active') {
        activeEntryRef.current = result.entry;
        setActiveEntry(result.entry);
      } else if (result.type === 'autoClockOut') {
        // Keep ref populated so the follow-up empty snapshot doesn't clobber modal
        pendingAutoClockOutId = result.entry.id;
        activeEntryRef.current = null;
        showAutoClockOutNotice(result.entry);
        loadMyEntries();
      } else if (result.type === 'empty') {
        // If this empty snapshot is the follow-up from our own auto-clock-out, skip it
        if (pendingAutoClockOutId) {
          pendingAutoClockOutId = null;
          return;
        }
        // Entry disappeared — check if it was auto-clocked-out on another device.
        // Don't clear activeEntry until that check actually confirms it's gone:
        // a network blip here must never make a still-clocked-in employee look
        // clocked out (that risks a duplicate entry if they clock in again).
        if (previousEntry && previousEntry.id) {
          try {
            const closedEntry = await getEntryById(previousEntry.id);
            if (unmounted) return;
            activeEntryRef.current = null;
            if (closedEntry && closedEntry.isAutoClockOut) {
              showAutoClockOutNotice(closedEntry);
            } else {
              // Normal clock-out (another device or admin) or entry was deleted
              setActiveEntry(null);
            }
            loadMyEntries();
          } catch {
            if (unmounted) return;
            setError('Connection issue — unable to confirm your clock-in status. Your session should still be active; please check your connection.');
          }
        } else {
          activeEntryRef.current = null;
          setActiveEntry(null);
          loadMyEntries();
        }
      } else if (result.type === 'error') {
        setError('Connection issue — unable to confirm your clock-in status. Your session should still be active; please check your connection.');
      }
    }, timezone);

    return () => {
      unmounted = true;
      unsubscribe();
    };
  }, [user.id, timezone, loadMyEntries]);

  useEffect(() => {
    if (activeEntry && !activeEntry.clockOut) return;

    const latestAutoClockOut = myEntries.find((entry) => entry.isAutoClockOut);
    if (!latestAutoClockOut) return;
    if (displayedAutoClockOutEntryIdRef.current === latestAutoClockOut.id) return;

    showAutoClockOutNotice(latestAutoClockOut);
  }, [myEntries, activeEntry]);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    if (currentView !== 'floorplan') return undefined;

    let cancelled = false;
    let unsubscribe = () => {};
    setRoomDataStale(false);

    const loadRoomData = async () => {
      try {
        const appSettings = await getSettings();
        if (cancelled) return;

        const resolvedTimezone = normalizeTimezone(appSettings?.timezone || localTimezone);
        const today = getTodayInTimezone(resolvedTimezone);
        setRoomTimezone(resolvedTimezone);

        unsubscribe = subscribeToRoomData(today, ({ bookings, blocks, stale }) => {
          if (cancelled) return;
          setRoomBookings(bookings);
          setRoomBlocks(blocks);
          setRoomDataStale(Boolean(stale));
        });
      } catch (err) {
        console.error('Failed to load room availability:', err);
      }
    };

    loadRoomData();

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [currentView]);

  // Auto logout 40 seconds after clock in/out (show warning at 30 seconds)
  // Only triggers after a clock action, not on general inactivity
  // Disabled for admin users
  useEffect(() => {
    // Skip auto logout for admin users
    if (isAdmin(user)) return;

    // Don't arm (or keep showing) the countdown while the employee has
    // unsaved text in a form — session notes, an auto-clock-out comment, or
    // a new student's name. The warning overlay renders on top of every
    // other modal, so without this it can hide an in-progress form and then
    // silently sign out through it, discarding whatever was typed.
    const formOpen = showNotesModal || showEditModal || showAddStudentModal;
    if (formOpen) {
      setShowLogoutWarning(false);
      return;
    }

    if (clockActionCompleted) {
      const warningTimeout = setTimeout(() => {
        setShowLogoutWarning(true);
        setLogoutCountdown(10);
      }, 30 * 1000);

      const logoutTimeout = setTimeout(() => {
        handleLogout('kiosk_auto_sign_out');
      }, 40 * 1000);

      return () => {
        clearTimeout(warningTimeout);
        clearTimeout(logoutTimeout);
      };
    }
  }, [clockActionCompleted, staySignedInTrigger, user, handleLogout, showNotesModal, showEditModal, showAddStudentModal]);

  // Targeted auto clock-out timeout — fires at the exact deadline instead of polling
  useEffect(() => {
    if (!activeEntry || activeEntry.clockOut) return;

    const autoClockOutTime = getAutoClockOutTime(activeEntry.clockIn, timezone);
    const msUntilAutoClockOut = autoClockOutTime.getTime() - Date.now();

    if (msUntilAutoClockOut <= 0) {
      // Already past deadline — trigger immediately
      checkAndAutoClockOut(activeEntry.id, timezone).then((result) => {
        if (result) {
          activeEntryRef.current = null;
          showAutoClockOutNotice(result);
          loadMyEntries();
        }
      });
      return;
    }

    const timeout = setTimeout(async () => {
      const result = await checkAndAutoClockOut(activeEntry.id, timezone);
      if (result) {
        activeEntryRef.current = null;
        showAutoClockOutNotice(result);
        loadMyEntries();
      }
    }, msUntilAutoClockOut + 1000); // +1s buffer

    return () => clearTimeout(timeout);
  }, [activeEntry, timezone, loadMyEntries]);

  // Safety net: periodic auto clock-out checks (handles sleep/background throttling)
  useEffect(() => {
    if (!activeEntry || activeEntry.clockOut) return;

    let cancelled = false;
    const runCheck = async () => {
      const result = await checkAndAutoClockOut(activeEntry.id, timezone);
      if (cancelled || !result) return;
      activeEntryRef.current = null;
      showAutoClockOutNotice(result);
      loadMyEntries();
    };

    const interval = setInterval(runCheck, 60 * 1000);
    const handleVisibility = () => {
      if (!document.hidden) runCheck();
    };

    window.addEventListener('focus', handleVisibility);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener('focus', handleVisibility);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [activeEntry, timezone, loadMyEntries]);

  // Countdown timer when warning is shown
  useEffect(() => {
    if (showLogoutWarning && logoutCountdown > 0) {
      const interval = setInterval(() => {
        setLogoutCountdown(prev => prev - 1);
      }, 1000);
      return () => clearInterval(interval);
    }
  }, [showLogoutWarning, logoutCountdown]);

  const handleStaySignedIn = () => {
    setShowLogoutWarning(false);
    setLogoutCountdown(10);
    // Increment trigger to restart the timeout timer (keeps clockActionCompleted true)
    setStaySignedInTrigger(prev => prev + 1);
  };

  const handleClockInClick = (type) => {
    setClockInType(type);
    if (type === 'tutoring') {
      setCurrentView('studentSelect');
    } else {
      // Clock in immediately for teaching/admin - notes will be added at clock out
      handleClockIn(type, null, null, null);
    }
  };

  const handleStudentSelect = (student) => {
    setStudentSearch('');
    setCurrentView('clockIn');
    // Clock in immediately for tutoring - notes will be added at clock out
    handleClockIn('tutoring', student.id, student.name, null);
  };

  const handleBackToClockIn = () => {
    setCurrentView('clockIn');
    setClockInType(null);
    setStudentSearch('');
  };

  // Backdrop click, Escape, the header ×, and the explicit Cancel button all
  // route through this — a stray tap on a touchscreen kiosk shouldn't
  // silently wipe a name that's already been typed in.
  const handleCloseAddStudentModal = () => {
    if ((newStudentFirstName.trim() || newStudentLastName.trim()) && !window.confirm('Discard this new student?')) {
      return;
    }
    setShowAddStudentModal(false);
    setNewStudentFirstName('');
    setNewStudentLastName('');
  };

  // Backdrop click, Escape, and the header × all route through Modal's
  // onClose — none of them are a deliberate "Skip" choice, so silently
  // wiping typed notes there (as opposed to the explicit Skip button) would
  // lose real session notes to a stray tap on a touchscreen kiosk.
  const handleCloseNotesModal = () => {
    if (notes.trim() && !window.confirm('Discard these session notes?')) {
      return;
    }
    setShowNotesModal(false);
    setNotes('');
    setClockInType(null);
  };

  const handleNotesSubmit = async () => {
    setShowNotesModal(false);
    if (!activeEntry) {
      setError('This session was already closed, so your notes were not saved.');
      setTimeout(() => setError(''), 4000);
      setNotes('');
      return;
    }
    if (activeEntry) {
      const switchMatch = clockInType?.match(/^switchTo(\w+)$/);
      if (switchMatch) {
        if (clockInInFlightRef.current) return;
        clockInInFlightRef.current = true;
        const targetType = switchMatch[1].toLowerCase();
        setLoading(true);
        try {
          if (targetType === 'tutoring') {
            // Switching to tutoring - clock out with notes then show student select
            await clockOut(activeEntry.id, notes);
            setActiveEntry(null);
            setClockInType('tutoring');
            setCurrentView('studentSelect');
          } else {
            // Switching to teaching/admin - clock out with notes then clock in.
            // Clear activeEntry as soon as the clock-out lands: if the
            // following clockIn then fails (network drop), the UI shouldn't
            // keep showing a session that Firestore has already closed.
            await clockOut(activeEntry.id, notes);
            setActiveEntry(null);
            await loadMyEntries();
            const entry = await clockIn(user.id, user.name, targetType, null, null, null);
            setActiveEntry(entry);
            await loadMyEntries();
            setClockInType(null);
          }
          // Only clear the typed notes once the clock-out that used them
          // has actually landed — clearing them unconditionally (the old
          // behavior) would silently lose real session notes if a network
          // failure here left the employee needing to retry.
          setNotes('');
        } catch (err) {
          setError(err.message);
        } finally {
          setLoading(false);
          clockInInFlightRef.current = false;
        }
      } else {
        // Regular clock out with notes — await so a failure doesn't clear
        // the notes below. handleClockOutWithNotes keeps activeEntry set
        // on failure, so a retry reopens this modal with the typed text
        // still there instead of an empty textarea.
        const succeeded = await handleClockOutWithNotes(notes);
        if (succeeded) {
          setNotes('');
        }
      }
    }
  };

  const handleClockIn = async (type, studentId, studentName, sessionNotes) => {
    if (clockInInFlightRef.current) return;
    clockInInFlightRef.current = true;
    setLoading(true);
    setError('');
    try {
      const entry = await clockIn(user.id, user.name, type, studentId, studentName, sessionNotes);
      activeEntryRef.current = entry;
      setActiveEntry(entry);
      await loadMyEntries();
      setClockActionCompleted(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      clockInInFlightRef.current = false;
    }
  };

  const handleClockOut = async () => {
    if (!activeEntry) return;
    setShowClockOutConfirm(false);

    // Show notes modal before clocking out for both tutoring and teaching
    setShowNotesModal(true);
  };

  // Returns whether the clock-out actually landed, so callers that hold
  // onto sessionNotes (the Session Notes modal) know whether it's safe to
  // clear that state or whether it needs to survive for a retry.
  const handleClockOutWithNotes = async (sessionNotes) => {
    if (!activeEntry) return false;
    setLoading(true);
    setError('');
    try {
      await clockOut(activeEntry.id, sessionNotes);
      activeEntryRef.current = null;
      setActiveEntry(null);
      await loadMyEntries();
      setClockActionCompleted(true);
      return true;
    } catch (err) {
      setError(err.message);
      return false;
    } finally {
      setLoading(false);
    }
  };

  const handleSwitchType = async (targetType) => {
    if (!activeEntry) return;
    if (clockInInFlightRef.current) return;
    setLoading(true);
    setError('');
    try {
      if (targetType === 'tutoring') {
        // Switching TO tutoring - show notes modal, then student select
        setShowNotesModal(true);
        setClockInType('switchToTutoring');
        setLoading(false);
        return;
      }
      // Switching TO teaching or admin
      if (activeEntry.type === 'tutoring') {
        // From tutoring - show notes prompt first
        setShowNotesModal(true);
        setClockInType(`switchTo${targetType.charAt(0).toUpperCase() + targetType.slice(1)}`);
        setLoading(false);
        return;
      }
      // From non-tutoring to non-tutoring (e.g. teaching→admin or admin→teaching)
      clockInInFlightRef.current = true;
      await clockOut(activeEntry.id);
      // Clear immediately: if the clockIn below then fails, the UI
      // shouldn't keep showing a session Firestore has already closed.
      setActiveEntry(null);
      await loadMyEntries();
      const entry = await clockIn(user.id, user.name, targetType, null, null, null);
      setActiveEntry(entry);
      await loadMyEntries();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
      clockInInFlightRef.current = false;
    }
  };

  const handleAddStudent = async (e) => {
    e.preventDefault();
    if (!newStudentFirstName.trim() || !newStudentLastName.trim()) {
      setError('First and last name are required');
      return;
    }
    if (addingStudent) return;
    setAddingStudent(true);
    try {
      const student = await addStudent(newStudentFirstName, newStudentLastName, user.id);
      setStudents([...students, student]);
      setNewStudentFirstName('');
      setNewStudentLastName('');
      setShowAddStudentModal(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setAddingStudent(false);
    }
  };

  const handleAdminPinSubmit = async (pin) => {
    setAdminPinChecking(true);
    try {
      const isValid = await verifyAdminPin(pin);
      if (isValid) {
        setAdminPinVerified(true);
        setVerifiedAdminPin(pin);
        setShowAdminPinModal(false);
      } else {
        setError('Invalid admin PIN');
        setTimeout(() => setError(''), 3000);
      }
    } catch (err) {
      setError(err.message || 'Invalid admin PIN');
      setTimeout(() => setError(''), 4000);
    } finally {
      setAdminPinChecking(false);
    }
  };

  // Backdrop click, Escape, the header ×, and the explicit Sign Out button
  // all end up signing the employee out (there's no way to dismiss this
  // modal and stay clocked in unverified) — but a comment already typed
  // toward verifying the entry shouldn't vanish on a stray tap without at
  // least a confirmation.
  const handleCloseVerifyEntryModal = () => {
    if (editComment.trim() && !window.confirm('Discard this comment and sign out?')) {
      return;
    }
    handleLogout();
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!activeEntry) {
      setShowEditModal(false);
      setError('This entry no longer exists');
      setTimeout(() => setError(''), 3000);
      return;
    }
    if (!adminPinVerified) {
      setShowAdminPinModal(true);
      return;
    }
    if (!editComment.trim()) {
      setError('Comment is required');
      return;
    }
    if (editSubmitting) return;
    setEditSubmitting(true);
    try {
      await editTimeEntry(activeEntry.id, { isAutoClockOut: false }, editComment, user.name, user, verifiedAdminPin);
      setShowEditModal(false);
      setEditComment('');
      setAdminPinVerified(false);
      setVerifiedAdminPin(null);
      setError('');
      displayedAutoClockOutEntryIdRef.current = activeEntry.id;
      setActiveEntry(null);
    } catch (err) {
      setError(err.message);
    } finally {
      setEditSubmitting(false);
    }
  };

  const getElapsedTime = () => {
    if (!activeEntry || !activeEntry.clockIn) return '00:00:00';
    const start = new Date(activeEntry.clockIn);
    // Clamp to 0: right after switching activity types, the new entry's
    // server clockIn timestamp can be a moment ahead of the client's local
    // clock, making this briefly negative (rendered as "-1:-1:-1").
    const diffMs = Math.max(0, now - start);
    const hours = Math.floor(diffMs / 3600000);
    const minutes = Math.floor((diffMs % 3600000) / 60000);
    const seconds = Math.floor((diffMs % 60000) / 1000);
    return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
  };

  const hour = now.getHours();
  const minute = now.getMinutes().toString().padStart(2, '0');
  const isPM = hour >= 12;
  const displayHour = hour % 12 || 12;

  // Tablet-optimized button style with large touch targets
  const buttonStyle = {
    width: '100%',
    padding: '28px 24px',
    borderRadius: '16px',
    border: 'none',
    fontSize: '28px',
    fontWeight: 600,
    cursor: 'pointer',
    transition: 'background-color 0.15s',
    WebkitTapHighlightColor: 'transparent'
  };

  // Show rotation prompt on tablet in portrait mode
  if (isTablet && isPortrait) {
    return (
      <div style={{
        height: '100vh',
        backgroundColor: '#4e6b35',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'white',
        padding: '40px',
        textAlign: 'center'
      }}>
        <div style={{
          width: '80px',
          height: '80px',
          marginBottom: '24px',
          animation: 'rotate-phone 2s ease-in-out infinite'
        }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ width: '100%', height: '100%' }}>
            <rect x="5" y="2" width="14" height="20" rx="2" />
            <line x1="12" y1="18" x2="12" y2="18" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </div>
        <h2 style={{ fontSize: '24px', fontWeight: 600, marginBottom: '12px' }}>
          Please Rotate Your Device
        </h2>
        <p style={{ fontSize: '16px', opacity: 0.8 }}>
          This app works best in landscape mode
        </p>
        <style>{`
          @keyframes rotate-phone {
            0%, 100% { transform: rotate(0deg); }
            50% { transform: rotate(90deg); }
          }
        `}</style>
      </div>
    );
  }

  return (
    <div style={{
      display: 'flex',
      flexDirection: isMobile ? 'column' : 'row',
      height: '100vh',
      overflow: 'hidden'
    }}>
      {/* Left Panel - optimized for tablet */}
      <div style={{
        width: isMobile ? '100%' : isDesktop ? '400px' : '300px',
        height: isMobile ? 'auto' : '100vh',
        backgroundColor: '#4e6b35',
        color: 'white',
        padding: isMobile ? '20px' : isDesktop ? '32px' : '24px',
        display: 'flex',
        flexDirection: 'column',
        flexShrink: 0,
        overflow: 'hidden',
        boxSizing: 'border-box'
      }}>
        <div style={{
          display: 'flex',
          flexDirection: isMobile ? 'row' : 'column',
          justifyContent: isMobile ? 'space-between' : 'flex-start',
          alignItems: isMobile ? 'center' : 'flex-start'
        }}>
          <div>
            <div style={{ fontSize: isMobile ? '16px' : isDesktop ? '20px' : '18px', opacity: 0.8 }}>
              {now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
            </div>
            <div style={{ marginTop: '8px', display: 'flex', alignItems: 'baseline' }}>
              <span style={{ fontSize: isMobile ? '56px' : isDesktop ? '96px' : '80px', fontWeight: 300, letterSpacing: '-2px' }}>
                {displayHour}:{minute}
              </span>
              <span style={{ fontSize: isMobile ? '22px' : isDesktop ? '36px' : '28px', marginLeft: '8px', opacity: 0.8 }}>
                {isPM ? 'pm' : 'am'}
              </span>
            </div>
          </div>

          {/* Clock In Status - inline on mobile */}
          {activeEntry && isMobile && (
            <div style={{
              padding: '12px 16px',
              backgroundColor: 'rgba(255,255,255,0.1)',
              borderRadius: '12px',
              textAlign: 'right'
            }}>
              <div style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '1px', color: '#8fbc3f' }}>
                Clocked In
              </div>
              <div style={{ fontSize: '24px', fontWeight: 300, fontFamily: 'monospace', marginTop: '4px' }}>
                {getElapsedTime()}
              </div>
            </div>
          )}
        </div>

        {/* Clock In Status - block on tablet/desktop */}
        {activeEntry && !isMobile && (
          <div style={{
            marginTop: '24px',
            padding: '18px',
            backgroundColor: 'rgba(255,255,255,0.1)',
            borderRadius: '12px'
          }}>
            <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: '#8fbc3f' }}>
              Clocked In
            </div>
            <div style={{ fontSize: isDesktop ? '36px' : '32px', fontWeight: 300, fontFamily: 'monospace', marginTop: '8px' }}>
              {getElapsedTime()}
            </div>
            <div style={{ fontSize: '14px', opacity: 0.8, marginTop: '8px', textTransform: 'capitalize' }}>
              {activeEntry.type}{activeEntry.studentName && ` • ${activeEntry.studentName}`}
            </div>
          </div>
        )}

        {/* Quick Actions */}
        {!isMobile && (
          <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            <button
              onClick={() => setCurrentView('floorplan')}
              style={{
                width: '100%',
                padding: '14px 16px',
                backgroundColor: 'rgba(255,255,255,0.15)',
                color: 'white',
                border: '1px solid rgba(255,255,255,0.3)',
                borderRadius: '12px',
                fontSize: '15px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Room Availability
            </button>
            <button
              onClick={() => setCurrentView('payPeriod')}
              style={{
                width: '100%',
                padding: '14px 16px',
                backgroundColor: currentView === 'payPeriod' ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.1)',
                border: 'none',
                borderRadius: '10px',
                color: 'white',
                textAlign: 'left',
                cursor: 'pointer',
                fontSize: '15px',
                transition: 'background-color 0.15s'
              }}
            >
              View Pay Period
            </button>
            <button
              onClick={() => setCurrentView('calendar')}
              style={{
                width: '100%',
                padding: '14px 16px',
                backgroundColor: currentView === 'calendar' ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.1)',
                border: 'none',
                borderRadius: '10px',
                color: 'white',
                textAlign: 'left',
                cursor: 'pointer',
                fontSize: '15px',
                transition: 'background-color 0.15s'
              }}
            >
              View Calendar
            </button>
            <button
              onClick={onViewSchedule}
              style={{
                width: '100%',
                padding: '14px 16px',
                backgroundColor: 'rgba(255,255,255,0.1)',
                border: 'none',
                borderRadius: '10px',
                color: 'white',
                textAlign: 'left',
                cursor: 'pointer',
                fontSize: '15px',
                transition: 'background-color 0.15s'
              }}
            >
              Company Schedule
            </button>
            {user.isTutor && (
              <button
                onClick={() => setCurrentView('availability')}
                style={{
                  width: '100%',
                  padding: '14px 16px',
                  backgroundColor: currentView === 'availability' ? 'rgba(255,255,255,0.25)' : 'rgba(255,255,255,0.1)',
                  border: 'none',
                  borderRadius: '10px',
                  color: 'white',
                  textAlign: 'left',
                  cursor: 'pointer',
                  fontSize: '15px',
                  transition: 'background-color 0.15s'
                }}
              >
                My Availability
              </button>
            )}
            {isAdmin(user) && (
              <button
                onClick={onViewAdmin}
                style={{
                  width: '100%',
                  padding: '14px 16px',
                  backgroundColor: 'rgba(255,255,255,0.1)',
                  border: 'none',
                  borderRadius: '10px',
                  color: 'white',
                  textAlign: 'left',
                  cursor: 'pointer',
                  fontSize: '15px'
                }}
              >
                Admin Panel
              </button>
            )}
            {isAdmin(user) && (
              <button
                onClick={onViewClientIntake}
                style={{
                  width: '100%',
                  padding: '14px 16px',
                  backgroundColor: 'rgba(255,255,255,0.1)',
                  border: 'none',
                  borderRadius: '10px',
                  color: 'white',
                  textAlign: 'left',
                  cursor: 'pointer',
                  fontSize: '15px'
                }}
              >
                Client Intake
              </button>
            )}
          </div>
        )}

        {!isMobile && (
          <div style={{ marginTop: '24px', paddingTop: '24px', borderTop: '1px solid rgba(255,255,255,0.2)' }}>
            <KairosLogo size="sm" className="brightness-0 invert" />
            <p style={{ fontSize: '12px', marginTop: '8px', opacity: 0.7 }}>Time Tracker Kiosk</p>
          </div>
        )}
      </div>

      {/* Right Panel */}
      <div style={{ flex: 1, backgroundColor: '#f9fafb', display: 'flex', flexDirection: 'column', minHeight: isMobile ? 'calc(100vh - 120px)' : 'auto', position: 'relative', paddingBottom: isMobile ? '70px' : 0 }}>
        {/* Header */}
        <div style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          backgroundColor: 'white',
          borderBottom: '1px solid #e5e7eb',
          padding: isMobile ? '12px 16px' : '16px 32px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          zIndex: 10
        }}>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: '20px', fontWeight: 600, color: '#111827', margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Hi, {user.name.split(' ')[0]}
            </h1>
            <p style={{ fontSize: '14px', color: '#6b7280', margin: '4px 0 0 0' }}>
              {activeEntry ? 'You are currently clocked in' : 'Ready to clock in?'}
            </p>
          </div>
          <button
            onClick={() => handleLogout()}
            style={{
              background: 'none',
              border: 'none',
              color: '#6b7280',
              fontWeight: 500,
              cursor: 'pointer',
              fontSize: '15px',
              padding: '8px 12px'
            }}
          >
            Sign Out
          </button>
        </div>

        {/* Error */}
        {error && (
          <div style={{
            position: 'absolute',
            top: isMobile ? '60px' : '70px',
            left: isMobile ? '16px' : '32px',
            right: isMobile ? '16px' : '32px',
            padding: '12px 16px',
            backgroundColor: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: '8px',
            color: '#dc2626',
            fontSize: '14px',
            zIndex: 10
          }}>
            {error}
          </div>
        )}

        {/* Main Content */}
        <div style={{
          flex: 1,
          display: 'flex',
          flexDirection: 'column',
          overflow: 'auto',
          padding: (currentView === 'clockIn' || currentView === 'studentSelect') ? 0 : (isMobile ? '24px 16px' : '32px')
        }}>
          {/* Clock In View */}
          {(currentView === 'clockIn' || currentView === 'studentSelect') && (
            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: isMobile ? '24px 16px' : '32px' }}>
              <div style={{ width: '100%', maxWidth: isMobile ? '100%' : '420px' }}>
                {!activeEntry ? (
                  <div>
                    {currentView === 'clockIn' ? (
                      <>
                        <h2 style={{
                          textAlign: 'center',
                          fontSize: '32px',
                          fontWeight: 700,
                          color: '#111827',
                          marginBottom: '32px'
                        }}>
                          Clock In
                        </h2>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                          <button
                            onClick={() => handleClockInClick('tutoring')}
                            disabled={loading}
                            style={{
                              ...buttonStyle,
                              backgroundColor: '#4e6b35',
                              color: 'white',
                              opacity: loading ? 0.7 : 1
                            }}
                          >
                            {loading ? 'Clocking In…' : 'Tutoring'}
                          </button>
                          <button
                            onClick={() => handleClockInClick('teaching')}
                            disabled={loading}
                            style={{
                              ...buttonStyle,
                              backgroundColor: '#6b8e23',
                              color: 'white',
                              opacity: loading ? 0.7 : 1
                            }}
                          >
                            {loading ? 'Clocking In…' : 'Teaching'}
                          </button>
                          <button
                            onClick={() => handleClockInClick('admin')}
                            disabled={loading}
                            style={{
                              ...buttonStyle,
                              backgroundColor: '#4b5563',
                              color: 'white',
                              opacity: loading ? 0.7 : 1
                            }}
                          >
                            {loading ? 'Clocking In…' : 'Admin'}
                          </button>
                        </div>
                      </>
                    ) : (
                      <>
                        <button
                          onClick={handleBackToClockIn}
                          style={{
                            background: 'none',
                            border: 'none',
                            color: '#6b7280',
                            fontSize: '14px',
                            cursor: 'pointer',
                            marginBottom: '16px',
                            padding: '4px 0',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px'
                          }}
                        >
                          ← Back
                        </button>
                        <h2 style={{
                          textAlign: 'center',
                          fontSize: '24px',
                          fontWeight: 700,
                          color: '#111827',
                          marginBottom: '24px'
                        }}>
                          Select Student
                        </h2>
                        <div style={{
                          position: 'relative',
                          marginBottom: '16px'
                        }}>
                          <span style={{
                            position: 'absolute',
                            left: '14px',
                            top: '50%',
                            transform: 'translateY(-50%)',
                            color: '#9ca3af',
                            fontSize: '18px',
                            pointerEvents: 'none'
                          }}>&#x1F50D;</span>
                          <input
                            type="text"
                            value={studentSearch}
                            onChange={(e) => setStudentSearch(e.target.value)}
                            placeholder="Search students..."
                            autoFocus
                            style={{
                              width: '100%',
                              padding: '14px 16px 14px 42px',
                              border: '2px solid #4e6b35',
                              borderRadius: '12px',
                              fontSize: '17px',
                              boxSizing: 'border-box',
                              outline: 'none',
                              backgroundColor: '#f9fafb'
                            }}
                          />
                        </div>
                        {(() => {
                          const filtered = students
                            .filter(student => student.name.toLowerCase().includes(studentSearch.toLowerCase()));
                          const recentSet = new Set(recentStudentIds);
                          const recentFiltered = recentStudentIds
                            .map(id => filtered.find(s => s.id === id))
                            .filter(Boolean);
                          const otherFiltered = filtered.filter(s => !recentSet.has(s.id));
                          const showRecentLabel = recentFiltered.length > 0 && !studentSearch;
                          return (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '300px', overflowY: 'auto' }}>
                              {showRecentLabel && (
                                <div style={{ fontSize: '12px', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.5px', padding: '4px 4px 0' }}>
                                  Recent
                                </div>
                              )}
                              {recentFiltered.map((student) => (
                                <button
                                  key={student.id}
                                  onClick={() => handleStudentSelect(student)}
                                  disabled={loading}
                                  style={{
                                    width: '100%',
                                    padding: '16px 20px',
                                    textAlign: 'left',
                                    backgroundColor: showRecentLabel ? '#f0fdf4' : 'white',
                                    border: showRecentLabel ? '1px solid #bbf7d0' : '1px solid #e5e7eb',
                                    borderRadius: '12px',
                                    cursor: 'pointer',
                                    fontSize: '16px',
                                    fontWeight: 500,
                                    transition: 'all 0.15s'
                                  }}
                                >
                                  {student.name}
                                </button>
                              ))}
                              {showRecentLabel && otherFiltered.length > 0 && (
                                <div style={{ fontSize: '12px', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.5px', padding: '8px 4px 0' }}>
                                  All Students
                                </div>
                              )}
                              {otherFiltered.map((student) => (
                                <button
                                  key={student.id}
                                  onClick={() => handleStudentSelect(student)}
                                  disabled={loading}
                                  style={{
                                    width: '100%',
                                    padding: '16px 20px',
                                    textAlign: 'left',
                                    backgroundColor: 'white',
                                    border: '1px solid #e5e7eb',
                                    borderRadius: '12px',
                                    cursor: 'pointer',
                                    fontSize: '16px',
                                    fontWeight: 500,
                                    transition: 'all 0.15s'
                                  }}
                                >
                                  {student.name}
                                </button>
                              ))}
                              {filtered.length === 0 && (
                                <div style={{ textAlign: 'center', color: '#6b7280', padding: '16px', fontSize: '14px' }}>
                                  No students match "{studentSearch}"
                                </div>
                              )}
                            </div>
                          );
                        })()}
                        <div style={{ marginTop: '16px', paddingTop: '16px', borderTop: '1px solid #e5e7eb' }}>
                          <button
                            // This only renders while currentView is already
                            // 'studentSelect' — resetting it to 'clockIn'
                            // here (as this used to) meant closing the Add
                            // Student modal dropped staff all the way back
                            // to the main dashboard mid-flow instead of the
                            // student picker they were just on, forcing an
                            // extra "Tutoring" click and re-search to find
                            // the student they just added.
                            onClick={() => setShowAddStudentModal(true)}
                            style={{ width: '100%', padding: '12px', background: 'none', border: 'none', color: '#4e6b35', fontWeight: 500, cursor: 'pointer', fontSize: '15px' }}
                          >
                            + Add New Student
                          </button>
                        </div>
                      </>
                    )}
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
                      onClick={() => setShowClockOutConfirm(true)}
                      disabled={loading}
                      style={{
                        ...buttonStyle,
                        backgroundColor: '#dc2626',
                        color: 'white',
                        opacity: loading ? 0.7 : 1
                      }}
                    >
                      {loading ? 'Please Wait…' : 'Clock Out'}
                    </button>

                    <div style={{ marginTop: '24px', paddingTop: '24px', borderTop: '1px solid #e5e7eb' }}>
                      <p style={{ color: '#9ca3af', fontSize: '14px', marginBottom: '12px' }}>
                        or switch to
                      </p>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        {[
                          { type: 'tutoring', color: '#4e6b35' },
                          { type: 'teaching', color: '#6b8e23' },
                          { type: 'admin', color: '#4b5563' }
                        ].filter(t => t.type !== activeEntry.type).map(t => (
                          <button
                            key={t.type}
                            onClick={() => handleSwitchType(t.type)}
                            disabled={loading}
                            style={{
                              ...buttonStyle,
                              backgroundColor: t.color,
                              color: 'white',
                              opacity: loading ? 0.7 : 1
                            }}
                          >
                            {loading ? 'Please Wait…' : t.type.charAt(0).toUpperCase() + t.type.slice(1)}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Pay Period View */}
          {currentView === 'payPeriod' && (
            <div style={{ flex: 1, marginTop: isMobile ? '52px' : '40px' }}>
              <button
                onClick={() => setCurrentView('clockIn')}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#6b7280',
                  fontSize: '14px',
                  cursor: 'pointer',
                  marginBottom: '20px',
                  padding: '4px 0',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                ← Back to Clock In
              </button>
              <h2 style={{ fontSize: '24px', fontWeight: 700, color: '#111827', marginBottom: '24px' }}>
                Pay Period Overview
              </h2>
              <PayPeriodOverview employeeId={user.id} settings={settings} />
            </div>
          )}

          {/* Calendar View */}
          {currentView === 'calendar' && (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
              <div style={{ width: '100%', maxWidth: '500px' }}>
                <button
                  onClick={() => setCurrentView('clockIn')}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#6b7280',
                    fontSize: '14px',
                    cursor: 'pointer',
                    marginBottom: '16px',
                    padding: '4px 0',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px'
                  }}
                >
                  ← Back to Clock In
                </button>
                <Suspense fallback={null}>
                  <CalendarView entries={myEntries} timezone={timezone} />
                </Suspense>
              </div>
            </div>
          )}

          {/* Tutor Availability View */}
          {currentView === 'availability' && user.isTutor && (
            <div style={{ flex: 1, marginTop: isMobile ? '52px' : '40px' }}>
              <button
                onClick={() => setCurrentView('clockIn')}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#6b7280',
                  fontSize: '14px',
                  cursor: 'pointer',
                  marginBottom: '20px',
                  padding: '4px 0',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                ← Back to Clock In
              </button>
              <h2 style={{ fontSize: '24px', fontWeight: 700, color: '#111827', marginBottom: '24px' }}>
                My Availability
              </h2>
              <Suspense fallback={null}>
                <TutorAvailabilityEditor employeeId={user.id} currentUser={user} />
              </Suspense>
            </div>
          )}

          {currentView === 'floorplan' && (
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column' }}>
              {roomDataStale && (
                <div style={{
                  backgroundColor: '#fef3c7',
                  color: '#92400e',
                  padding: '10px 16px',
                  borderRadius: '10px',
                  marginBottom: '12px',
                  fontSize: '14px',
                  fontWeight: 600,
                  textAlign: 'center'
                }}>
                  Connection issue — room availability may be out of date.
                </div>
              )}
              <FloorPlan
                bookings={roomBookings}
                blocks={roomBlocks}
                todayDate={getTodayInTimezone(roomTimezone)}
                timezone={roomTimezone}
                onBack={() => setCurrentView('clockIn')}
                backLabel="Back to Clock In"
              />
            </div>
          )}
        </div>
      </div>

      {/* Modals */}
      <Modal isOpen={showAddStudentModal} onClose={handleCloseAddStudentModal} title="Add New Student" size="sm">
        <form onSubmit={handleAddStudent}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '24px' }}>
            <div>
              <label htmlFor="new-student-first-name" style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '4px' }}>First Name *</label>
              <input
                id="new-student-first-name"
                type="text"
                value={newStudentFirstName}
                onChange={(e) => setNewStudentFirstName(e.target.value)}
                placeholder="First name"
                autoFocus
                style={{ width: '100%', padding: '12px 16px', border: '1px solid #d1d5db', borderRadius: '12px', fontSize: '16px', boxSizing: 'border-box' }}
              />
            </div>
            <div>
              <label htmlFor="new-student-last-name" style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: '#374151', marginBottom: '4px' }}>Last Name *</label>
              <input
                id="new-student-last-name"
                type="text"
                value={newStudentLastName}
                onChange={(e) => setNewStudentLastName(e.target.value)}
                placeholder="Last name"
                style={{ width: '100%', padding: '12px 16px', border: '1px solid #d1d5db', borderRadius: '12px', fontSize: '16px', boxSizing: 'border-box' }}
              />
            </div>
          </div>
          <div style={{ display: 'flex', gap: '12px' }}>
            <button type="button" disabled={addingStudent} onClick={handleCloseAddStudentModal} style={{ flex: 1, padding: '12px', border: '1px solid #d1d5db', borderRadius: '12px', background: 'white', cursor: addingStudent ? 'default' : 'pointer', opacity: addingStudent ? 0.6 : 1 }}>Cancel</button>
            <button type="submit" disabled={addingStudent || !newStudentFirstName.trim() || !newStudentLastName.trim()} style={{ flex: 1, padding: '12px', border: 'none', borderRadius: '12px', backgroundColor: '#4e6b35', color: 'white', cursor: addingStudent ? 'default' : 'pointer', opacity: (addingStudent || !newStudentFirstName.trim() || !newStudentLastName.trim()) ? 0.5 : 1 }}>{addingStudent ? 'Adding…' : 'Add'}</button>
          </div>
        </form>
      </Modal>

      <Modal
        isOpen={showNotesModal}
        onClose={handleCloseNotesModal}
        title="Session Notes"
        size="md"
      >
        {activeEntry && (
          <p style={{ fontSize: '14px', color: '#6b7280', marginBottom: '16px' }}>
            {activeEntry.type === 'tutoring'
              ? `Add notes about your tutoring session with ${activeEntry.studentName}`
              : `Add notes about your ${activeEntry.type} session`}
          </p>
        )}
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder="What did you work on today? (optional)"
          rows="4"
          style={{ width: '100%', padding: '12px 16px', border: '1px solid #d1d5db', borderRadius: '12px', fontSize: '16px', marginBottom: '24px', resize: 'none', boxSizing: 'border-box' }}
        />
        <div style={{ display: 'flex', gap: '12px' }}>
          <button
            disabled={loading}
            onClick={async () => {
              setShowNotesModal(false);
              setNotes('');
              if (activeEntry) {
                const switchMatch = clockInType?.match(/^switchTo(\w+)$/);
                if (switchMatch) {
                  if (clockInInFlightRef.current) return;
                  clockInInFlightRef.current = true;
                  const targetType = switchMatch[1].toLowerCase();
                  setLoading(true);
                  try {
                    if (targetType === 'tutoring') {
                      await clockOut(activeEntry.id, null);
                      setActiveEntry(null);
                      setClockInType('tutoring');
                      setCurrentView('studentSelect');
                    } else {
                      await clockOut(activeEntry.id, null);
                      // Clear immediately: if clockIn below fails, the UI
                      // shouldn't keep showing a session Firestore already closed.
                      setActiveEntry(null);
                      await loadMyEntries();
                      const entry = await clockIn(user.id, user.name, targetType, null, null, null);
                      setActiveEntry(entry);
                      await loadMyEntries();
                      setClockInType(null);
                    }
                  } catch (err) {
                    setError(err.message);
                  } finally {
                    setLoading(false);
                    clockInInFlightRef.current = false;
                  }
                } else {
                  // Skip notes but still clock out
                  handleClockOutWithNotes(null);
                }
              }
            }}
            style={{ flex: 1, padding: '12px', border: '1px solid #d1d5db', borderRadius: '12px', background: 'white', cursor: 'pointer' }}
          >
            Skip
          </button>
          <button
            disabled={loading}
            onClick={handleNotesSubmit}
            style={{
              flex: 1,
              padding: '12px',
              border: 'none',
              borderRadius: '12px',
              backgroundColor: clockInType?.startsWith('switchTo') ? (
                clockInType === 'switchToTutoring' ? '#4e6b35' : clockInType === 'switchToAdmin' ? '#4b5563' : '#6b8e23'
              ) : '#dc2626',
              color: 'white',
              cursor: 'pointer'
            }}
          >
            {clockInType?.startsWith('switchTo')
              ? `Switch to ${clockInType.replace('switchTo', '').replace(/^./, c => c.toUpperCase()).replace(/([a-z])([A-Z])/g, '$1 $2')}`
              : 'Clock Out'}
          </button>
        </div>
      </Modal>

      <Modal isOpen={showEditModal} onClose={handleCloseVerifyEntryModal} title="Verify Time Entry" size="md">
        <div style={{ marginBottom: '24px', padding: '16px', backgroundColor: '#fefce8', border: '1px solid #fde68a', borderRadius: '12px' }}>
          <p style={{ color: '#92400e', fontWeight: 500 }}>
            {activeEntry ? getAutoClockOutMessage(activeEntry) : 'You were automatically clocked out.'}
          </p>
        </div>
        <p style={{ marginBottom: '16px', fontSize: '13px', color: '#6b7280' }}>
          No admin available right now? You can sign out and verify this the next time you log in.
        </p>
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
          <button type="submit" disabled={editSubmitting} style={{ width: '100%', padding: '12px', border: 'none', borderRadius: '12px', backgroundColor: '#4e6b35', color: 'white', cursor: editSubmitting ? 'default' : 'pointer', fontWeight: 500, opacity: editSubmitting ? 0.6 : 1 }}>{editSubmitting ? 'Saving…' : 'Confirm Time Entry'}</button>
        </form>
        <button
          type="button"
          onClick={handleCloseVerifyEntryModal}
          style={{ width: '100%', marginTop: '12px', padding: '12px', border: 'none', background: 'none', color: '#6b7280', cursor: 'pointer', fontWeight: 500 }}
        >
          Sign Out
        </button>
      </Modal>

      <Modal isOpen={showAdminPinModal} onClose={() => setShowAdminPinModal(false)} title="Admin PIN Required" size="sm">
        <PINPad onComplete={handleAdminPinSubmit} variant="kiosk" disabled={adminPinChecking} />
      </Modal>

      {/* Clock Out Confirmation Modal */}
      <Modal isOpen={showClockOutConfirm} onClose={() => setShowClockOutConfirm(false)} title="Clock Out" size="sm">
        <p style={{ color: '#6b7280', marginBottom: '24px', textAlign: 'center' }}>
          Are you sure you want to clock out?
        </p>
        {activeEntry && (
          <div style={{
            marginBottom: '24px',
            padding: '16px',
            backgroundColor: '#f9fafb',
            borderRadius: '12px',
            textAlign: 'center'
          }}>
            <div style={{ fontSize: '24px', fontWeight: 600, fontFamily: 'monospace', color: '#111827' }}>
              {getElapsedTime()}
            </div>
            <div style={{ fontSize: '14px', color: '#6b7280', marginTop: '4px', textTransform: 'capitalize' }}>
              {activeEntry.type}{activeEntry.studentName && ` with ${activeEntry.studentName}`}
            </div>
          </div>
        )}
        <div style={{ display: 'flex', gap: '12px' }}>
          <button
            onClick={() => setShowClockOutConfirm(false)}
            style={{
              flex: 1,
              padding: '14px',
              border: '1px solid #d1d5db',
              borderRadius: '12px',
              background: 'white',
              cursor: 'pointer',
              fontSize: '16px',
              fontWeight: 500
            }}
          >
            Cancel
          </button>
          <button
            onClick={handleClockOut}
            style={{
              flex: 1,
              padding: '14px',
              border: 'none',
              borderRadius: '12px',
              backgroundColor: '#dc2626',
              color: 'white',
              cursor: 'pointer',
              fontSize: '16px',
              fontWeight: 600
            }}
          >
            Clock Out
          </button>
        </div>
      </Modal>

      {/* Logout Warning Modal */}
      {showLogoutWarning && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.5)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 1000
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '20px',
            padding: '32px',
            textAlign: 'center',
            maxWidth: '320px',
            width: '90%',
            boxShadow: '0 20px 40px rgba(0,0,0,0.2)'
          }}>
            <div style={{
              width: '80px',
              height: '80px',
              margin: '0 auto 20px',
              borderRadius: '50%',
              backgroundColor: '#fef3c7',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}>
              <span style={{ fontSize: '36px', fontWeight: 700, color: '#d97706' }}>
                {logoutCountdown}
              </span>
            </div>
            <h3 style={{
              fontSize: '20px',
              fontWeight: 600,
              color: '#111827',
              marginBottom: '8px'
            }}>
              Returning To Login Soon
            </h3>
            <p style={{
              fontSize: '14px',
              color: '#6b7280',
              marginBottom: '24px'
            }}>
              This screen will return to the PIN page in {logoutCountdown} second{logoutCountdown !== 1 ? 's' : ' '}. Your time entry will stay active until you clock out.
            </p>
            <button
              onClick={handleStaySignedIn}
              style={{
                width: '100%',
                padding: '14px 24px',
                backgroundColor: '#4e6b35',
                color: 'white',
                border: 'none',
                borderRadius: '12px',
                fontSize: '16px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Stay Signed In
            </button>
          </div>
        </div>
      )}

      {/* Mobile Bottom Nav */}
      {isMobile && (
        <div style={{
          position: 'fixed',
          bottom: 0,
          left: 0,
          right: 0,
          backgroundColor: 'white',
          borderTop: '1px solid #e5e7eb',
          display: 'flex',
          justifyContent: 'space-around',
          padding: '8px 0',
          paddingBottom: 'max(8px, env(safe-area-inset-bottom))',
          zIndex: 50
        }}>
          <button
            onClick={() => setCurrentView('clockIn')}
            style={{
              flex: 1,
              background: 'none',
              border: 'none',
              padding: '8px 4px',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '2px',
              color: currentView === 'clockIn' || currentView === 'studentSelect' ? '#4e6b35' : '#6b7280'
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <polyline points="12 6 12 12 16 14" />
            </svg>
            <span style={{ fontSize: '11px', fontWeight: 500 }}>Clock</span>
          </button>
          <button
            onClick={() => setCurrentView('payPeriod')}
            style={{
              flex: 1,
              background: 'none',
              border: 'none',
              padding: '8px 4px',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '2px',
              color: currentView === 'payPeriod' ? '#4e6b35' : '#6b7280'
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="16" y1="2" x2="16" y2="6" />
              <line x1="8" y1="2" x2="8" y2="6" />
              <line x1="3" y1="10" x2="21" y2="10" />
            </svg>
            <span style={{ fontSize: '11px', fontWeight: 500 }}>Pay Period</span>
          </button>
          <button
            onClick={() => setCurrentView('calendar')}
            style={{
              flex: 1,
              background: 'none',
              border: 'none',
              padding: '8px 4px',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '2px',
              color: currentView === 'calendar' ? '#4e6b35' : '#6b7280'
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="3" y1="10" x2="21" y2="10" />
              <line x1="10" y1="4" x2="10" y2="22" />
            </svg>
            <span style={{ fontSize: '11px', fontWeight: 500 }}>Calendar</span>
          </button>
          <button
            onClick={() => setCurrentView('floorplan')}
            style={{
              flex: 1,
              background: 'none',
              border: 'none',
              padding: '8px 4px',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '2px',
              color: currentView === 'floorplan' ? '#4e6b35' : '#6b7280'
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M3 7h18" />
              <path d="M6 3h12" />
              <path d="M6 11h12" />
              <path d="M10 15h8" />
              <path d="M10 19h8" />
              <path d="M6 15v4" />
            </svg>
            <span style={{ fontSize: '11px', fontWeight: 500 }}>Rooms</span>
          </button>
          <button
            onClick={onViewSchedule}
            style={{
              flex: 1,
              background: 'none',
              border: 'none',
              padding: '8px 4px',
              cursor: 'pointer',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '2px',
              color: '#6b7280'
            }}
          >
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
              <line x1="3" y1="10" x2="21" y2="10" />
              <circle cx="8" cy="15" r="1.5" />
              <circle cx="16" cy="15" r="1.5" />
            </svg>
            <span style={{ fontSize: '11px', fontWeight: 500 }}>Schedule</span>
          </button>
          {user.isTutor && (
            <button
              onClick={() => setCurrentView('availability')}
              style={{
                flex: 1,
                background: 'none',
                border: 'none',
                padding: '8px 4px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '2px',
                color: currentView === 'availability' ? '#4e6b35' : '#6b7280'
              }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
                <line x1="3" y1="10" x2="21" y2="10" />
                <line x1="8" y1="14" x2="8" y2="14" strokeLinecap="round" />
                <line x1="12" y1="14" x2="12" y2="14" strokeLinecap="round" />
                <line x1="16" y1="14" x2="16" y2="14" strokeLinecap="round" />
              </svg>
              <span style={{ fontSize: '11px', fontWeight: 500 }}>Availability</span>
            </button>
          )}
          {isAdmin(user) && (
            <button
              onClick={onViewAdmin}
              style={{
                flex: 1,
                background: 'none',
                border: 'none',
                padding: '8px 4px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '2px',
                color: '#6b7280'
              }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="3" />
                <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
              </svg>
              <span style={{ fontSize: '11px', fontWeight: 500 }}>Admin</span>
            </button>
          )}
          {isAdmin(user) && (
            <button
              onClick={onViewClientIntake}
              style={{
                flex: 1,
                background: 'none',
                border: 'none',
                padding: '8px 4px',
                cursor: 'pointer',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                gap: '2px',
                color: '#6b7280'
              }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
              </svg>
              <span style={{ fontSize: '11px', fontWeight: 500 }}>Intake</span>
            </button>
          )}
        </div>
      )}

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
