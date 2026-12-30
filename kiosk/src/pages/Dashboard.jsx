import { useState, useEffect, useRef, useCallback, lazy, Suspense } from 'react';
import Modal from '../components/Modal';
import PINPad from '../components/PINPad';
import PayPeriodOverview from '../components/PayPeriodOverview';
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
import { getTodayInTimezone, subscribeToRoomData } from '../services/roomsService';
import { DEFAULT_TIME_ZONE, businessZone } from '@shared/time-zone.mjs';
import useConfirm from '../hooks/useConfirm';
import Sidebar from '../components/dashboard/Sidebar';
import MobileBottomNav from '../components/dashboard/MobileBottomNav';
import ClockInMenu from '../components/dashboard/ClockInMenu';
import StudentSelect from '../components/dashboard/StudentSelect';
import SessionView from '../components/dashboard/SessionView';
import AddStudentModal from '../components/dashboard/AddStudentModal';
import SessionNotesModal from '../components/dashboard/SessionNotesModal';
import VerifyEntryModal from '../components/dashboard/VerifyEntryModal';
import ClockOutConfirmModal from '../components/dashboard/ClockOutConfirmModal';
import LogoutWarning from '../components/dashboard/LogoutWarning';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import { colors } from '@shared/colors.mjs';

// Only shown after their tab/button is opened, so they stay out of the main
// bundle that has to download before the PIN screen is usable.
const CalendarView = lazy(() => import('../components/CalendarView'));
const TutorAvailabilityEditor = lazy(() => import('../components/tutors/TutorAvailabilityEditor'));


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
  const confirm = useConfirm();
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
  // Shown inside the Add Student modal — the page-level error Notice
  // renders underneath the modal overlay, so a failure there is invisible.
  const [addStudentError, setAddStudentError] = useState('');
  // Same for the Admin PIN and Verify Entry modals.
  const [adminPinError, setAdminPinError] = useState('');
  const [verifyError, setVerifyError] = useState('');
  const [now, setNow] = useState(new Date());
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [entriesLoadFailed, setEntriesLoadFailed] = useState(false);
  const [recentLoadFailed, setRecentLoadFailed] = useState(false);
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
  const [roomTimezone, setRoomTimezone] = useState(DEFAULT_TIME_ZONE);
  const activeEntryRef = useRef(null);
  const displayedAutoClockOutEntryIdRef = useRef(null);
  // Synchronous (not state-based) re-entry guard: a rapid double-tap on a
  // clock-in button fires two event handlers before React re-renders with
  // loading=true, so a state check alone can't prevent two active entries.
  const clockInInFlightRef = useRef(false);
  const timezone = businessZone(settings);

  const showAutoClockOutNotice = useCallback((entry) => {
    displayedAutoClockOutEntryIdRef.current = entry.id;
    setActiveEntry(entry);
    setShowEditModal(true);
    setShowNotesModal(false);
    setVerifyError('');
    setError(getAutoClockOutMessage(entry, timezone));
  }, [timezone]);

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
      setEntriesLoadFailed(false);
      setRecentStudentIds(getRecentTutoringStudentIds(entries));
      setRecentLoadFailed(false);
    } catch (err) {
      console.error('Error loading entries:', err);
      setEntriesLoadFailed(true);
      setRecentLoadFailed(true);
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
    const unsubscribe = subscribeToActiveStudents(user, (list) => setStudents(list));
    return unsubscribe;
  }, [user]);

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

    const unsubscribe = subscribeToActiveEntry(user.id, async (result) => {
      if (unmounted) return;
      const previousEntry = activeEntryRef.current;

      if (result.type === 'active') {
        activeEntryRef.current = result.entry;
        setActiveEntry(result.entry);
      } else if (result.type === 'autoClockOut') {
        activeEntryRef.current = null;
        showAutoClockOutNotice(result.entry);
        loadMyEntries();
      } else if (result.type === 'empty') {
        // Entry disappeared — check if it was auto-clocked-out on another device.
        // Don't clear activeEntry until that check actually confirms it's gone:
        // a network blip here must never make a still-clocked-in employee look
        // clocked out (that risks a duplicate entry if they clock in again).
        if (previousEntry && previousEntry.id) {
          try {
            const closedEntry = await getEntryById(previousEntry.id);
            // A newer snapshot or a local clock action (e.g. a type switch's
            // clockIn) may have moved on while this lookup was in flight —
            // a stale result must never overwrite that newer state.
            if (unmounted || activeEntryRef.current?.id !== previousEntry.id) return;
            activeEntryRef.current = null;
            if (closedEntry && closedEntry.isAutoClockOut) {
              showAutoClockOutNotice(closedEntry);
            } else {
              // Normal clock-out (another device or admin) or entry was deleted
              setActiveEntry(null);
            }
            loadMyEntries();
          } catch {
            if (unmounted || activeEntryRef.current?.id !== previousEntry.id) return;
            setError('Connection issue — unable to confirm your clock-in status. Your session should still be active; please check your connection.');
          }
        } else {
          activeEntryRef.current = null;
          // Nothing was active from this listener's view. If an auto
          // clock-out notice is showing (activeEntry is the closed entry,
          // set by a Dashboard timer or the 'autoClockOut' result), this is
          // just that write's follow-up snapshot — keep the notice so the
          // verify flow still has its entry.
          setActiveEntry((current) => (current?.clockOut ? current : null));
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
  }, [user.id, timezone, loadMyEntries, showAutoClockOutNotice]);

  useEffect(() => {
    if (activeEntry && !activeEntry.clockOut) return;

    const latestAutoClockOut = myEntries.find((entry) => entry.isAutoClockOut);
    if (!latestAutoClockOut) return;
    if (displayedAutoClockOutEntryIdRef.current === latestAutoClockOut.id) return;

    showAutoClockOutNotice(latestAutoClockOut);
  }, [myEntries, activeEntry, showAutoClockOutNotice]);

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

        const resolvedTimezone = businessZone(appSettings);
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

    // A call already awaiting the callable can't be stopped by clearTimeout,
    // so guard its result: once activeEntry has changed (clocked out/in
    // again, auto-clocked-out elsewhere, or unmounted) it must not reopen
    // the verify modal or clear the ref for a newer entry.
    let cancelled = false;
    const runAutoClockOut = async () => {
      const result = await checkAndAutoClockOut(activeEntry.id);
      if (cancelled || !result) return;
      activeEntryRef.current = null;
      showAutoClockOutNotice(result);
      loadMyEntries();
    };

    if (msUntilAutoClockOut <= 0) {
      // Already past deadline — trigger immediately
      runAutoClockOut();
      return () => { cancelled = true; };
    }

    const timeout = setTimeout(runAutoClockOut, msUntilAutoClockOut + 1000); // +1s buffer

    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [activeEntry, timezone, loadMyEntries, showAutoClockOutNotice]);

  // Safety net: periodic auto clock-out checks (handles sleep/background throttling)
  useEffect(() => {
    if (!activeEntry || activeEntry.clockOut) return;

    let cancelled = false;
    const runCheck = async () => {
      const result = await checkAndAutoClockOut(activeEntry.id);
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
  }, [activeEntry, timezone, loadMyEntries, showAutoClockOutNotice]);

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
  const handleCloseAddStudentModal = async () => {
    if ((newStudentFirstName.trim() || newStudentLastName.trim()) && !(await confirm({
      title: 'Discard new student?',
      message: 'Discard this new student?',
      tone: 'discard'
    }))) {
      return;
    }
    setShowAddStudentModal(false);
    setNewStudentFirstName('');
    setNewStudentLastName('');
    setAddStudentError('');
  };

  // Backdrop click, Escape, and the header × all route through Modal's
  // onClose — none of them are a deliberate "Skip" choice, so silently
  // wiping typed notes there (as opposed to the explicit Skip button) would
  // lose real session notes to a stray tap on a touchscreen kiosk.
  const handleCloseNotesModal = async () => {
    if (notes.trim() && !(await confirm({
      title: 'Discard session notes?',
      message: 'Discard these session notes?',
      tone: 'discard'
    }))) {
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
      setTimeout(() => setError(''), 8000);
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
            // The notes are persisted on the closed entry now — clear them
            // so a later failure can't carry them onto an unrelated entry.
            setNotes('');
            activeEntryRef.current = null;
            setActiveEntry(null);
            setClockInType('tutoring');
            setCurrentView('studentSelect');
          } else {
            // Switching to teaching/admin - clock out with notes then clock in.
            // Clear activeEntry as soon as the clock-out lands: if the
            // following clockIn then fails (network drop), the UI shouldn't
            // keep showing a session that Firestore has already closed.
            await clockOut(activeEntry.id, notes);
            // Only clear the typed notes once the clock-out that used them
            // has actually landed (so a failed clockOut keeps them for a
            // retry), but before clockIn — if that then fails, the notes are
            // already saved and must not be re-submitted onto a later entry.
            setNotes('');
            activeEntryRef.current = null;
            setActiveEntry(null);
            await loadMyEntries();
            const entry = await clockIn(user.id, user.name, targetType, null, null, null);
            activeEntryRef.current = entry;
            setActiveEntry(entry);
            await loadMyEntries();
            setClockActionCompleted(true);
            setClockInType(null);
          }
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
      activeEntryRef.current = null;
      setActiveEntry(null);
      await loadMyEntries();
      const entry = await clockIn(user.id, user.name, targetType, null, null, null);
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

  const handleAddStudent = async (e) => {
    e.preventDefault();
    if (!newStudentFirstName.trim() || !newStudentLastName.trim()) {
      setAddStudentError('First and last name are required');
      return;
    }
    if (addingStudent) return;
    setAddingStudent(true);
    setAddStudentError('');
    try {
      const student = await addStudent(newStudentFirstName, newStudentLastName, user);
      setStudents([...students, student]);
      setNewStudentFirstName('');
      setNewStudentLastName('');
      setShowAddStudentModal(false);
    } catch (err) {
      setAddStudentError(err.message);
    } finally {
      setAddingStudent(false);
    }
  };

  const handleAdminPinSubmit = async (pin) => {
    setAdminPinChecking(true);
    setAdminPinError('');
    try {
      const isValid = await verifyAdminPin(pin);
      if (isValid) {
        setAdminPinVerified(true);
        setVerifiedAdminPin(pin);
        setShowAdminPinModal(false);
      } else {
        setAdminPinError('Invalid admin PIN');
      }
    } catch (err) {
      setAdminPinError(err.message || 'Invalid admin PIN');
    } finally {
      setAdminPinChecking(false);
    }
  };

  // Backdrop click, Escape, the header ×, and the explicit Sign Out button
  // all end up signing the employee out (there's no way to dismiss this
  // modal and stay clocked in unverified) — but a comment already typed
  // toward verifying the entry shouldn't vanish on a stray tap without at
  // least a confirmation.
  const handleCloseVerifyEntryModal = async () => {
    if (editComment.trim() && !(await confirm({
      title: 'Discard comment?',
      message: 'Discard this comment and sign out?',
      confirmLabel: 'Discard and sign out',
      tone: 'discard'
    }))) {
      return;
    }
    handleLogout();
  };

  const handleEditSubmit = async (e) => {
    e.preventDefault();
    if (!activeEntry) {
      setShowEditModal(false);
      setError('This entry no longer exists');
      setTimeout(() => setError(''), 8000);
      return;
    }
    if (!adminPinVerified) {
      setAdminPinError('');
      setShowAdminPinModal(true);
      return;
    }
    if (!editComment.trim()) {
      setVerifyError('Comment is required');
      return;
    }
    if (editSubmitting) return;
    setEditSubmitting(true);
    setVerifyError('');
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
      setVerifyError(err.message);
    } finally {
      setEditSubmitting(false);
    }
  };
  const handleSkipNotes = async () => {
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
            activeEntryRef.current = null;
            setActiveEntry(null);
            setClockInType('tutoring');
            setCurrentView('studentSelect');
          } else {
            await clockOut(activeEntry.id, null);
            // Clear immediately: if clockIn below fails, the UI
            // shouldn't keep showing a session Firestore already closed.
            activeEntryRef.current = null;
            setActiveEntry(null);
            await loadMyEntries();
            const entry = await clockIn(user.id, user.name, targetType, null, null, null);
            activeEntryRef.current = entry;
            setActiveEntry(entry);
            await loadMyEntries();
            setClockActionCompleted(true);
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


  // Show rotation prompt on tablet in portrait mode
  if (isTablet && isPortrait) {
    return (
      <div style={{
        height: '100vh',
        backgroundColor: colors.brand,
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
      <Sidebar
        user={user}
        now={now}
        timezone={timezone}
        activeEntry={activeEntry}
        elapsed={getElapsedTime()}
        isMobile={isMobile}
        isDesktop={isDesktop}
        currentView={currentView}
        setCurrentView={setCurrentView}
        onViewSchedule={onViewSchedule}
        onViewAdmin={onViewAdmin}
        onViewClientIntake={onViewClientIntake}
      />

      {/* Right Panel */}
      <div style={{ flex: 1, backgroundColor: colors.panel, display: 'flex', flexDirection: 'column', minHeight: isMobile ? 'calc(100vh - 120px)' : 'auto', position: 'relative', paddingBottom: isMobile ? '70px' : 0 }}>
        {/* Header */}
        <div style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          backgroundColor: 'white',
          borderBottom: `1px solid ${colors.line}`,
          padding: isMobile ? '12px 16px' : '16px 32px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          zIndex: 10
        }}>
          <div style={{ minWidth: 0 }}>
            <h1 style={{ fontSize: '20px', fontWeight: 600, color: colors.text, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              Hi, {user.name.split(' ')[0]}
            </h1>
            <p style={{ fontSize: '14px', color: colors.textSoft, margin: '4px 0 0 0' }}>
              {activeEntry ? 'You are currently clocked in' : 'Ready to clock in?'}
            </p>
          </div>
          <Button variant="secondary" onClick={() => handleLogout()} style={{ flexShrink: 0 }}>
            Sign Out
          </Button>
        </div>

        {/* Errors (in-flow, below the absolutely-positioned header) */}
        {(error || (entriesLoadFailed && currentView === 'calendar') || (recentLoadFailed && currentView === 'studentSelect')) && (
          <div style={{
            display: 'flex',
            flexDirection: 'column',
            gap: '8px',
            marginTop: isMobile ? '76px' : '88px',
            padding: isMobile ? '0 16px' : '0 32px',
            position: 'relative',
            zIndex: 5
          }}>
            {error && (
              <Notice tone="error" onDismiss={() => setError('')}>{error}</Notice>
            )}
            {entriesLoadFailed && currentView === 'calendar' && (
              <Notice tone="error" onRetry={loadMyEntries}>
                Couldn't load your time entries. The calendar may be out of date.
              </Notice>
            )}
            {recentLoadFailed && currentView === 'studentSelect' && (
              <Notice tone="error" onRetry={loadMyEntries}>
                Couldn't load your recent students. You can still search below.
              </Notice>
            )}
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
                      <ClockInMenu loading={loading} onClockIn={handleClockInClick} />
                    ) : (
                      <StudentSelect
                      students={students}
                      recentStudentIds={recentStudentIds}
                      studentSearch={studentSearch}
                      setStudentSearch={setStudentSearch}
                      loading={loading}
                      onBack={handleBackToClockIn}
                      onSelect={handleStudentSelect}
                      // This only renders while currentView is already
                      // 'studentSelect' — resetting it to 'clockIn' here
                      // would drop staff back to the main dashboard mid-flow.
                      onAddStudent={() => {
                        setAddStudentError('');
                        setShowAddStudentModal(true);
                      }}
                      />
                    )}
                  </div>
                ) : (
                  <SessionView
                    activeEntry={activeEntry}
                    timezone={timezone}
                    loading={loading}
                    onClockOut={() => setShowClockOutConfirm(true)}
                    onSwitch={handleSwitchType}
                  />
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
                  color: colors.textMuted,
                  fontSize: '14px',
                  cursor: 'pointer',
                  marginBottom: '20px',
                  padding: '0 12px 0 0', minHeight: '44px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                ← Back to Clock In
              </button>
              <h2 style={{ fontSize: '24px', fontWeight: 700, color: colors.text, marginBottom: '24px' }}>
                Pay Period Overview
              </h2>
              <PayPeriodOverview employeeId={user.id} settings={settings} />
            </div>
          )}

          {/* Calendar View */}
          {currentView === 'calendar' && (
            <div style={{ flex: 1, marginTop: isMobile ? '64px' : '56px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
              <div style={{ width: '100%', maxWidth: '500px' }}>
                <button
                  onClick={() => setCurrentView('clockIn')}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: colors.textMuted,
                    fontSize: '14px',
                    cursor: 'pointer',
                    marginBottom: '16px',
                    padding: '0 12px 0 0', minHeight: '44px',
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
                  color: colors.textMuted,
                  fontSize: '14px',
                  cursor: 'pointer',
                  marginBottom: '20px',
                  padding: '0 12px 0 0', minHeight: '44px',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                ← Back to Clock In
              </button>
              <h2 style={{ fontSize: '24px', fontWeight: 700, color: colors.text, marginBottom: '24px' }}>
                My Availability
              </h2>
              <Suspense fallback={null}>
                <TutorAvailabilityEditor employeeId={user.id} currentUser={user} />
              </Suspense>
            </div>
          )}

          {currentView === 'floorplan' && (
            // Room for the header bar, which floats over this area. Without
            // it Sign Out sits on top of Back to Clock In.
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', marginTop: isMobile ? '64px' : '56px' }}>
              {roomDataStale && (
                <div style={{
                  backgroundColor: colors.warningTint,
                  color: colors.warning,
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
      <AddStudentModal
        isOpen={showAddStudentModal}
        onClose={handleCloseAddStudentModal}
        onSubmit={handleAddStudent}
        firstName={newStudentFirstName}
        setFirstName={(value) => {
          setNewStudentFirstName(value);
          setAddStudentError('');
        }}
        lastName={newStudentLastName}
        setLastName={(value) => {
          setNewStudentLastName(value);
          setAddStudentError('');
        }}
        adding={addingStudent}
        error={addStudentError}
      />

      <SessionNotesModal
        isOpen={showNotesModal}
        onClose={handleCloseNotesModal}
        activeEntry={activeEntry}
        notes={notes}
        setNotes={setNotes}
        clockInType={clockInType}
        loading={loading}
        onSkip={handleSkipNotes}
        onSubmit={handleNotesSubmit}
      />

      <VerifyEntryModal
        isOpen={showEditModal}
        onClose={handleCloseVerifyEntryModal}
        activeEntry={activeEntry}
        timezone={timezone}
        message={(
          <>
            {activeEntry ? getAutoClockOutMessage(activeEntry, timezone) : 'You were automatically clocked out.'}
            {verifyError && (
              <span role="alert" style={{ display: 'block', marginTop: '8px', color: colors.danger }}>{verifyError}</span>
            )}
          </>
        )}
        comment={editComment}
        setComment={(value) => {
          setEditComment(value);
          setVerifyError('');
        }}
        onSubmit={handleEditSubmit}
        submitting={editSubmitting}
      />

      <Modal isOpen={showAdminPinModal} onClose={() => setShowAdminPinModal(false)} title="Admin PIN Required" size="sm">
        {adminPinError && (
          <Notice tone="error" style={{ marginBottom: '16px' }}>{adminPinError}</Notice>
        )}
        <PINPad onComplete={handleAdminPinSubmit} disabled={adminPinChecking} />
      </Modal>

      {/* Clock Out Confirmation Modal */}
      <ClockOutConfirmModal
        isOpen={showClockOutConfirm}
        onClose={() => setShowClockOutConfirm(false)}
        onConfirm={handleClockOut}
        activeEntry={activeEntry}
        elapsed={getElapsedTime()}
      />

      {/* Logout Warning Modal */}
      {showLogoutWarning && (
        <LogoutWarning secondsLeft={logoutCountdown} onStay={handleStaySignedIn} />
      )}

      {/* Mobile Bottom Nav */}
      {isMobile && (
        <MobileBottomNav
          user={user}
          currentView={currentView}
          setCurrentView={setCurrentView}
          onViewSchedule={onViewSchedule}
          onViewAdmin={onViewAdmin}
          onViewClientIntake={onViewClientIntake}
        />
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
