import React, { useState, useEffect, useCallback } from 'react';
import { format, addWeeks, addMonths, addDays } from 'date-fns';
import Modal from '../components/Modal';
import CustomerBilling from '../components/CustomerBilling';
import KairosLogo from '../components/KairosLogo';
import AdminRoomsTab from '../components/rooms/AdminRoomsTab';
import {
  getCurrentPayPeriodEntries,
  getCurrentPayPeriod,
  editTimeEntry,
  deleteTimeEntry,
  getAllPayPeriods,
  getAllEntries,
  createManualEntry
} from '../services/timeEntriesService';
import { getSettings, updateSettings, updateResendApiKey, updateQuickbooksCredentials, getQuickbooksAuthUrl } from '../services/settingsService';
import { backfillPaymentMethodRequests } from '../services/paymentMethodService';
import {
  generatePayPeriodReport,
  generateCSV,
  downloadCSV
} from '../services/emailService';
import { sendPayPeriodEmailResend } from '../services/resendService';
import { getAllRates, updateEmployeeRates } from '../services/ratesService';
import { getAllStudents, archiveStudent, reactivateStudent, renameStudent, getActiveStudents } from '../services/studentsService';
import { getStudentWaiverFlags, getWaiverDownloadUrl } from '../services/waiverService';
import { getAllAccounts, deactivateAccount, reactivateAccount, resetUserPin, setTutorStatus, updateAccountEmail, updateAccountName, isAdmin } from '../services/authService';
import AdminTutorsTab from '../components/tutors/AdminTutorsTab';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase/config';
import useConfirm from '../hooks/useConfirm';
import { cardStyle, inputStyle, cardHeaderTitleStyle } from '../styles/common';

const AdminPanel = ({ user, onBack, onViewClientIntake }) => {
  const confirm = useConfirm();
  const [entries, setEntries] = useState([]);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState('payroll');
  // Where to return on Cancel — the tab the admin was actually on before
  // one of the settings entry points (gear icon, or the "configure this
  // first" redirects in handleSendEmail) switched them to 'settings'.
  const [previousTab, setPreviousTab] = useState('payroll');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [leadNotifyEmail, setLeadNotifyEmail] = useState('');
  const [tutorSubjects, setTutorSubjects] = useState([]);
  const [newSubject, setNewSubject] = useState('');
  const [resendApiKey, setResendApiKey] = useState('');
  const [quickbooksClientId, setQuickbooksClientId] = useState('');
  const [quickbooksClientSecret, setQuickbooksClientSecret] = useState('');
  const [connectingQuickbooks, setConnectingQuickbooks] = useState(false);
  const [backfillingPaymentRequests, setBackfillingPaymentRequests] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [employees, setEmployees] = useState([]);
  const [editingRates, setEditingRates] = useState({});
  const [editingEmailId, setEditingEmailId] = useState(null);
  const [editingEmailDraft, setEditingEmailDraft] = useState('');
  const [editingAccountNameId, setEditingAccountNameId] = useState(null);
  const [editingAccountNameDraft, setEditingAccountNameDraft] = useState('');
  const [savingAccountNameId, setSavingAccountNameId] = useState(null);
  const [originalRates, setOriginalRates] = useState({});
  const [editingEntry, setEditingEntry] = useState(null);
  const [editClockIn, setEditClockIn] = useState('');
  const [editClockOut, setEditClockOut] = useState('');
  const [editClockInDate, setEditClockInDate] = useState('');
  const [editClockOutDate, setEditClockOutDate] = useState('');
  const [editComment, setEditComment] = useState('');
  const [now, setNow] = useState(new Date());

  const [payPeriodStartDate, setPayPeriodStartDate] = useState('');
  const [payPeriodLengthDays, setPayPeriodLengthDays] = useState(14);
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const [expandedEditId, setExpandedEditId] = useState(null);
  const [expandedNotesId, setExpandedNotesId] = useState(null);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [expandedEmployeeId, setExpandedEmployeeId] = useState(null);

  // Student management state
  const [allStudents, setAllStudents] = useState([]);
  const [waiverFlags, setWaiverFlags] = useState({});
  const [downloadingWaiverKey, setDownloadingWaiverKey] = useState(null);
  const [studentFilter, setStudentFilter] = useState('all');
  const [studentSearch, setStudentSearch] = useState('');
  const [editingStudentId, setEditingStudentId] = useState(null);
  const [editingStudentDraft, setEditingStudentDraft] = useState('');

  // Account management state
  const [allAccounts, setAllAccounts] = useState([]);
  const [accountFilter, setAccountFilter] = useState('all');
  const [accountSearch, setAccountSearch] = useState('');

  // Pay period history state
  const [showPayPeriodHistory, setShowPayPeriodHistory] = useState(false);
  const [historyDownloading, setHistoryDownloading] = useState(null);

  // Manual entry state
  const [showAddEntryModal, setShowAddEntryModal] = useState(false);
  const [activeStudents, setActiveStudents] = useState([]);
  const [addEntryForm, setAddEntryForm] = useState({
    employeeId: '',
    type: 'tutoring',
    studentId: '',
    date: format(new Date(), 'yyyy-MM-dd'),
    clockIn: '09:00',
    clockOut: '10:00',
    notes: ''
  });

  const isMobile = windowWidth <= 768;

  const payPeriod = getCurrentPayPeriod(settings?.payPeriodStartDate || null, settings?.payPeriodLengthDays || null, settings?.timezone);

  // Declared here (before the mount effect below references it in a
  // dependency array) rather than further down with the other student-
  // management handlers — a dependency array is evaluated eagerly as this
  // component function runs top-to-bottom, unlike the effect callback
  // bodies below it, so referencing a `const` declared later in the file
  // there throws a temporal-dead-zone ReferenceError on every render.
  const loadAllStudents = useCallback(async () => {
    try {
      const students = await getAllStudents();
      setAllStudents(students);

      // photoVideoConsent lives in the Cloud-Functions-only studentWaivers
      // collection (never client-readable) — hasSignedWaiver itself is
      // already on the plain, public student doc above and needs no
      // callable, but the actual consent answer does.
      const signedStudentIds = students.filter((s) => s.hasSignedWaiver).map((s) => s.id);
      if (signedStudentIds.length) {
        const flags = await getStudentWaiverFlags(signedStudentIds, user);
        setWaiverFlags(flags);
      }
    } catch (err) {
      console.error('Failed to load students:', err);
      setError('Failed to load students. Please refresh and try again.');
    }
  }, [user]);

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // quickbooksOAuthCallback redirects the browser back here with a query
  // param after the owner approves (or denies) the consent screen — this is
  // a top-level navigation, not something the connect button's own
  // try/catch can observe. Read it once, then strip it from the URL so a
  // page refresh doesn't re-show the same message.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const quickbooksConnected = params.get('quickbooksConnected');
    if (quickbooksConnected === 'true') {
      setSuccess('QuickBooks connected successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } else if (quickbooksConnected === 'false') {
      setError(`Failed to connect to QuickBooks (${params.get('reason') || 'unknown error'}).`);
    }
    if (quickbooksConnected !== null) {
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  useEffect(() => {
    loadSettings();
    loadEmployeesAndRates();
    loadAllStudents();
    loadAllAccounts();
  }, [loadAllStudents]);

  const loadEntries = useCallback(async () => {
    setLoading(true);
    try {
      const data = await getCurrentPayPeriodEntries(settings?.payPeriodStartDate || null, settings?.payPeriodLengthDays || null, settings?.timezone);
      setEntries(data.filter(entry => entry.clockOut));
    } catch {
      setError('Failed to load entries');
    } finally {
      setLoading(false);
    }
  }, [settings?.payPeriodLengthDays, settings?.payPeriodStartDate, settings?.timezone]);

  useEffect(() => {
    loadEntries();
  }, [settings?.payPeriodStartDate, settings?.payPeriodLengthDays, settings?.timezone, loadEntries]);

  // Rate edits live in component state, so switching tabs doesn't lose them
  // (the Rates tab keeps its draft even while another tab is showing) — but
  // closing or refreshing the browser tab would silently discard them, since
  // nothing is persisted until "Save Rates" is clicked. Warn before that.
  useEffect(() => {
    const hasUnsavedRateChanges = Object.entries(editingRates).some(([employeeId, empRates]) => {
      const original = originalRates[employeeId];
      return !original
        || String(original.tutoringRate) !== String(empRates.tutoringRate)
        || String(original.teachingRate) !== String(empRates.teachingRate)
        || String(original.adminRate) !== String(empRates.adminRate);
    });
    if (!hasUnsavedRateChanges) return undefined;
    const handleBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [editingRates, originalRates]);

  const loadSettings = async () => {
    try {
      const data = await getSettings();
      setSettings(data);
      setOwnerEmail(data.ownerEmail || '');
      setLeadNotifyEmail(data.leadNotifyEmail || '');
      setTutorSubjects(data.tutorSubjects || []);
      // The real key is never sent to the client — this field is
      // write-only. Left blank means "leave the configured key as-is".
      setResendApiKey('');
      setPayPeriodStartDate(data.payPeriodStartDate || '2025-01-26');
      setPayPeriodLengthDays(data.payPeriodLengthDays || 14);
    } catch (err) {
      console.error('Failed to load settings:', err);
    }
  };

  const loadEmployeesAndRates = async () => {
    try {
      const usersSnapshot = await getDocs(collection(db, 'users'));
      const employeesList = usersSnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      setEmployees(employeesList);

      const ratesData = await getAllRates();

      const editing = {};
      employeesList.forEach(emp => {
        const empRate = ratesData[emp.id] || { tutoringRate: 0, teachingRate: 0, adminRate: 0 };
        editing[emp.id] = {
          tutoringRate: empRate.tutoringRate || 0,
          teachingRate: empRate.teachingRate || 0,
          adminRate: empRate.adminRate || 0
        };
      });
      setEditingRates(editing);
      // Snapshot of what's actually on the server, so Save can skip any
      // employee this admin never touched — without this, saving rewrites
      // every employee's rate from this (possibly stale) snapshot, silently
      // reverting a concurrent edit another admin made in the meantime.
      setOriginalRates(editing);
    } catch (err) {
      console.error('Failed to load employees and rates:', err);
      setError('Failed to load employees and pay rates. Please refresh and try again.');
    }
  };

  const handleRateChange = (employeeId, field, value) => {
    setEditingRates(prev => ({
      ...prev,
      [employeeId]: {
        ...prev[employeeId],
        [field]: value
      }
    }));
  };

  const handleSaveRates = async () => {
    setLoading(true);
    try {
      // Only write employees actually edited since the last load — writing
      // every employee from this (possibly stale) snapshot would silently
      // revert a rate another admin saved concurrently.
      const changedEntries = Object.entries(editingRates).filter(([employeeId, empRates]) => {
        const original = originalRates[employeeId];
        return !original
          || String(original.tutoringRate) !== String(empRates.tutoringRate)
          || String(original.teachingRate) !== String(empRates.teachingRate)
          || String(original.adminRate) !== String(empRates.adminRate);
      });

      const results = await Promise.allSettled(
        changedEntries.map(([employeeId, empRates]) => (
          updateEmployeeRates(employeeId, empRates.tutoringRate, empRates.teachingRate, empRates.adminRate, user)
        ))
      );

      await loadEmployeesAndRates();

      const failures = results.filter((result) => result.status === 'rejected');
      if (failures.length > 0) {
        setError(`Failed to save ${failures.length} of ${changedEntries.length} rate change(s). Please review and retry.`);
      } else if (changedEntries.length === 0) {
        setSuccess('No rate changes to save.');
        setTimeout(() => setSuccess(''), 3000);
      } else {
        setSuccess('Rates updated successfully!');
        setTimeout(() => setSuccess(''), 3000);
      }
    } catch {
      setError('Failed to save rates');
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadWaiver = async (studentId, docType) => {
    const key = `${studentId}:${docType}`;
    setDownloadingWaiverKey(key);
    try {
      const { url } = await getWaiverDownloadUrl(studentId, docType, user);
      window.open(url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      console.error('Failed to get waiver download link:', err);
      setError(err.message || 'Failed to get download link.');
    } finally {
      setDownloadingWaiverKey(null);
    }
  };

  const handleArchiveStudent = async (studentId, studentName) => {
    if (!(await confirm({
      title: 'Archive student?',
      message: `Archive ${studentName || 'this student'}? They'll be hidden from active pickers until reactivated.`,
      confirmLabel: 'Archive',
      tone: 'danger',
    }))) {
      return;
    }
    try {
      await archiveStudent(studentId);
      await loadAllStudents();
      setSuccess('Student archived successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch {
      setError('Failed to archive student');
    }
  };

  const handleReactivateStudent = async (studentId) => {
    try {
      await reactivateStudent(studentId);
      await loadAllStudents();
      setSuccess('Student reactivated successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch {
      setError('Failed to reactivate student');
    }
  };

  const handleSaveStudentName = async (studentId) => {
    const [firstName, ...rest] = editingStudentDraft.trim().split(/\s+/);
    const lastName = rest.join(' ');
    if (!firstName || !lastName) {
      setError('Enter both a first and last name');
      return;
    }
    try {
      await renameStudent(studentId, firstName, lastName);
      setEditingStudentId(null);
      await loadAllStudents();
      setSuccess('Student name updated.');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError(err.message || 'Failed to update student name');
    }
  };

  // Account management
  const loadAllAccounts = async () => {
    try {
      const accounts = await getAllAccounts();
      setAllAccounts(accounts);
    } catch (err) {
      console.error('Failed to load accounts:', err);
    }
  };

  const handleDeactivateAccount = async (accountId, accountName) => {
    if (accountId === user.id) {
      setError('You cannot deactivate your own account');
      setTimeout(() => setError(''), 3000);
      return;
    }
    if (!(await confirm({
      title: 'Deactivate account?',
      message: `Deactivate ${accountName || 'this account'}? They'll be immediately signed out and won't be able to log in or clock in/out until reactivated.`,
      confirmLabel: 'Deactivate',
      tone: 'danger',
    }))) {
      return;
    }
    try {
      await deactivateAccount(accountId, user);
      await loadAllAccounts();
      setSuccess('Account deactivated successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError(err.message || 'Failed to deactivate account');
    }
  };

  const handleReactivateAccount = async (accountId) => {
    try {
      await reactivateAccount(accountId, user);
      await loadAllAccounts();
      setSuccess('Account reactivated successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError(err.message || 'Failed to reactivate account');
    }
  };

  const handleToggleTutor = async (accountId, currentlyTutor) => {
    try {
      await setTutorStatus(accountId, !currentlyTutor, user);
      await loadAllAccounts();
      setSuccess(currentlyTutor ? 'Removed tutor status.' : 'Marked as tutor.');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError(err.message || 'Failed to update tutor status');
    }
  };

  const handleSaveAccountName = async (accountId) => {
    const trimmedName = editingAccountNameDraft.trim();
    if (!trimmedName) {
      setError('Name is required');
      return;
    }
    setSavingAccountNameId(accountId);
    try {
      await updateAccountName(accountId, trimmedName, user);
      setEditingAccountNameId(null);
      await loadAllAccounts();
      setSuccess('Account name updated.');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError(err.message || 'Failed to update account name');
    } finally {
      setSavingAccountNameId(null);
    }
  };

  const handleSaveAccountEmail = async (accountId, previousEmail) => {
    // Unlike handleSaveAccountName, this field is legitimately optional
    // (accounts can have no email on file) — but the Save button here isn't
    // a form submit, so the input's type="email" HTML5 validation never
    // fires, and there's nothing stopping an accidental clear (a stray
    // select-all-and-type, a fat-fingered backspace) from silently wiping
    // out an email that was actually on file, breaking that account's
    // notifications with no warning.
    if (previousEmail && !editingEmailDraft.trim() && !(await confirm({
      title: 'Clear email?',
      message: `Clear ${previousEmail} from this account? They won't receive booking/notification emails until a new one is added.`,
      confirmLabel: 'Clear email',
      tone: 'danger',
    }))) {
      return;
    }
    try {
      await updateAccountEmail(accountId, editingEmailDraft, user);
      setEditingEmailId(null);
      await loadAllAccounts();
      setSuccess('Email updated.');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError(err.message || 'Failed to update email');
    }
  };

  const handleResetPin = async (accountId, accountName) => {
    const newPin = window.prompt(`Enter a new 4-digit PIN for ${accountName || 'this account'}:`);
    if (newPin === null) return;
    if (!/^\d{4}$/.test(newPin.trim())) {
      setError('PIN must be exactly 4 digits.');
      setTimeout(() => setError(''), 3000);
      return;
    }
    try {
      await resetUserPin(accountId, newPin.trim(), user);
      setSuccess(`PIN updated for ${accountName || 'account'}.`);
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError(err.message || 'Failed to reset PIN');
    }
  };

  const handleEditEntry = (entry) => {
    setEditingEntry(entry);
    const clockIn = new Date(entry.clockIn);
    setEditClockIn(format(clockIn, 'HH:mm'));
    setEditClockInDate(format(clockIn, 'yyyy-MM-dd'));
    if (entry.clockOut) {
      const clockOut = new Date(entry.clockOut);
      setEditClockOut(format(clockOut, 'HH:mm'));
      setEditClockOutDate(format(clockOut, 'yyyy-MM-dd'));
    } else {
      setEditClockOut('');
      setEditClockOutDate('');
    }
    setEditComment('');
  };

  // Backdrop click, Escape, the header ×, and the Cancel button all end up
  // here — "Reason for Edit" is required text the admin just typed, so
  // discarding it with no warning (e.g. a stray tap outside the modal, or a
  // fat-fingered double-click of Cancel) would lose real, non-trivial input.
  const handleCloseEditEntry = async () => {
    if (editComment.trim() && !(await confirm({
      title: 'Discard edit reason?',
      message: 'Discard this edit reason and close without saving?',
      tone: 'discard',
    }))) {
      return;
    }
    setEditingEntry(null);
  };

  const handleSaveEdit = async () => {
    if (!editComment.trim()) {
      setError('A comment is required when editing time entries');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const updates = {};
      if (editClockIn && editClockInDate) {
        const [year, month, day] = editClockInDate.split('-').map(Number);
        const [hours, minutes] = editClockIn.split(':').map(Number);
        const newClockIn = new Date(year, month - 1, day, hours, minutes, 0, 0);
        updates.clockIn = newClockIn.toISOString();
      }
      if (editClockOut && editClockOutDate) {
        const [year, month, day] = editClockOutDate.split('-').map(Number);
        const [hours, minutes] = editClockOut.split(':').map(Number);
        const newClockOut = new Date(year, month - 1, day, hours, minutes, 0, 0);
        updates.clockOut = newClockOut.toISOString();
      }

      await editTimeEntry(editingEntry.id, updates, editComment, user.name, user);
      setEditingEntry(null);
      setEditComment('');
      await loadEntries();
      setSuccess('Time entry updated successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError(err.message || 'Failed to update time entry');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteEntry = async (entry) => {
    if (!(await confirm({
      title: 'Delete time entry?',
      message: `Are you sure you want to permanently delete this time entry for ${entry.employeeName} on ${format(new Date(entry.clockIn), 'MMM d, yyyy')}? This cannot be undone.`,
      confirmLabel: 'Delete entry',
      tone: 'danger',
    }))) {
      return;
    }
    const reason = window.prompt('Reason for deleting this entry (required for the audit log):');
    if (!reason || !reason.trim()) {
      setError('A reason is required to delete a time entry');
      setTimeout(() => setError(''), 3000);
      return;
    }
    setLoading(true);
    setError('');
    try {
      await deleteTimeEntry(entry.id, reason.trim(), user);
      setEditingEntry(null);
      await loadEntries();
      setSuccess('Time entry deleted successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError(err.message || 'Failed to delete time entry');
    } finally {
      setLoading(false);
    }
  };

  const isSettingsDirty = () => (
    ownerEmail !== (settings?.ownerEmail || '')
      || leadNotifyEmail !== (settings?.leadNotifyEmail || '')
      || JSON.stringify(tutorSubjects) !== JSON.stringify(settings?.tutorSubjects || [])
      || payPeriodStartDate !== (settings?.payPeriodStartDate || '2025-01-26')
      || Number(payPeriodLengthDays) !== (settings?.payPeriodLengthDays || 14)
      || resendApiKey.trim() !== ''
      || quickbooksClientId.trim() !== ''
      || quickbooksClientSecret.trim() !== ''
  );

  // The Cancel button ends up here — this form has real typed edits
  // (owner/notify emails, tutor subjects, API keys, pay period dates), so
  // discarding them with no warning would repeat the exact gap round 33
  // fixed for the Edit Time Entry modal's comment field (see
  // handleCloseEditEntry above).
  const handleCancelSettings = async () => {
    if (isSettingsDirty() && !(await confirm({
      title: 'Discard settings changes?',
      message: 'Discard these settings changes?',
      tone: 'discard',
    }))) {
      return;
    }
    setActiveTab(previousTab);
  };

  // Used by the gear icon and the "configure this first" redirects below —
  // remembers where the admin was so Cancel can return them there instead
  // of always landing on payroll.
  const openSettingsTab = () => {
    setPreviousTab((current) => (activeTab === 'settings' ? current : activeTab));
    setActiveTab('settings');
  };

  // The main tab-bar buttons stay live while the Settings tab is open (it's
  // not a modal anymore, so there's no backdrop blocking them) — route them
  // through the same dirty-check as Cancel instead of letting them switch
  // tabs (and silently discard unsaved settings edits) directly.
  const requestTabChange = async (nextTab) => {
    if (activeTab === 'settings' && isSettingsDirty() && !(await confirm({
      title: 'Discard settings changes?',
      message: 'Discard these settings changes?',
      tone: 'discard',
    }))) {
      return;
    }
    setActiveTab(nextTab);
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    // Both QuickBooks fields are required together — silently skipping the
    // credential update when only one is filled in would save everything
    // else and still show "Settings saved successfully!", leaving the admin
    // to assume QuickBooks was configured when it wasn't touched at all.
    if (Boolean(quickbooksClientId.trim()) !== Boolean(quickbooksClientSecret.trim())) {
      setError('Enter both the QuickBooks Client ID and Client Secret (or leave both blank to leave QuickBooks unchanged).');
      return;
    }
    try {
      // Only send the fields this form actually edits — `settings` was
      // loaded once (a plain getDoc, not a live subscription), so spreading
      // the rest of it into the write would silently re-save stale values
      // for any field someone else changed elsewhere in the meantime (e.g.
      // leadPhoneScript from ClientIntake, or hasResendApiKey/
      // hasQuickbooksCredentials from a concurrent credentials update),
      // clobbering that change even though this save never touched it.
      // updateSettings writes with merge:true, so omitting a key here
      // leaves it untouched in Firestore.
      const editedFields = {
        ownerEmail,
        leadNotifyEmail,
        tutorSubjects,
        payPeriodStartDate,
        payPeriodLengthDays: Number(payPeriodLengthDays)
      };

      // Even among the fields THIS form edits, `settings` can be stale: two
      // admins can both have the Settings tab open, one saves a change to
      // (say) ownerEmail, then this admin — who loaded the page before that
      // save and only meant to change payPeriodLengthDays — saves too,
      // silently reverting ownerEmail back to the value they loaded. Re-fetch
      // right before writing and warn if any field this save would touch has
      // changed since load, mirroring TutorAvailabilityEditor's updatedAt
      // check (settings has no updatedAt field, so compare the values
      // directly).
      const latestSettings = await getSettings();
      const clobberedFields = Object.keys(editedFields).filter((key) => (
        JSON.stringify(latestSettings[key] ?? null) !== JSON.stringify(settings?.[key] ?? null)
      ));
      if (clobberedFields.length > 0) {
        const proceed = await confirm({
          title: 'Overwrite newer settings?',
          message: 'These settings were changed elsewhere since you opened this page. Saving now will overwrite those changes. Continue anyway?',
          confirmLabel: 'Overwrite',
        });
        if (!proceed) {
          setError('Save cancelled. Reload to see the latest changes before saving.');
          return;
        }
      }

      const newSettings = { ...latestSettings, ...editedFields };
      await updateSettings(editedFields);

      if (resendApiKey.trim()) {
        await updateResendApiKey(resendApiKey.trim(), user);
        newSettings.hasResendApiKey = true;
        setResendApiKey('');
      }

      if (quickbooksClientId.trim() && quickbooksClientSecret.trim()) {
        await updateQuickbooksCredentials(quickbooksClientId.trim(), quickbooksClientSecret.trim(), user);
        newSettings.hasQuickbooksCredentials = true;
        setQuickbooksClientId('');
        setQuickbooksClientSecret('');
      }

      setSettings(newSettings);
      setSuccess('Settings saved successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch {
      setError('Failed to save settings');
    }
  };

  const handleConnectQuickbooks = async () => {
    setConnectingQuickbooks(true);
    setError('');
    try {
      const url = await getQuickbooksAuthUrl(user);
      window.location.href = url;
    } catch (err) {
      console.error('Failed to start QuickBooks connection:', err);
      setError(err.message || 'Failed to start QuickBooks connection.');
      setConnectingQuickbooks(false);
    }
  };

  // One-time migration step: leads already 'scheduled' before this feature
  // shipped were never asked for a payment method (the automatic ask only
  // fires when a lead TRANSITIONS into 'scheduled', not for ones already
  // sitting there) — this walks all currently-scheduled leads and asks any
  // family that hasn't already been asked/declined/completed. Safe to run
  // more than once; it no-ops for families already covered.
  const handleBackfillPaymentRequests = async () => {
    if (!(await confirm({
      title: 'Send payment-method requests?',
      message: 'This sends a payment-method-on-file email to every currently scheduled family that hasn\'t already been asked (or already has one on file, or already told staff they\'ll pay a different way). Families already covered are skipped automatically. Continue?',
      confirmLabel: 'Send emails',
    }))) {
      return;
    }
    setBackfillingPaymentRequests(true);
    setError('');
    try {
      const result = await backfillPaymentMethodRequests(user);
      const failedSuffix = result.failed ? ` ${result.failed} lead(s) failed and were skipped — safe to run again.` : '';
      setSuccess(`Checked ${result.totalScheduledLeads} scheduled lead(s): sent ${result.requested} new payment-method request(s), skipped ${result.skipped} already covered.${failedSuffix}`);
      setTimeout(() => setSuccess(''), 5000);
    } catch (err) {
      console.error('Failed to backfill payment method requests:', err);
      setError(err.message || 'Failed to backfill payment method requests.');
    } finally {
      setBackfillingPaymentRequests(false);
    }
  };

  const handleSendEmail = async () => {
    if (!ownerEmail) {
      setError('Please set owner email in settings first');
      openSettingsTab();
      return;
    }

    if (!settings?.hasResendApiKey) {
      setError('Please set Resend API key in settings first');
      openSettingsTab();
      return;
    }

    setLoading(true);
    setError('');

    try {
      const employeeData = generatePayPeriodReport(entries, payPeriod);
      await sendPayPeriodEmailResend(ownerEmail, employeeData, payPeriod, user);
      setSuccess('Email sent successfully!');
      setTimeout(() => setSuccess(''), 5000);
    } catch (err) {
      setError(err.message || 'Failed to send email');
    } finally {
      setLoading(false);
    }
  };

  const handleExportCSV = () => {
    try {
      const csv = generateCSV(entries);
      const filename = `timesheet_${format(payPeriod.start, 'yyyy-MM-dd')}_to_${format(addDays(payPeriod.end, -1), 'yyyy-MM-dd')}.csv`;
      downloadCSV(csv, filename);
      setSuccess('CSV exported successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch {
      setError('Failed to export CSV. Nothing was downloaded — please try again.');
    }
  };

  const handleDownloadHistoricalCSV = async (period) => {
    setHistoryDownloading(period.id);
    setError('');
    try {
      const periodEntries = await getAllEntries(period.start, period.end);
      const completedEntries = periodEntries.filter(entry => entry.clockOut);

      if (completedEntries.length === 0) {
        setError('No completed entries found for this pay period.');
        setHistoryDownloading(null);
        return;
      }

      const csv = generateCSV(completedEntries);
      const filename = `timesheet_${format(period.start, 'yyyy-MM-dd')}_to_${format(addDays(period.end, -1), 'yyyy-MM-dd')}.csv`;
      downloadCSV(csv, filename);
      setSuccess('CSV exported successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch {
      setError('Failed to download CSV for this pay period.');
    } finally {
      setHistoryDownloading(null);
    }
  };

  const loadActiveStudentsForEntry = async () => {
    try {
      const students = await getActiveStudents();
      setActiveStudents(students);
    } catch (err) {
      console.error('Failed to load active students:', err);
      setError('Failed to load the student list. Please close this form and try again.');
    }
  };

  const handleAddEntryFormChange = (field, value) => {
    setAddEntryForm(prev => ({ ...prev, [field]: value }));
  };

  // Backdrop click, Escape, the header ×, and the Cancel button all end up
  // here — same reasoning as handleCloseEditEntry/handleCancelSettings:
  // an admin who picked an employee/date/times (or typed notes) before
  // deciding to close shouldn't lose that with no warning.
  const handleCloseAddEntryModal = async () => {
    const isDirty = addEntryForm.employeeId !== ''
      || addEntryForm.studentId !== ''
      || addEntryForm.type !== 'tutoring'
      || addEntryForm.notes.trim() !== ''
      || addEntryForm.date !== format(new Date(), 'yyyy-MM-dd')
      || addEntryForm.clockIn !== '09:00'
      || addEntryForm.clockOut !== '10:00';

    if (isDirty && !(await confirm({
      title: 'Discard manual entry?',
      message: 'Discard this manual time entry?',
      tone: 'discard',
    }))) {
      return;
    }
    setShowAddEntryModal(false);
  };

  const handleCreateManualEntry = async () => {
    setLoading(true);
    setError('');

    try {
      const selectedEmployee = employees.find(e => e.id === addEntryForm.employeeId);
      if (!selectedEmployee) {
        setError('Please select an employee.');
        setLoading(false);
        return;
      }

      let studentId = null;
      let studentName = null;
      if (addEntryForm.type === 'tutoring') {
        if (!addEntryForm.studentId) {
          setError('Please select a student for tutoring entries.');
          setLoading(false);
          return;
        }
        const selectedStudent = activeStudents.find(s => s.id === addEntryForm.studentId);
        studentId = selectedStudent?.id || null;
        studentName = selectedStudent?.name || null;
      }

      const [year, month, day] = addEntryForm.date.split('-').map(Number);
      const [clockInHour, clockInMin] = addEntryForm.clockIn.split(':').map(Number);
      const [clockOutHour, clockOutMin] = addEntryForm.clockOut.split(':').map(Number);

      const clockInDate = new Date(year, month - 1, day, clockInHour, clockInMin, 0, 0);
      const clockOutDate = new Date(year, month - 1, day, clockOutHour, clockOutMin, 0, 0);

      if (clockOutDate <= clockInDate) {
        // A clock-out time earlier than clock-in is far more often a typo
        // (e.g. meant 5pm, typed 5am) than a genuine overnight shift for a
        // tutoring center, so confirm before silently creating a 12+ hour
        // entry instead of the couple-hour session the admin likely meant.
        const proceed = await confirm({
          title: 'Overnight shift?',
          message: 'Clock out time is before clock in time. This will be recorded as an overnight shift ending the next day. Continue?',
          confirmLabel: 'Record overnight',
        });
        if (!proceed) {
          setLoading(false);
          return;
        }
        clockOutDate.setDate(clockOutDate.getDate() + 1);
      }

      if (clockInDate > new Date()) {
        // A future-dated entry is almost always a typo'd date rather than a
        // deliberate pre-credit, so confirm before silently adding hours to
        // a pay period that hasn't happened yet.
        const proceed = await confirm({
          title: 'Future-dated entry?',
          message: `This entry is dated in the future (${addEntryForm.date}). Continue?`,
          confirmLabel: 'Add entry',
        });
        if (!proceed) {
          setLoading(false);
          return;
        }
      }

      await createManualEntry({
        employeeId: addEntryForm.employeeId,
        employeeName: selectedEmployee.name,
        type: addEntryForm.type,
        studentId,
        studentName,
        clockIn: clockInDate.toISOString(),
        clockOut: clockOutDate.toISOString(),
        notes: addEntryForm.notes,
        createdBy: user.name
      }, user);

      setShowAddEntryModal(false);
      setAddEntryForm({
        employeeId: '',
        type: 'tutoring',
        studentId: '',
        date: format(new Date(), 'yyyy-MM-dd'),
        clockIn: '09:00',
        clockOut: '10:00',
        notes: ''
      });
      await loadEntries();
      setSuccess('Manual time entry created successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError(err.message || 'Failed to create manual time entry.');
    } finally {
      setLoading(false);
    }
  };

  // Group entries by employee
  const employeeGroups = {};
  entries.forEach(entry => {
    if (!employeeGroups[entry.employeeId]) {
      employeeGroups[entry.employeeId] = {
        name: entry.employeeName,
        entries: []
      };
    }
    employeeGroups[entry.employeeId].entries.push(entry);
  });

  const employeeSearchTerm = employeeSearch.trim().toLowerCase();
  const sortedEmployeeGroups = Object.entries(employeeGroups)
    .filter(([, group]) => !employeeSearchTerm || group.name.toLowerCase().includes(employeeSearchTerm))
    .sort(([, a], [, b]) => a.name.localeCompare(b.name));

  const hour = now.getHours();
  const minute = now.getMinutes().toString().padStart(2, '0');
  const isPM = hour >= 12;
  const displayHour = hour % 12 || 12;

  const buttonStyle = {
    padding: '12px 24px',
    borderRadius: '8px',
    border: 'none',
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
    transition: 'background-color 0.15s'
  };

  const primaryButtonStyle = {
    ...buttonStyle,
    backgroundColor: '#4e6b35',
    color: 'white'
  };

  const secondaryButtonStyle = {
    ...buttonStyle,
    backgroundColor: '#f3f4f6',
    color: '#374151',
    border: '1px solid #d1d5db'
  };

  return (
    <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', height: '100vh', overflow: 'hidden' }}>
      {/* Left Panel - hidden on mobile, replaced with compact header */}
      {!isMobile && (
        <div style={{
          width: '300px',
          height: '100vh',
          backgroundColor: '#4e6b35',
          color: 'white',
          padding: '24px',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          flexShrink: 0,
          overflow: 'hidden',
          boxSizing: 'border-box'
        }}>
          <div>
            <div style={{ fontSize: '18px', opacity: 0.8 }}>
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

            <div style={{ marginTop: '40px', paddingTop: '24px', borderTop: '1px solid rgba(255,255,255,0.2)' }}>
              <div style={{ fontSize: '12px', opacity: 0.7, marginBottom: '8px' }}>Pay Period</div>
              <div style={{ fontSize: '16px', fontWeight: 500 }}>
                {format(payPeriod.start, 'MMM d')} - {format(addDays(payPeriod.end, -1), 'MMM d')}
              </div>
            </div>
          </div>

          <div>
            <button
              onClick={() => setActiveTab('rooms')}
              style={{
                width: '100%',
                padding: '14px 16px',
                backgroundColor: activeTab === 'rooms' ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.1)',
                color: 'white',
                border: activeTab === 'rooms' ? '1px solid rgba(255,255,255,0.45)' : 'none',
                borderRadius: '10px',
                fontSize: '15px',
                fontWeight: 500,
                cursor: 'pointer',
                marginBottom: '12px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                transition: 'background-color 0.15s'
              }}
            >
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M3 7h18" />
                <path d="M6 3h12" />
                <path d="M6 11h12" />
                <path d="M10 15h8" />
                <path d="M10 19h8" />
                <path d="M6 15v4" />
              </svg>
              Room Settings
            </button>
            {isAdmin(user) && onViewClientIntake && (
              <button
                onClick={onViewClientIntake}
                style={{
                  width: '100%',
                  padding: '14px 16px',
                  backgroundColor: 'rgba(255,255,255,0.1)',
                  color: 'white',
                  border: 'none',
                  borderRadius: '10px',
                  fontSize: '15px',
                  fontWeight: 500,
                  cursor: 'pointer',
                  marginBottom: '12px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  transition: 'background-color 0.15s'
                }}
              >
                Client Intake
              </button>
            )}
            <button
              onClick={onBack}
              style={{
                width: '100%',
                padding: '14px 16px',
                backgroundColor: 'rgba(255,255,255,0.1)',
                color: 'white',
                border: 'none',
                borderRadius: '10px',
                fontSize: '15px',
                fontWeight: 500,
                cursor: 'pointer',
                marginBottom: '24px',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '8px',
                transition: 'background-color 0.15s'
              }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M15 19l-7-7 7-7" />
              </svg>
              Back to Dashboard
            </button>
            <div style={{ paddingTop: '24px', borderTop: '1px solid rgba(255,255,255,0.2)' }}>
              <KairosLogo size="sm" className="brightness-0 invert" />
              <p style={{ fontSize: '12px', marginTop: '8px', opacity: 0.7 }}>Admin Panel</p>
            </div>
          </div>
        </div>
      )}

      {/* Mobile Header */}
      {isMobile && (
        <div style={{
          backgroundColor: '#4e6b35',
          color: 'white',
          padding: '12px 16px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexShrink: 0
        }}>
          <button
            onClick={onBack}
            style={{
              background: 'none',
              border: 'none',
              color: 'white',
              fontSize: '14px',
              fontWeight: 500,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: '4px',
              padding: '4px 0'
            }}
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </button>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: '14px', fontWeight: 600 }}>Admin Panel</div>
            <div style={{ fontSize: '11px', opacity: 0.8 }}>
              {format(payPeriod.start, 'MMM d')} - {format(addDays(payPeriod.end, -1), 'MMM d')}
            </div>
          </div>
          <button
            onClick={openSettingsTab}
            aria-label="Admin settings"
            style={{
              background: activeTab === 'settings' ? 'rgba(255,255,255,0.22)' : 'none',
              border: 'none',
              borderRadius: '8px',
              color: 'white',
              cursor: 'pointer',
              padding: '12px',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3" />
              <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
            </svg>
          </button>
        </div>
      )}

      {/* Main Content */}
      <div style={{ flex: 1, backgroundColor: '#f9fafb', overflow: 'auto', height: isMobile ? 'auto' : '100vh' }}>
        {/* Header */}
        <div style={{
          backgroundColor: 'white',
          borderBottom: '1px solid #e5e7eb',
          padding: isMobile ? '12px 16px' : '12px 24px',
          display: 'flex',
          flexDirection: isMobile ? 'column' : 'row',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: isMobile ? 'stretch' : 'center',
          rowGap: '10px',
          columnGap: '12px'
        }}>
          <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', flexShrink: 0 }}>
            {['payroll', 'rates', 'billing', 'students', 'accounts', 'tutors'].map(tab => {
              const labels = { payroll: isMobile ? 'Hours' : 'Manage Employee Hours', rates: 'Rates', billing: 'Billing', students: 'Students', accounts: 'Accounts', tutors: 'Tutors' };
              return (
                <button
                  key={tab}
                  onClick={() => requestTabChange(tab)}
                  style={{
                    padding: isMobile ? '8px 14px' : '8px 14px',
                    borderRadius: '8px',
                    border: 'none',
                    fontSize: isMobile ? '13px' : '13px',
                    fontWeight: 500,
                    cursor: 'pointer',
                    backgroundColor: activeTab === tab ? '#4e6b35' : '#f3f4f6',
                    color: activeTab === tab ? 'white' : '#6b7280',
                    whiteSpace: 'nowrap',
                    flexShrink: 0
                  }}
                >
                  {labels[tab]}
                </button>
              );
            })}
          </div>
          <div style={{ display: 'flex', gap: '8px', flexShrink: 0, flexWrap: 'wrap' }}>
            {activeTab === 'payroll' && (
              <button
                onClick={() => {
                  loadActiveStudentsForEntry();
                  setShowAddEntryModal(true);
                }}
                style={{
                  ...primaryButtonStyle,
                  padding: isMobile ? '8px 12px' : '9px 16px',
                  fontSize: isMobile ? '12px' : '13px',
                  backgroundColor: '#2563eb',
                  flex: isMobile ? 1 : 'none'
                }}
              >
                {isMobile ? '+ Entry' : '+ Add Entry'}
              </button>
            )}
            <button
              onClick={handleSendEmail}
              disabled={loading}
              style={{
                ...primaryButtonStyle,
                padding: isMobile ? '8px 12px' : '9px 16px',
                fontSize: isMobile ? '12px' : '13px',
                opacity: loading ? 0.6 : 1,
                flex: isMobile ? 1 : 'none'
              }}
            >
              {isMobile ? 'Email' : 'Email Report'}
            </button>
            <button onClick={handleExportCSV} style={{
              ...secondaryButtonStyle,
              padding: isMobile ? '8px 12px' : '9px 16px',
              fontSize: isMobile ? '12px' : '13px',
              flex: isMobile ? 1 : 'none'
            }}>
              CSV
            </button>
            {!isMobile && (
              <button onClick={openSettingsTab} aria-label="Admin settings" style={{
                ...secondaryButtonStyle,
                padding: '9px 11px',
                ...(activeTab === 'settings' ? { backgroundColor: '#4e6b35', color: 'white', border: '1px solid #4e6b35' } : {})
              }}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ display: 'block' }}>
                  <circle cx="12" cy="12" r="3" />
                  <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                </svg>
              </button>
            )}
          </div>
        </div>

        {/* Content Area */}
        <div style={{ padding: isMobile ? '16px' : '24px 32px' }}>
          {/* Alerts */}
          {/* Sticky within the scrolling Main Content panel — payroll/employee/
              student/account lists here can run long, and an action taken on
              a row far down the list must not leave the admin unsure whether
              it worked because the confirmation scrolled out of view above. */}
          {error && (
            <div style={{
              position: 'sticky',
              top: '12px',
              zIndex: 20,
              marginBottom: '20px',
              padding: '12px 16px',
              backgroundColor: '#fef2f2',
              border: '1px solid #fecaca',
              borderRadius: '8px',
              color: '#dc2626',
              fontSize: '14px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.08)'
            }}>
              {error}
            </div>
          )}

          {success && (
            <div style={{
              position: 'sticky',
              top: '12px',
              zIndex: 20,
              marginBottom: '20px',
              padding: '12px 16px',
              backgroundColor: '#f0fdf4',
              border: '1px solid #bbf7d0',
              borderRadius: '8px',
              color: '#16a34a',
              fontSize: '14px',
              boxShadow: '0 2px 8px rgba(0,0,0,0.08)'
            }}>
              {success}
            </div>
          )}

          {/* Rates Tab */}
          {activeTab === 'rates' && (
            <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid #e5e7eb' }}>
                <h3 style={cardHeaderTitleStyle}>Employee Hourly Rates</h3>
                <button
                  onClick={handleSaveRates}
                  disabled={loading}
                  style={{ ...primaryButtonStyle, padding: '8px 20px', fontSize: '14px', opacity: loading ? 0.6 : 1 }}
                >
                  Save Rates
                </button>
              </div>
              {isMobile ? (
                <div style={{ padding: '12px' }}>
                  {employees.map((employee, idx) => (
                    <div key={employee.id} style={{
                      padding: '14px 16px',
                      borderBottom: idx < employees.length - 1 ? '1px solid #f3f4f6' : 'none'
                    }}>
                      <div style={{ fontSize: '15px', fontWeight: 600, marginBottom: '10px', color: '#111827' }}>{employee.name}</div>
                      <div style={{ display: 'flex', gap: '10px' }}>
                        {[
                          { key: 'tutoringRate', label: 'Tutoring', color: '#059669' },
                          { key: 'teachingRate', label: 'Teaching', color: '#7c3aed' },
                          { key: 'adminRate', label: 'Admin', color: '#4b5563' }
                        ].map(rate => (
                          <div key={rate.key} style={{ flex: 1 }}>
                            <label style={{ display: 'block', fontSize: '11px', color: rate.color, fontWeight: 600, marginBottom: '4px' }}>
                              {rate.label}
                            </label>
                            <div style={{ position: 'relative' }}>
                              <span style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', fontSize: '14px', pointerEvents: 'none' }}>$</span>
                              <input
                                type="number"
                                step="0.01"
                                min="0"
                                value={editingRates[employee.id]?.[rate.key] || 0}
                                onChange={(e) => handleRateChange(employee.id, rate.key, e.target.value)}
                                style={{ ...inputStyle, padding: '10px 10px 10px 24px', fontSize: '16px', width: '100%', boxSizing: 'border-box' }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ borderBottom: '2px solid #e5e7eb' }}>
                        <th style={{ textAlign: 'left', padding: '12px 20px', fontSize: '13px', fontWeight: 600, color: '#6b7280', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Employee</th>
                        <th style={{ textAlign: 'center', padding: '12px 20px', fontSize: '13px', fontWeight: 600, color: '#059669', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Tutoring $/hr</th>
                        <th style={{ textAlign: 'center', padding: '12px 20px', fontSize: '13px', fontWeight: 600, color: '#7c3aed', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Teaching $/hr</th>
                        <th style={{ textAlign: 'center', padding: '12px 20px', fontSize: '13px', fontWeight: 600, color: '#4b5563', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Admin $/hr</th>
                      </tr>
                    </thead>
                    <tbody>
                      {employees.map((employee, idx) => (
                        <tr key={employee.id} style={{
                          borderBottom: idx < employees.length - 1 ? '1px solid #f3f4f6' : 'none',
                          backgroundColor: idx % 2 === 0 ? 'white' : '#fafafa'
                        }}>
                          <td style={{ padding: '12px 20px', fontSize: '15px', fontWeight: 600, color: '#111827' }}>
                            {employee.name}
                          </td>
                          {['tutoringRate', 'teachingRate', 'adminRate'].map(rateKey => (
                            <td key={rateKey} style={{ padding: '8px 20px', textAlign: 'center' }}>
                              <div style={{ position: 'relative', display: 'inline-block', width: '100px' }}>
                                <span style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', fontSize: '14px', pointerEvents: 'none' }}>$</span>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  value={editingRates[employee.id]?.[rateKey] || 0}
                                  onChange={(e) => handleRateChange(employee.id, rateKey, e.target.value)}
                                  style={{
                                    ...inputStyle,
                                    padding: '10px 10px 10px 26px',
                                    fontSize: '16px',
                                    width: '100%',
                                    boxSizing: 'border-box',
                                    textAlign: 'right',
                                    borderRadius: '8px'
                                  }}
                                />
                              </div>
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Payroll Tab */}
          {activeTab === 'payroll' && (
            <>
              {/* Auto-Logout Warning Banner */}
              {(() => {
                const autoLogoutEntries = entries.filter(e => e.isAutoClockOut);
                if (autoLogoutEntries.length === 0) return null;
                return (
                  <div style={{
                    marginBottom: '20px',
                    padding: '16px 20px',
                    backgroundColor: '#fff7ed',
                    border: '2px solid #fb923c',
                    borderRadius: '12px'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
                      <span style={{ fontSize: '20px' }}>&#9888;</span>
                      <span style={{ fontSize: '16px', fontWeight: 700, color: '#9a3412' }}>
                        Auto-Logout Alerts ({autoLogoutEntries.length})
                      </span>
                    </div>
                    <p style={{ fontSize: '13px', color: '#9a3412', marginBottom: '12px' }}>
                      The following employees were automatically clocked out after 12 hours or at 11:59 PM and need review:
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                      {autoLogoutEntries.map(entry => (
                        <div key={entry.id} style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '10px 14px',
                          backgroundColor: 'white',
                          borderRadius: '8px',
                          border: '1px solid #fed7aa'
                        }}>
                          <div>
                            <span style={{ fontWeight: 600, fontSize: '14px', color: '#111827' }}>
                              {entry.employeeName}
                            </span>
                            <span style={{ color: '#6b7280', fontSize: '13px', marginLeft: '12px' }}>
                              {format(new Date(entry.clockIn), 'MMM d')} — {entry.type}
                            </span>
                          </div>
                          <button
                            onClick={() => handleEditEntry(entry)}
                            style={{
                              padding: '6px 14px',
                              borderRadius: '6px',
                              border: '1px solid #fb923c',
                              backgroundColor: '#fff7ed',
                              fontSize: '13px',
                              fontWeight: 600,
                              color: '#9a3412',
                              cursor: 'pointer'
                            }}
                          >
                            Fix Hours
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                );
              })()}

              {/* Pay Period History */}
                  <div style={{ ...cardStyle, marginBottom: '24px', padding: 0, overflow: 'hidden' }}>
                    <button
                      onClick={() => setShowPayPeriodHistory(!showPayPeriodHistory)}
                      style={{
                        width: '100%',
                        padding: '16px 24px',
                        backgroundColor: 'white',
                        border: 'none',
                        cursor: 'pointer',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        fontSize: '16px',
                        fontWeight: 600,
                        color: '#111827'
                      }}
                    >
                      <span>Pay Period History</span>
                      <svg
                        width="20" height="20" viewBox="0 0 24 24" fill="none"
                        stroke="currentColor" strokeWidth="2"
                        style={{ transform: showPayPeriodHistory ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}
                      >
                        <path d="M6 9l6 6 6-6" />
                      </svg>
                    </button>

                    {showPayPeriodHistory && (
                      <div style={{ borderTop: '1px solid #e5e7eb', padding: '16px 24px' }}>
                        <p style={{ fontSize: '13px', color: '#6b7280', marginBottom: '16px' }}>
                          Click a pay period to download its CSV summary report.
                        </p>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '400px', overflowY: 'auto' }}>
                          {getAllPayPeriods(settings?.payPeriodStartDate || null, settings?.payPeriodLengthDays || null, settings?.timezone).map((period, index) => {
                            const isCurrent = index === 0;
                            return (
                              <div
                                key={period.id}
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'center',
                                  padding: '12px 16px',
                                  backgroundColor: isCurrent ? '#f0fdf4' : '#f9fafb',
                                  borderRadius: '8px',
                                  border: `1px solid ${isCurrent ? '#bbf7d0' : '#e5e7eb'}`
                                }}
                              >
                                <div>
                                  <div style={{ fontSize: '14px', fontWeight: 600, color: '#111827' }}>
                                    {format(period.start, 'MMM d')} - {format(addDays(period.end, -1), 'MMM d, yyyy')}
                                    {isCurrent && (
                                      <span style={{
                                        marginLeft: '8px', fontSize: '11px', fontWeight: 500,
                                        padding: '2px 8px', backgroundColor: '#4e6b35', color: 'white',
                                        borderRadius: '12px'
                                      }}>
                                        Current
                                      </span>
                                    )}
                                  </div>
                                </div>
                                <button
                                  onClick={() => handleDownloadHistoricalCSV(period)}
                                  disabled={historyDownloading === period.id}
                                  style={{
                                    ...secondaryButtonStyle,
                                    padding: '6px 14px',
                                    fontSize: '13px',
                                    opacity: historyDownloading === period.id ? 0.6 : 1
                                  }}
                                >
                                  {historyDownloading === period.id ? 'Loading...' : 'Download CSV'}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Employee Search */}
                  <div style={{ marginBottom: '20px' }}>
                    <input
                      type="text"
                      value={employeeSearch}
                      onChange={(e) => setEmployeeSearch(e.target.value)}
                      placeholder="Search employees..."
                      style={{
                        width: '100%',
                        padding: '12px 16px',
                        border: '1px solid #d1d5db',
                        borderRadius: '8px',
                        fontSize: '16px',
                        boxSizing: 'border-box',
                        backgroundColor: 'white'
                      }}
                    />
                  </div>

                  {/* Employee Tables */}
                  {sortedEmployeeGroups.map(([employeeId, group]) => {
                    const employeeTotalHours = group.entries.reduce(
                      (sum, entry) => sum + (entry.totalHours || 0),
                      0
                    );

                    const isEmployeeExpanded = expandedEmployeeId === employeeId;

                    return (
                      <div key={employeeId} style={{ ...cardStyle, marginBottom: '20px', padding: 0, overflow: 'hidden' }}>
                        <button
                          onClick={() => setExpandedEmployeeId(isEmployeeExpanded ? null : employeeId)}
                          style={{
                            width: '100%',
                            backgroundColor: '#4e6b35',
                            color: 'white',
                            padding: '16px 24px',
                            border: 'none',
                            cursor: 'pointer',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            textAlign: 'left'
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <h2 style={{ fontSize: '18px', fontWeight: 600, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{group.name}</h2>
                            <p style={{ fontSize: '14px', opacity: 0.8, margin: '4px 0 0' }}>
                              {employeeTotalHours.toFixed(2)} hours ({group.entries.length} entries)
                            </p>
                          </div>
                          <svg
                            width="20" height="20" viewBox="0 0 24 24" fill="none"
                            stroke="currentColor" strokeWidth="2"
                            style={{ transform: isEmployeeExpanded ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s', flexShrink: 0 }}
                          >
                            <path d="M6 9l6 6 6-6" />
                          </svg>
                        </button>

                        {isEmployeeExpanded && (
                        <div style={{ overflowX: 'auto' }}>
                          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                            <thead>
                              <tr style={{ backgroundColor: '#f9fafb', borderBottom: '1px solid #e5e7eb' }}>
                                {['Date', 'Type', 'Student', 'Clock In', 'Clock Out', 'Hours', 'Status', ''].map(header => (
                                  <th key={header} style={{
                                    padding: '12px 16px',
                                    textAlign: 'left',
                                    fontSize: '12px',
                                    fontWeight: 600,
                                    color: '#6b7280',
                                    textTransform: 'uppercase'
                                  }}>
                                    {header}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {group.entries.map((entry) => {
                                const hasEdits = entry.edits && entry.edits.length > 0;
                                const hasNotes = entry.notes && entry.notes.trim().length > 0;
                                const clockInDate = new Date(entry.clockIn);
                                const clockOutDate = entry.clockOut ? new Date(entry.clockOut) : null;
                                const isExpanded = expandedEditId === entry.id;
                                const isNotesExpanded = expandedNotesId === entry.id;

                                return (
                                  <React.Fragment key={entry.id}>
                                    <tr style={{
                                      borderBottom: (isExpanded || isNotesExpanded) ? 'none' : '1px solid #e5e7eb',
                                      backgroundColor: hasEdits ? '#fffbeb' : 'white'
                                    }}>
                                      <td style={{ padding: '12px 16px', fontSize: '14px' }}>
                                        {format(clockInDate, 'MM/dd/yyyy')}
                                      </td>
                                      <td style={{ padding: '12px 16px', fontSize: '14px', textTransform: 'capitalize' }}>
                                        {entry.type}
                                      </td>
                                      <td style={{ padding: '12px 16px', fontSize: '14px' }}>
                                        {entry.studentName || 'N/A'}
                                      </td>
                                      <td style={{ padding: '12px 16px', fontSize: '14px' }}>
                                        {format(clockInDate, 'h:mm a')}
                                      </td>
                                      <td style={{ padding: '12px 16px', fontSize: '14px' }}>
                                        {clockOutDate ? format(clockOutDate, 'h:mm a') : '-'}
                                      </td>
                                      <td style={{ padding: '12px 16px', fontSize: '14px', fontWeight: 600 }}>
                                        {entry.totalHours ? entry.totalHours.toFixed(2) : '0.00'}
                                      </td>
                                      <td style={{ padding: '12px 16px', fontSize: '14px' }}>
                                        {hasEdits && (
                                          <button
                                            onClick={() => setExpandedEditId(isExpanded ? null : entry.id)}
                                            style={{
                                              display: 'inline-block',
                                              padding: '2px 8px',
                                              backgroundColor: isExpanded ? '#92400e' : '#fef3c7',
                                              color: isExpanded ? 'white' : '#92400e',
                                              borderRadius: '12px',
                                              fontSize: '12px',
                                              fontWeight: 500,
                                              border: 'none',
                                              cursor: 'pointer'
                                            }}
                                          >
                                            Edited ({entry.edits.length}) {isExpanded ? '▲' : '▼'}
                                          </button>
                                        )}
                                        {entry.isAutoClockOut && (
                                          <span style={{
                                            display: 'inline-block',
                                            padding: '2px 8px',
                                            backgroundColor: '#ffedd5',
                                            color: '#9a3412',
                                            borderRadius: '12px',
                                            fontSize: '12px',
                                            fontWeight: 500,
                                            marginLeft: hasEdits ? '8px' : 0
                                          }}>
                                            Auto
                                          </span>
                                        )}
                                        {entry.isManualEntry && (
                                          <span style={{
                                            display: 'inline-block',
                                            padding: '2px 8px',
                                            backgroundColor: '#eff6ff',
                                            color: '#1e40af',
                                            borderRadius: '12px',
                                            fontSize: '12px',
                                            fontWeight: 500,
                                            marginLeft: (hasEdits || entry.isAutoClockOut) ? '8px' : 0
                                          }}>
                                            Manual
                                          </span>
                                        )}
                                        {hasNotes && (
                                          <button
                                            onClick={() => setExpandedNotesId(isNotesExpanded ? null : entry.id)}
                                            style={{
                                              display: 'inline-block',
                                              padding: '2px 8px',
                                              backgroundColor: isNotesExpanded ? '#065f46' : '#d1fae5',
                                              color: isNotesExpanded ? 'white' : '#065f46',
                                              borderRadius: '12px',
                                              fontSize: '12px',
                                              fontWeight: 500,
                                              border: 'none',
                                              cursor: 'pointer',
                                              marginLeft: (hasEdits || entry.isAutoClockOut || entry.isManualEntry) ? '8px' : 0
                                            }}
                                          >
                                            Notes {isNotesExpanded ? '▲' : '▼'}
                                          </button>
                                        )}
                                      </td>
                                      <td style={{ padding: '12px 16px', fontSize: '14px' }}>
                                        <button
                                          onClick={() => handleEditEntry(entry)}
                                          style={{
                                            padding: '4px 10px',
                                            borderRadius: '6px',
                                            border: '1px solid #d1d5db',
                                            backgroundColor: 'white',
                                            fontSize: '12px',
                                            color: '#374151',
                                            cursor: 'pointer'
                                          }}
                                        >
                                          Edit
                                        </button>
                                      </td>
                                    </tr>
                                    {isExpanded && (
                                      <tr style={{ borderBottom: '1px solid #e5e7eb' }}>
                                        <td colSpan={8} style={{ padding: '0 16px 12px', backgroundColor: '#fffbeb' }}>
                                          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                            {entry.edits.map((edit, idx) => (
                                              <div key={idx} style={{
                                                backgroundColor: 'white',
                                                padding: '10px 12px',
                                                borderRadius: '8px',
                                                border: '1px solid #fde68a',
                                                fontSize: '13px'
                                              }}>
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', marginBottom: edit.changes || edit.previous ? '8px' : 0 }}>
                                                  <div><strong>Edited By:</strong> {edit.editedBy}</div>
                                                  <div><strong>When:</strong> {format(new Date(edit.timestamp), 'MM/dd h:mm a')}</div>
                                                  <div><strong>Comment:</strong> {edit.comment}</div>
                                                </div>
                                                {(edit.changes?.clockIn || edit.changes?.clockOut) && (
                                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 16px', padding: '6px 8px', backgroundColor: '#fefce8', borderRadius: '6px', fontSize: '12px' }}>
                                                    {edit.changes.clockIn && (
                                                      <div>
                                                        <strong>Clock In:</strong>{' '}
                                                        {edit.previous?.clockIn ? (
                                                          <><span style={{ textDecoration: 'line-through', color: '#9ca3af' }}>{format(new Date(edit.previous.clockIn), 'h:mm a')}</span> → </>
                                                        ) : null}
                                                        <span style={{ color: '#16a34a', fontWeight: 500 }}>{format(new Date(edit.changes.clockIn), 'h:mm a')}</span>
                                                      </div>
                                                    )}
                                                    {edit.changes.clockOut && (
                                                      <div>
                                                        <strong>Clock Out:</strong>{' '}
                                                        {edit.previous?.clockOut ? (
                                                          <><span style={{ textDecoration: 'line-through', color: '#9ca3af' }}>{format(new Date(edit.previous.clockOut), 'h:mm a')}</span> → </>
                                                        ) : null}
                                                        <span style={{ color: '#16a34a', fontWeight: 500 }}>{format(new Date(edit.changes.clockOut), 'h:mm a')}</span>
                                                      </div>
                                                    )}
                                                    {edit.previous?.totalHours != null && (
                                                      <div>
                                                        <strong>Hours:</strong>{' '}
                                                        <span style={{ textDecoration: 'line-through', color: '#9ca3af' }}>{edit.previous.totalHours.toFixed(2)}</span> → <span style={{ color: '#16a34a', fontWeight: 500 }}>{entry.totalHours.toFixed(2)}</span>
                                                      </div>
                                                    )}
                                                  </div>
                                                )}
                                              </div>
                                            ))}
                                          </div>
                                        </td>
                                      </tr>
                                    )}
                                    {isNotesExpanded && (
                                      <tr style={{ borderBottom: '1px solid #e5e7eb' }}>
                                        <td colSpan={8} style={{ padding: '0 16px 12px', backgroundColor: '#f0fdf4' }}>
                                          <div style={{
                                            backgroundColor: 'white',
                                            padding: '12px 16px',
                                            borderRadius: '8px',
                                            border: '1px solid #bbf7d0',
                                            fontSize: '13px',
                                            color: '#374151'
                                          }}>
                                            <div style={{ fontSize: '11px', fontWeight: 600, color: '#065f46', textTransform: 'uppercase', marginBottom: '6px' }}>
                                              Employee Notes
                                            </div>
                                            <div style={{ whiteSpace: 'pre-wrap' }}>{entry.notes}</div>
                                          </div>
                                        </td>
                                      </tr>
                                    )}
                                  </React.Fragment>

                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                        )}

                      </div>
                    );
                  })}

                  {entries.length === 0 && !loading && (
                    <div style={{
                      ...cardStyle,
                      padding: '48px',
                      textAlign: 'center',
                      color: '#6b7280'
                    }}>
                      No time entries for this pay period yet.
                    </div>
                  )}

            </>
          )}

          {/* Billing Tab */}
          {activeTab === 'billing' && (
            <CustomerBilling
              ownerEmail={ownerEmail}
              hasResendApiKey={Boolean(settings?.hasResendApiKey)}
              currentUser={user}
              timezone={settings?.timezone}
              onError={setError}
              onSuccess={setSuccess}
            />
          )}

          {/* Students Tab */}
          {activeTab === 'students' && (
            <div style={{ ...cardStyle }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
                <h3 style={cardHeaderTitleStyle}>Student Management</h3>
                <div style={{ display: 'flex', gap: '8px' }}>
                  {['all', 'active', 'archived'].map(filter => (
                    <button
                      key={filter}
                      onClick={() => setStudentFilter(filter)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: 'none',
                        fontSize: '13px',
                        fontWeight: 500,
                        cursor: 'pointer',
                        backgroundColor: studentFilter === filter ? '#4e6b35' : '#f3f4f6',
                        color: studentFilter === filter ? 'white' : '#6b7280',
                        textTransform: 'capitalize'
                      }}
                    >
                      {filter}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="text"
                value={studentSearch}
                onChange={(e) => setStudentSearch(e.target.value)}
                placeholder="Search students..."
                aria-label="Search students"
                style={{ ...inputStyle, marginBottom: '12px' }}
              />
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {allStudents
                  .filter(s => studentFilter === 'all' ? true : studentFilter === 'active' ? s.isActive : !s.isActive)
                  .filter(s => s.name.toLowerCase().includes(studentSearch.trim().toLowerCase()))
                  .map(student => (
                    <div key={student.id} style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      padding: '12px 16px', backgroundColor: '#f9fafb', borderRadius: '8px',
                      border: '1px solid #e5e7eb'
                    }}>
                      <div>
                        {editingStudentId === student.id ? (
                          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '4px' }}>
                            <input
                              type="text"
                              value={editingStudentDraft}
                              onChange={(e) => setEditingStudentDraft(e.target.value)}
                              autoFocus
                              style={{ fontSize: '16px', padding: '4px 8px', borderRadius: '6px', border: '1px solid #d1d5db' }}
                            />
                            <button
                              onClick={() => handleSaveStudentName(student.id)}
                              style={{ fontSize: '11px', padding: '3px 8px', borderRadius: '6px', border: 'none', backgroundColor: '#4e6b35', color: 'white', cursor: 'pointer' }}
                            >
                              Save
                            </button>
                            <button
                              onClick={() => setEditingStudentId(null)}
                              style={{ fontSize: '11px', padding: '3px 8px', borderRadius: '6px', border: '1px solid #d1d5db', backgroundColor: 'white', cursor: 'pointer' }}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div
                            onClick={() => { setEditingStudentId(student.id); setEditingStudentDraft(student.name || ''); }}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                setEditingStudentId(student.id);
                                setEditingStudentDraft(student.name || '');
                              }
                            }}
                            aria-label={`Edit name, ${student.name}`}
                            style={{ fontSize: '14px', fontWeight: 600, cursor: 'pointer' }}
                          >
                            {student.name}
                          </div>
                        )}
                        <div style={{ fontSize: '12px', color: '#6b7280' }}>
                          Added {student.createdAt ? format(new Date(student.createdAt), 'MM/dd/yyyy') : 'N/A'}
                          {!student.isActive && <span style={{ color: '#dc2626', marginLeft: '8px' }}>Archived</span>}
                          {student.hasSignedWaiver && waiverFlags[student.id]?.photoVideoConsent === false && (
                            <span style={{
                              marginLeft: '8px',
                              padding: '2px 8px',
                              borderRadius: '999px',
                              backgroundColor: '#fef2f2',
                              color: '#dc2626',
                              fontSize: '11px',
                              fontWeight: 700
                            }}>
                              📷 No Photo/Video Consent
                            </span>
                          )}
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        {student.hasSignedWaiver && (
                          <>
                            <button
                              onClick={() => handleDownloadWaiver(student.id, 'liability')}
                              disabled={downloadingWaiverKey === `${student.id}:liability`}
                              style={{
                                padding: '6px 12px', borderRadius: '6px', fontSize: '12px', fontWeight: 500,
                                cursor: 'pointer', border: '1px solid #d1d5db', backgroundColor: 'white', color: '#374151'
                              }}
                            >
                              {downloadingWaiverKey === `${student.id}:liability` ? 'Opening…' : 'Download Waiver'}
                            </button>
                            <button
                              onClick={() => handleDownloadWaiver(student.id, 'photoConsent')}
                              disabled={downloadingWaiverKey === `${student.id}:photoConsent`}
                              style={{
                                padding: '6px 12px', borderRadius: '6px', fontSize: '12px', fontWeight: 500,
                                cursor: 'pointer', border: '1px solid #d1d5db', backgroundColor: 'white', color: '#374151'
                              }}
                            >
                              {downloadingWaiverKey === `${student.id}:photoConsent` ? 'Opening…' : 'Download Photo Consent'}
                            </button>
                          </>
                        )}
                        <button
                          onClick={() => student.isActive ? handleArchiveStudent(student.id, student.name) : handleReactivateStudent(student.id)}
                          style={{
                            padding: '6px 14px', borderRadius: '6px', fontSize: '13px', fontWeight: 500,
                            cursor: 'pointer', border: '1px solid',
                            borderColor: student.isActive ? '#fecaca' : '#bbf7d0',
                            backgroundColor: student.isActive ? '#fef2f2' : '#f0fdf4',
                            color: student.isActive ? '#dc2626' : '#16a34a'
                          }}
                        >
                          {student.isActive ? 'Archive' : 'Reactivate'}
                        </button>
                      </div>
                    </div>
                  ))}
                {allStudents
                  .filter(s => studentFilter === 'all' ? true : studentFilter === 'active' ? s.isActive : !s.isActive)
                  .filter(s => s.name.toLowerCase().includes(studentSearch.trim().toLowerCase())).length === 0 && (
                  <div style={{ textAlign: 'center', color: '#6b7280', padding: '24px', fontSize: '14px' }}>
                    {studentSearch.trim() ? 'No students match your search.' : `No ${studentFilter !== 'all' ? studentFilter : ''} students found.`}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Accounts Tab */}
          {activeTab === 'accounts' && (
            <div style={{ ...cardStyle }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
                <h3 style={cardHeaderTitleStyle}>Account Management</h3>
                <div style={{ display: 'flex', gap: '8px' }}>
                  {['all', 'active', 'inactive'].map(filter => (
                    <button
                      key={filter}
                      onClick={() => setAccountFilter(filter)}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '6px',
                        border: 'none',
                        fontSize: '13px',
                        fontWeight: 500,
                        cursor: 'pointer',
                        backgroundColor: accountFilter === filter ? '#4e6b35' : '#f3f4f6',
                        color: accountFilter === filter ? 'white' : '#6b7280',
                        textTransform: 'capitalize'
                      }}
                    >
                      {filter}
                    </button>
                  ))}
                </div>
              </div>
              <input
                type="text"
                value={accountSearch}
                onChange={(e) => setAccountSearch(e.target.value)}
                placeholder="Search accounts..."
                aria-label="Search accounts"
                style={{ ...inputStyle, marginBottom: '12px' }}
              />
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {allAccounts
                  .filter(a => accountFilter === 'all' ? true : accountFilter === 'active' ? a.isActive !== false : a.isActive === false)
                  .filter(a => a.name.toLowerCase().includes(accountSearch.trim().toLowerCase()))
                  .map(account => (
                    <div key={account.id} style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      padding: '12px 16px', backgroundColor: '#f9fafb', borderRadius: '8px',
                      border: '1px solid #e5e7eb'
                    }}>
                      <div>
                        {editingAccountNameId === account.id ? (
                          <div style={{ display: 'flex', gap: '6px', alignItems: 'center', marginBottom: '4px' }}>
                            <input
                              type="text"
                              value={editingAccountNameDraft}
                              onChange={(e) => setEditingAccountNameDraft(e.target.value)}
                              autoFocus
                              disabled={savingAccountNameId === account.id}
                              style={{ fontSize: '16px', padding: '4px 8px', borderRadius: '6px', border: '1px solid #d1d5db' }}
                            />
                            <button
                              onClick={() => handleSaveAccountName(account.id)}
                              disabled={savingAccountNameId === account.id}
                              style={{ fontSize: '11px', padding: '3px 8px', borderRadius: '6px', border: 'none', backgroundColor: '#4e6b35', color: 'white', cursor: savingAccountNameId === account.id ? 'default' : 'pointer' }}
                            >
                              {savingAccountNameId === account.id ? 'Saving…' : 'Save'}
                            </button>
                            <button
                              onClick={() => setEditingAccountNameId(null)}
                              disabled={savingAccountNameId === account.id}
                              style={{ fontSize: '11px', padding: '3px 8px', borderRadius: '6px', border: '1px solid #d1d5db', backgroundColor: 'white', cursor: savingAccountNameId === account.id ? 'default' : 'pointer' }}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div
                            onClick={() => { setEditingAccountNameId(account.id); setEditingAccountNameDraft(account.name || ''); }}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                setEditingAccountNameId(account.id);
                                setEditingAccountNameDraft(account.name || '');
                              }
                            }}
                            aria-label={`Edit name, ${account.name}`}
                            style={{ fontSize: '14px', fontWeight: 600, cursor: 'pointer' }}
                          >
                            {account.name}
                            {account.role === 'owner' && (
                              <span style={{ fontSize: '11px', color: '#6b7280', marginLeft: '8px', fontWeight: 400 }}>
                                (Owner)
                              </span>
                            )}
                          </div>
                        )}
                        <div style={{ fontSize: '12px', color: '#6b7280' }}>
                          Created {account.createdAt ? format(new Date(account.createdAt), 'MM/dd/yyyy') : 'N/A'}
                          {account.isActive === false && <span style={{ color: '#dc2626', marginLeft: '8px' }}>Inactive</span>}
                        </div>
                        {editingEmailId === account.id ? (
                          <div style={{ display: 'flex', gap: '6px', marginTop: '6px', alignItems: 'center' }}>
                            <input
                              type="email"
                              value={editingEmailDraft}
                              onChange={(e) => setEditingEmailDraft(e.target.value)}
                              placeholder="email@example.com"
                              autoFocus
                              style={{ fontSize: '16px', padding: '4px 8px', borderRadius: '6px', border: '1px solid #d1d5db' }}
                            />
                            <button
                              onClick={() => handleSaveAccountEmail(account.id, account.email)}
                              style={{ fontSize: '11px', padding: '3px 8px', borderRadius: '6px', border: 'none', backgroundColor: '#4e6b35', color: 'white', cursor: 'pointer' }}
                            >
                              Save
                            </button>
                            <button
                              onClick={() => setEditingEmailId(null)}
                              style={{ fontSize: '11px', padding: '3px 8px', borderRadius: '6px', border: '1px solid #d1d5db', backgroundColor: 'white', cursor: 'pointer' }}
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div
                            onClick={() => { setEditingEmailId(account.id); setEditingEmailDraft(account.email || ''); }}
                            role="button"
                            tabIndex={0}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter' || event.key === ' ') {
                                event.preventDefault();
                                setEditingEmailId(account.id);
                                setEditingEmailDraft(account.email || '');
                              }
                            }}
                            aria-label={account.email ? `Edit email, ${account.email}` : 'No email — click to add'}
                            style={{ fontSize: '12px', color: account.email ? '#374151' : '#9ca3af', marginTop: '4px', cursor: 'pointer' }}
                          >
                            {account.email || 'No email — click to add'}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', gap: '8px' }}>
                        <button
                          onClick={() => handleResetPin(account.id, account.name)}
                          style={{
                            padding: '6px 14px', borderRadius: '6px', fontSize: '13px', fontWeight: 500,
                            cursor: 'pointer', border: '1px solid #bfdbfe',
                            backgroundColor: '#eff6ff', color: '#2563eb'
                          }}
                        >
                          Reset PIN
                        </button>
                        {account.role !== 'owner' && account.isActive !== false && (
                          <button
                            onClick={() => handleToggleTutor(account.id, account.isTutor)}
                            style={{
                              padding: '6px 14px', borderRadius: '6px', fontSize: '13px', fontWeight: 500,
                              cursor: 'pointer', border: '1px solid',
                              borderColor: account.isTutor ? '#bbf7d0' : '#d1d5db',
                              backgroundColor: account.isTutor ? '#f0fdf4' : '#f9fafb',
                              color: account.isTutor ? '#16a34a' : '#6b7280'
                            }}
                          >
                            {account.isTutor ? 'Tutor ✓' : 'Make Tutor'}
                          </button>
                        )}
                        {account.id !== user.id && (
                          <button
                            onClick={() => account.isActive !== false ? handleDeactivateAccount(account.id, account.name) : handleReactivateAccount(account.id)}
                            style={{
                              padding: '6px 14px', borderRadius: '6px', fontSize: '13px', fontWeight: 500,
                              cursor: 'pointer', border: '1px solid',
                              borderColor: account.isActive !== false ? '#fecaca' : '#bbf7d0',
                              backgroundColor: account.isActive !== false ? '#fef2f2' : '#f0fdf4',
                              color: account.isActive !== false ? '#dc2626' : '#16a34a'
                            }}
                          >
                            {account.isActive !== false ? 'Deactivate' : 'Reactivate'}
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {/* Tutors Tab */}
          {activeTab === 'tutors' && (
            <AdminTutorsTab allAccounts={allAccounts} user={user} />
          )}

          {activeTab === 'rooms' && (
            <AdminRoomsTab
              user={user}
              isMobile={isMobile}
              cardStyle={cardStyle}
              inputStyle={inputStyle}
              primaryButtonStyle={primaryButtonStyle}
              secondaryButtonStyle={secondaryButtonStyle}
              timezone={settings?.timezone || 'America/New_York'}
            />
          )}

          {/* Settings Tab */}
          {activeTab === 'settings' && (
            <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
              <div style={{ padding: '16px 20px', borderBottom: '1px solid #e5e7eb' }}>
                <h3 style={cardHeaderTitleStyle}>Admin Settings</h3>
              </div>
              <form onSubmit={handleSaveSettings} style={{ padding: '20px' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                      Owner Email <span style={{ color: '#dc2626' }}>*</span>
                    </label>
                    <input
                      type="email"
                      value={ownerEmail}
                      onChange={(e) => setOwnerEmail(e.target.value)}
                      style={inputStyle}
                      placeholder="owner@example.com"
                      required
                    />
                    <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>
                      Email where pay period reports will be sent
                    </p>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                      Lead Notification Email
                    </label>
                    <input
                      type="email"
                      value={leadNotifyEmail}
                      onChange={(e) => setLeadNotifyEmail(e.target.value)}
                      style={inputStyle}
                      placeholder="owner@example.com"
                    />
                    <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>
                      Where first-session notifications are sent (defaults to Owner Email if blank)
                    </p>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                      Manage Subjects
                    </label>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
                      {tutorSubjects.map((subject) => (
                        <span
                          key={subject}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '4px 10px',
                            borderRadius: '999px',
                            backgroundColor: '#f0fdf4',
                            color: '#16a34a',
                            fontSize: '13px',
                            fontWeight: 600
                          }}
                        >
                          {subject}
                          <button
                            type="button"
                            onClick={() => setTutorSubjects((prev) => prev.filter((s) => s !== subject))}
                            style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#16a34a', fontWeight: 700, padding: 0, lineHeight: 1 }}
                            aria-label={`Remove ${subject}`}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                    <div style={{ display: 'flex', gap: '8px' }}>
                      <input
                        type="text"
                        value={newSubject}
                        onChange={(e) => setNewSubject(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key !== 'Enter') return;
                          e.preventDefault();
                          const trimmed = newSubject.trim();
                          if (trimmed && !tutorSubjects.includes(trimmed)) {
                            setTutorSubjects((prev) => [...prev, trimmed]);
                          }
                          setNewSubject('');
                        }}
                        style={inputStyle}
                        placeholder="Add a subject…"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const trimmed = newSubject.trim();
                          if (trimmed && !tutorSubjects.includes(trimmed)) {
                            setTutorSubjects((prev) => [...prev, trimmed]);
                          }
                          setNewSubject('');
                        }}
                        style={{
                          padding: '10px 16px', borderRadius: '8px', border: 'none', fontSize: '14px', fontWeight: 600,
                          cursor: 'pointer', backgroundColor: '#4e6b35', color: 'white', whiteSpace: 'nowrap'
                        }}
                      >
                        Add
                      </button>
                    </div>
                    <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>
                      Shared by tutor availability and the Client Intake subject dropdown
                    </p>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                      Resend API Key {settings?.hasResendApiKey && <span style={{ color: '#16a34a', fontWeight: 400 }}>(configured)</span>}
                    </label>
                    <input
                      type="password"
                      value={resendApiKey}
                      onChange={(e) => setResendApiKey(e.target.value)}
                      style={inputStyle}
                      placeholder={settings?.hasResendApiKey ? 'Leave blank to keep current key' : 're_...'}
                    />
                    <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>
                      Get your API key from resend.com/api-keys
                    </p>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                      QuickBooks Client ID {settings?.hasQuickbooksCredentials && <span style={{ color: '#16a34a', fontWeight: 400 }}>(configured)</span>}
                    </label>
                    <input
                      type="password"
                      value={quickbooksClientId}
                      onChange={(e) => setQuickbooksClientId(e.target.value)}
                      style={inputStyle}
                      placeholder={settings?.hasQuickbooksCredentials ? 'Leave blank to keep current' : 'Client ID from the Intuit Developer dashboard'}
                    />
                    <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px', marginTop: '10px' }}>
                      QuickBooks Client Secret
                    </label>
                    <input
                      type="password"
                      value={quickbooksClientSecret}
                      onChange={(e) => setQuickbooksClientSecret(e.target.value)}
                      style={inputStyle}
                      placeholder={settings?.hasQuickbooksCredentials ? 'Leave blank to keep current' : 'Client Secret from the Intuit Developer dashboard'}
                    />
                    <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px', marginBottom: '10px' }}>
                      Get these from developer.intuit.com under your app's Keys and credentials. Save settings
                      after entering both, then use the button below to connect.
                    </p>
                    <button
                      type="button"
                      onClick={handleConnectQuickbooks}
                      disabled={connectingQuickbooks || !settings?.hasQuickbooksCredentials}
                      style={{ ...secondaryButtonStyle, opacity: (connectingQuickbooks || !settings?.hasQuickbooksCredentials) ? 0.6 : 1 }}
                    >
                      {settings?.hasQuickbooksConnection ? 'Reconnect to QuickBooks' : 'Connect to QuickBooks'}
                      {settings?.hasQuickbooksConnection && <span style={{ color: '#16a34a', fontWeight: 400 }}> (connected)</span>}
                    </button>

                    {settings?.hasQuickbooksConnection && (
                      <>
                        <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '14px', marginBottom: '6px' }}>
                          One-time step: families already scheduled before this feature existed were never
                          automatically asked for a payment method. Run this once to ask any of them who
                          haven't already been asked, declined, or completed one — safe to run more than once.
                        </p>
                        <button
                          type="button"
                          onClick={handleBackfillPaymentRequests}
                          disabled={backfillingPaymentRequests}
                          style={{ ...secondaryButtonStyle, opacity: backfillingPaymentRequests ? 0.6 : 1 }}
                        >
                          {backfillingPaymentRequests ? 'Sending…' : 'Ask Existing Scheduled Families for a Payment Method'}
                        </button>
                      </>
                    )}
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                      Pay Period Length
                    </label>
                    <select
                      value={payPeriodLengthDays}
                      onChange={(e) => setPayPeriodLengthDays(Number(e.target.value))}
                      style={inputStyle}
                    >
                      <option value={7}>Weekly (7 days)</option>
                      <option value={14}>Bi-weekly (14 days)</option>
                      <option value={30}>Monthly</option>
                    </select>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                      Pay Period Reference Date
                    </label>
                    <input
                      type="date"
                      value={payPeriodStartDate}
                      onChange={(e) => setPayPeriodStartDate(e.target.value)}
                      style={inputStyle}
                    />
                    <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>
                      Pick a Sunday — pay periods run every 2 weeks starting on Sunday. All other periods are calculated from this date.
                    </p>
                  </div>

                  {/* Live preview of calculated pay periods */}
                  {payPeriodStartDate && (
                    <div style={{
                      padding: '14px 16px',
                      backgroundColor: '#f0fdf4',
                      border: '1px solid #bbf7d0',
                      borderRadius: '8px'
                    }}>
                      <div style={{ fontSize: '13px', fontWeight: 600, color: '#166534', marginBottom: '10px' }}>
                        Preview — Upcoming Pay Periods
                      </div>
                      {(() => {
                        try {
                          const current = getCurrentPayPeriod(payPeriodStartDate, payPeriodLengthDays, settings?.timezone);
                          const len = payPeriodLengthDays || 14;
                          const stepForward = (d) => len === 7 ? addWeeks(d, 1) : len === 14 ? addWeeks(d, 2) : addMonths(d, 1);
                          const periods = [{ start: current.start, end: current.end, label: 'Current' }];
                          let nextStart = current.end;
                          for (let i = 0; i < 3; i++) {
                            const nextEnd = stepForward(nextStart);
                            periods.push({ start: new Date(nextStart), end: new Date(nextEnd) });
                            nextStart = nextEnd;
                          }
                          return periods.map((p, i) => (
                            <div key={i} style={{
                              fontSize: '13px',
                              color: '#374151',
                              padding: '4px 0',
                              display: 'flex',
                              alignItems: 'center',
                              gap: '8px'
                            }}>
                              <span style={{ fontWeight: 500 }}>
                                {format(p.start, 'MMM d, yyyy')} — {format(addDays(p.end, -1), 'MMM d, yyyy')}
                              </span>
                              {p.label && (
                                <span style={{
                                  fontSize: '10px', fontWeight: 600,
                                  padding: '1px 6px', backgroundColor: '#4e6b35', color: 'white',
                                  borderRadius: '8px'
                                }}>
                                  {p.label}
                                </span>
                              )}
                            </div>
                          ));
                        } catch {
                          return <div style={{ fontSize: '13px', color: '#dc2626' }}>Invalid date</div>;
                        }
                      })()}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: '12px', marginTop: '24px' }}>
                  <button
                    type="button"
                    onClick={handleCancelSettings}
                    style={{ ...secondaryButtonStyle, flex: 1 }}
                  >
                    Cancel
                  </button>
                  <button type="submit" style={{ ...primaryButtonStyle, flex: 1 }}>
                    Save Settings
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Edit Time Entry Modal */}
      <Modal
        isOpen={!!editingEntry}
        onClose={handleCloseEditEntry}
        title="Edit Time Entry"
        size="md"
      >
        {editingEntry && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div style={{
              padding: '12px 16px',
              backgroundColor: '#f9fafb',
              borderRadius: '8px',
              border: '1px solid #e5e7eb',
              fontSize: '14px'
            }}>
              <strong>{editingEntry.employeeName}</strong> — <span style={{ textTransform: 'capitalize' }}>{editingEntry.type}</span>
              {editingEntry.studentName && ` with ${editingEntry.studentName}`}
              {' '}on {format(new Date(editingEntry.clockIn), 'MM/dd/yyyy')}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ display: 'flex', gap: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                    Clock In Date
                  </label>
                  <input
                    type="date"
                    value={editClockInDate}
                    onChange={(e) => setEditClockInDate(e.target.value)}
                    style={inputStyle}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                    Clock In Time
                  </label>
                  <input
                    type="time"
                    value={editClockIn}
                    onChange={(e) => setEditClockIn(e.target.value)}
                    style={inputStyle}
                  />
                </div>
              </div>
              <div style={{ display: 'flex', gap: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                    Clock Out Date
                  </label>
                  <input
                    type="date"
                    value={editClockOutDate}
                    onChange={(e) => setEditClockOutDate(e.target.value)}
                    style={inputStyle}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                    Clock Out Time
                  </label>
                  <input
                    type="time"
                    value={editClockOut}
                    onChange={(e) => setEditClockOut(e.target.value)}
                    style={inputStyle}
                  />
                </div>
              </div>
              {!editClockOut && (
                <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '-4px' }}>
                  Leave clock out empty if still clocked in
                </p>
              )}
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                Reason for Edit <span style={{ color: '#dc2626' }}>*</span>
              </label>
              <textarea
                value={editComment}
                onChange={(e) => setEditComment(e.target.value)}
                placeholder="e.g. Employee forgot to clock in, adjusting start time"
                rows="3"
                style={{ ...inputStyle, resize: 'none' }}
              />
            </div>

            <div style={{ display: 'flex', gap: '12px' }}>
              <button
                onClick={handleCloseEditEntry}
                style={{ ...secondaryButtonStyle, flex: 1 }}
              >
                Cancel
              </button>
              <button
                onClick={handleSaveEdit}
                disabled={loading || !editComment.trim()}
                style={{
                  ...primaryButtonStyle,
                  flex: 1,
                  opacity: (loading || !editComment.trim()) ? 0.6 : 1
                }}
              >
                Save Changes
              </button>
            </div>

            <div style={{ borderTop: '1px solid #e5e7eb', paddingTop: '16px', marginTop: '4px' }}>
              <button
                onClick={() => handleDeleteEntry(editingEntry)}
                disabled={loading}
                style={{
                  width: '100%',
                  padding: '10px',
                  borderRadius: '8px',
                  border: '1px solid #fca5a5',
                  backgroundColor: '#fef2f2',
                  fontSize: '13px',
                  fontWeight: 600,
                  color: '#991b1b',
                  cursor: 'pointer',
                  opacity: loading ? 0.6 : 1
                }}
              >
                Delete This Entry
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Add Manual Entry Modal */}
      <Modal
        isOpen={showAddEntryModal}
        onClose={handleCloseAddEntryModal}
        title="Add Manual Time Entry"
        size="lg"
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div style={{
            padding: '12px 16px',
            backgroundColor: '#eff6ff',
            border: '1px solid #bfdbfe',
            borderRadius: '8px',
            fontSize: '13px',
            color: '#1e40af'
          }}>
            Use this form to add hours that were not tracked through the normal clock in/out process.
            This entry will be marked as manually created for audit purposes.
          </div>

          {/* Employee Select */}
          <div>
            <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
              Employee <span style={{ color: '#dc2626' }}>*</span>
            </label>
            <select
              value={addEntryForm.employeeId}
              onChange={(e) => handleAddEntryFormChange('employeeId', e.target.value)}
              style={inputStyle}
            >
              <option value="">Select an employee...</option>
              {employees.filter(e => e.isActive !== false).map(emp => (
                <option key={emp.id} value={emp.id}>{emp.name}</option>
              ))}
            </select>
          </div>

          {/* Type Select */}
          <div>
            <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
              Type <span style={{ color: '#dc2626' }}>*</span>
            </label>
            <select
              value={addEntryForm.type}
              onChange={(e) => handleAddEntryFormChange('type', e.target.value)}
              style={inputStyle}
            >
              <option value="tutoring">Tutoring</option>
              <option value="teaching">Teaching</option>
              <option value="admin">Admin</option>
            </select>
          </div>

          {/* Student Select (shown only when type is tutoring) */}
          {addEntryForm.type === 'tutoring' && (
            <div>
              <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                Student <span style={{ color: '#dc2626' }}>*</span>
              </label>
              <select
                value={addEntryForm.studentId}
                onChange={(e) => handleAddEntryFormChange('studentId', e.target.value)}
                style={inputStyle}
              >
                <option value="">Select a student...</option>
                {activeStudents.map(student => (
                  <option key={student.id} value={student.id}>{student.name}</option>
                ))}
              </select>
            </div>
          )}

          {/* Date */}
          <div>
            <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
              Date <span style={{ color: '#dc2626' }}>*</span>
            </label>
            <input
              type="date"
              value={addEntryForm.date}
              max={format(new Date(), 'yyyy-MM-dd')}
              onChange={(e) => handleAddEntryFormChange('date', e.target.value)}
              style={inputStyle}
            />
          </div>

          {/* Clock In / Clock Out side-by-side */}
          <div style={{ display: 'flex', gap: '16px' }}>
            <div style={{ flex: 1 }}>
              <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                Clock In Time <span style={{ color: '#dc2626' }}>*</span>
              </label>
              <input
                type="time"
                value={addEntryForm.clockIn}
                onChange={(e) => handleAddEntryFormChange('clockIn', e.target.value)}
                style={inputStyle}
              />
            </div>
            <div style={{ flex: 1 }}>
              <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                Clock Out Time <span style={{ color: '#dc2626' }}>*</span>
              </label>
              <input
                type="time"
                value={addEntryForm.clockOut}
                onChange={(e) => handleAddEntryFormChange('clockOut', e.target.value)}
                style={inputStyle}
              />
            </div>
          </div>

          {/* Calculated hours preview */}
          {addEntryForm.clockIn && addEntryForm.clockOut && (
            <div style={{
              padding: '10px 16px',
              backgroundColor: '#f9fafb',
              borderRadius: '8px',
              border: '1px solid #e5e7eb',
              fontSize: '14px',
              color: '#374151'
            }}>
              <strong>Estimated hours:</strong> {(() => {
                const [inH, inM] = addEntryForm.clockIn.split(':').map(Number);
                const [outH, outM] = addEntryForm.clockOut.split(':').map(Number);
                let diff = (outH * 60 + outM) - (inH * 60 + inM);
                if (diff <= 0) diff += 24 * 60;
                const hours = diff / 60;
                return (Math.round(hours * 4) / 4).toFixed(2);
              })()}
              <span style={{ fontSize: '12px', color: '#6b7280', marginLeft: '8px' }}>
                (rounded to nearest 15 min)
              </span>
            </div>
          )}

          {/* Notes */}
          <div>
            <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
              Notes
            </label>
            <textarea
              value={addEntryForm.notes}
              onChange={(e) => handleAddEntryFormChange('notes', e.target.value)}
              placeholder="e.g. Session not tracked due to system issue"
              rows="3"
              style={{ ...inputStyle, resize: 'none' }}
            />
          </div>

          {/* Action Buttons */}
          <div style={{ display: 'flex', gap: '12px' }}>
            <button
              onClick={handleCloseAddEntryModal}
              style={{ ...secondaryButtonStyle, flex: 1 }}
            >
              Cancel
            </button>
            <button
              onClick={handleCreateManualEntry}
              disabled={loading || !addEntryForm.employeeId || !addEntryForm.date || !addEntryForm.clockIn || !addEntryForm.clockOut}
              style={{
                ...primaryButtonStyle,
                flex: 1,
                opacity: (loading || !addEntryForm.employeeId || !addEntryForm.date || !addEntryForm.clockIn || !addEntryForm.clockOut) ? 0.6 : 1
              }}
            >
              {loading ? 'Creating...' : 'Create Entry'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

export default AdminPanel;
