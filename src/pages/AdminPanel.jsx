import { useState, useEffect } from 'react';
import { format } from 'date-fns';
import Modal from '../components/Modal';
import CustomerBilling from '../components/CustomerBilling';
import KairosLogo from '../components/KairosLogo';
import {
  getCurrentPayPeriodEntries,
  getCurrentPayPeriod,
  editTimeEntry
} from '../services/timeEntriesService';
import { getSettings, updateSettings } from '../services/settingsService';
import {
  generatePayPeriodReport,
  generateCSV,
  downloadCSV
} from '../services/emailService';
import { sendPayPeriodEmailResend } from '../services/resendService';
import { getAllRates, updateEmployeeRates, calculatePay } from '../services/ratesService';
import { getAllStudents, archiveStudent, reactivateStudent } from '../services/studentsService';
import { getAllAccounts, deactivateAccount, reactivateAccount } from '../services/authService';
import { collection, getDocs } from 'firebase/firestore';
import { db } from '../firebase/config';

const AdminPanel = ({ user, onBack }) => {
  const [entries, setEntries] = useState([]);
  const [settings, setSettings] = useState(null);
  const [loading, setLoading] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [activeTab, setActiveTab] = useState('payroll');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [resendApiKey, setResendApiKey] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [employees, setEmployees] = useState([]);
  const [rates, setRates] = useState({});
  const [editingRates, setEditingRates] = useState({});
  const [editingEntry, setEditingEntry] = useState(null);
  const [editClockIn, setEditClockIn] = useState('');
  const [editClockOut, setEditClockOut] = useState('');
  const [editComment, setEditComment] = useState('');
  const [now, setNow] = useState(new Date());

  const [payPeriodStartDate, setPayPeriodStartDate] = useState('');
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);

  // Student management state
  const [allStudents, setAllStudents] = useState([]);
  const [studentFilter, setStudentFilter] = useState('all');

  // Account management state
  const [allAccounts, setAllAccounts] = useState([]);
  const [accountFilter, setAccountFilter] = useState('all');

  const isMobile = windowWidth <= 768;

  const payPeriod = getCurrentPayPeriod(settings?.payPeriodStartDate || null);

  useEffect(() => {
    const handleResize = () => setWindowWidth(window.innerWidth);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    loadSettings();
    loadEmployeesAndRates();
    loadAllStudents();
    loadAllAccounts();
  }, []);

  useEffect(() => {
    loadEntries();
  }, [settings?.payPeriodStartDate]);

  const loadEntries = async () => {
    setLoading(true);
    try {
      const data = await getCurrentPayPeriodEntries(settings?.payPeriodStartDate || null);
      setEntries(data.filter(entry => entry.clockOut && entry.totalHours > 0));
    } catch (err) {
      setError('Failed to load entries');
    } finally {
      setLoading(false);
    }
  };

  const loadSettings = async () => {
    try {
      const data = await getSettings();
      setSettings(data);
      setOwnerEmail(data.ownerEmail || '');
      setResendApiKey(data.resendApiKey || '');
      setPayPeriodStartDate(data.payPeriodStartDate || '2025-01-25');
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
      setRates(ratesData);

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
    } catch (err) {
      console.error('Failed to load employees and rates:', err);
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
      for (const [employeeId, empRates] of Object.entries(editingRates)) {
        await updateEmployeeRates(employeeId, empRates.tutoringRate, empRates.teachingRate, empRates.adminRate);
      }
      await loadEmployeesAndRates();
      setSuccess('Rates updated successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError('Failed to save rates');
    } finally {
      setLoading(false);
    }
  };

  // Student management
  const loadAllStudents = async () => {
    try {
      const students = await getAllStudents();
      setAllStudents(students);
    } catch (err) {
      console.error('Failed to load students:', err);
    }
  };

  const handleArchiveStudent = async (studentId) => {
    try {
      await archiveStudent(studentId);
      await loadAllStudents();
      setSuccess('Student archived successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError('Failed to archive student');
    }
  };

  const handleReactivateStudent = async (studentId) => {
    try {
      await reactivateStudent(studentId);
      await loadAllStudents();
      setSuccess('Student reactivated successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError('Failed to reactivate student');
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

  const handleDeactivateAccount = async (accountId) => {
    if (accountId === user.id) {
      setError('You cannot deactivate your own account');
      setTimeout(() => setError(''), 3000);
      return;
    }
    try {
      await deactivateAccount(accountId);
      await loadAllAccounts();
      setSuccess('Account deactivated successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError('Failed to deactivate account');
    }
  };

  const handleReactivateAccount = async (accountId) => {
    try {
      await reactivateAccount(accountId);
      await loadAllAccounts();
      setSuccess('Account reactivated successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError('Failed to reactivate account');
    }
  };

  const handleEditEntry = (entry) => {
    setEditingEntry(entry);
    // Format times for time input (HH:MM)
    const clockIn = new Date(entry.clockIn);
    setEditClockIn(format(clockIn, 'HH:mm'));
    if (entry.clockOut) {
      const clockOut = new Date(entry.clockOut);
      setEditClockOut(format(clockOut, 'HH:mm'));
    } else {
      setEditClockOut('');
    }
    setEditComment('');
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
      if (editClockIn) {
        // Preserve original date, only change time
        const originalClockIn = new Date(editingEntry.clockIn);
        const [hours, minutes] = editClockIn.split(':').map(Number);
        originalClockIn.setHours(hours, minutes, 0, 0);
        updates.clockIn = originalClockIn.toISOString();
      }
      if (editClockOut) {
        // Use clockOut date if it exists, otherwise use clockIn date
        const originalClockOut = editingEntry.clockOut
          ? new Date(editingEntry.clockOut)
          : new Date(editingEntry.clockIn);
        const [hours, minutes] = editClockOut.split(':').map(Number);
        originalClockOut.setHours(hours, minutes, 0, 0);
        updates.clockOut = originalClockOut.toISOString();
      }

      await editTimeEntry(editingEntry.id, updates, true, editComment, user.name);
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

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    try {
      const newSettings = {
        ...settings,
        ownerEmail,
        resendApiKey,
        payPeriodType: 'biweekly',
        payPeriodStartDate
      };
      await updateSettings(newSettings);
      setSettings(newSettings);
      setShowSettingsModal(false);
      setSuccess('Settings saved successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError('Failed to save settings');
    }
  };

  const handleSendEmail = async () => {
    if (!ownerEmail) {
      setError('Please set owner email in settings first');
      setShowSettingsModal(true);
      return;
    }

    if (!resendApiKey) {
      setError('Please set Resend API key in settings first');
      setShowSettingsModal(true);
      return;
    }

    setLoading(true);
    setError('');

    try {
      const employeeData = generatePayPeriodReport(entries, payPeriod);
      await sendPayPeriodEmailResend(ownerEmail, employeeData, payPeriod, resendApiKey);
      setSuccess('Email sent successfully!');
      setTimeout(() => setSuccess(''), 5000);
    } catch (err) {
      setError(err.message || 'Failed to send email');
    } finally {
      setLoading(false);
    }
  };

  const handleExportCSV = () => {
    const csv = generateCSV(entries);
    const filename = `timesheet_${format(payPeriod.start, 'yyyy-MM-dd')}_to_${format(payPeriod.end, 'yyyy-MM-dd')}.csv`;
    downloadCSV(csv, filename);
    setSuccess('CSV exported successfully!');
    setTimeout(() => setSuccess(''), 3000);
  };

  // Calculate summary statistics
  const summary = {
    totalHours: 0,
    tutoringHours: 0,
    teachingHours: 0,
    adminHours: 0,
    totalEntries: entries.length,
    totalEdits: 0,
    totalPay: 0
  };

  entries.forEach(entry => {
    summary.totalHours += entry.totalHours || 0;
    if (entry.type === 'tutoring') {
      summary.tutoringHours += entry.totalHours || 0;
    } else if (entry.type === 'admin') {
      summary.adminHours += entry.totalHours || 0;
    } else {
      summary.teachingHours += entry.totalHours || 0;
    }
    summary.totalEdits += (entry.edits || []).length;
  });

  const payCalculation = calculatePay(entries, rates);
  summary.totalPay = payCalculation.totalPay;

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

  const cardStyle = {
    backgroundColor: 'white',
    borderRadius: '12px',
    padding: '20px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
  };

  const inputStyle = {
    width: '100%',
    padding: '12px 16px',
    border: '1px solid #d1d5db',
    borderRadius: '8px',
    fontSize: '14px',
    boxSizing: 'border-box'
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
                {format(payPeriod.start, 'MMM d')} - {format(payPeriod.end, 'MMM d')}
              </div>
            </div>
          </div>

          <div>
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
              {format(payPeriod.start, 'MMM d')} - {format(payPeriod.end, 'MMM d')}
            </div>
          </div>
          <button
            onClick={() => setShowSettingsModal(true)}
            style={{
              background: 'none',
              border: 'none',
              color: 'white',
              cursor: 'pointer',
              padding: '4px'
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
          padding: isMobile ? '12px 16px' : '16px 32px',
          display: 'flex',
          flexDirection: isMobile ? 'column' : 'row',
          justifyContent: 'space-between',
          alignItems: isMobile ? 'stretch' : 'center',
          gap: isMobile ? '10px' : '0'
        }}>
          <div style={{ display: 'flex', gap: '6px', overflowX: 'auto', flexShrink: 0 }}>
            {['payroll', 'rates', 'billing', 'students', 'accounts'].map(tab => {
              const labels = { payroll: isMobile ? 'Hours' : 'Manage Employee Hours', rates: 'Rates', billing: 'Billing', students: 'Students', accounts: 'Accounts' };
              return (
                <button
                  key={tab}
                  onClick={() => setActiveTab(tab)}
                  style={{
                    padding: isMobile ? '8px 14px' : '10px 20px',
                    borderRadius: '8px',
                    border: 'none',
                    fontSize: isMobile ? '13px' : '14px',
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
          <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
            <button
              onClick={handleSendEmail}
              disabled={loading}
              style={{
                ...primaryButtonStyle,
                padding: isMobile ? '8px 12px' : '12px 24px',
                fontSize: isMobile ? '12px' : '14px',
                opacity: loading ? 0.6 : 1,
                flex: isMobile ? 1 : 'none'
              }}
            >
              {isMobile ? 'Email' : 'Send Email Report'}
            </button>
            <button onClick={handleExportCSV} style={{
              ...secondaryButtonStyle,
              padding: isMobile ? '8px 12px' : '12px 24px',
              fontSize: isMobile ? '12px' : '14px',
              flex: isMobile ? 1 : 'none'
            }}>
              CSV
            </button>
            {!isMobile && (
              <button onClick={() => setShowSettingsModal(true)} style={{
                ...secondaryButtonStyle,
                padding: '10px 12px'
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
          {error && (
            <div style={{
              marginBottom: '20px',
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

          {success && (
            <div style={{
              marginBottom: '20px',
              padding: '12px 16px',
              backgroundColor: '#f0fdf4',
              border: '1px solid #bbf7d0',
              borderRadius: '8px',
              color: '#16a34a',
              fontSize: '14px'
            }}>
              {success}
            </div>
          )}

          {/* Rates Tab */}
          {activeTab === 'rates' && (
            <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '16px 20px', borderBottom: '1px solid #e5e7eb' }}>
                <h3 style={{ fontSize: '16px', fontWeight: 600, margin: 0 }}>Employee Hourly Rates</h3>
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
                                style={{ ...inputStyle, padding: '10px 10px 10px 24px', fontSize: '15px', width: '100%', boxSizing: 'border-box' }}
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
                                    fontSize: '15px',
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
                      The following employees were automatically clocked out after 8 hours and need review:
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

              {/* Summary Cards */}
                  <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(3, 1fr)', gap: isMobile ? '10px' : '16px', marginBottom: '24px' }}>
                    <div style={cardStyle}>
                      <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Total Hours</div>
                      <div style={{ fontSize: '28px', fontWeight: 700, color: '#4e6b35' }}>
                        {summary.totalHours.toFixed(2)}
                      </div>
                    </div>
                    <div style={cardStyle}>
                      <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Tutoring</div>
                      <div style={{ fontSize: '28px', fontWeight: 700, color: '#059669' }}>
                        {summary.tutoringHours.toFixed(2)}
                      </div>
                    </div>
                    <div style={cardStyle}>
                      <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Teaching</div>
                      <div style={{ fontSize: '28px', fontWeight: 700, color: '#7c3aed' }}>
                        {summary.teachingHours.toFixed(2)}
                      </div>
                    </div>
                    <div style={cardStyle}>
                      <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Admin</div>
                      <div style={{ fontSize: '28px', fontWeight: 700, color: '#4b5563' }}>
                        {summary.adminHours.toFixed(2)}
                      </div>
                    </div>
                    <div style={cardStyle}>
                      <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Entries</div>
                      <div style={{ fontSize: '28px', fontWeight: 700, color: '#374151' }}>
                        {summary.totalEntries}
                      </div>
                    </div>
                    <div style={cardStyle}>
                      <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Total Pay</div>
                      <div style={{ fontSize: '28px', fontWeight: 700, color: '#16a34a' }}>
                        ${summary.totalPay.toFixed(2)}
                      </div>
                    </div>
                  </div>

                  {/* Employee Tables */}
                  {Object.entries(employeeGroups).map(([employeeId, group]) => {
                    const employeeTotalHours = group.entries.reduce(
                      (sum, entry) => sum + (entry.totalHours || 0),
                      0
                    );

                    return (
                      <div key={employeeId} style={{ ...cardStyle, marginBottom: '20px', padding: 0, overflow: 'hidden' }}>
                        <div style={{
                          backgroundColor: '#4e6b35',
                          color: 'white',
                          padding: '16px 24px'
                        }}>
                          <h2 style={{ fontSize: '18px', fontWeight: 600, margin: 0 }}>{group.name}</h2>
                          <p style={{ fontSize: '14px', opacity: 0.8, margin: '4px 0 0' }}>
                            {employeeTotalHours.toFixed(2)} hours ({group.entries.length} entries)
                          </p>
                        </div>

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
                                const clockInDate = new Date(entry.clockIn);
                                const clockOutDate = entry.clockOut ? new Date(entry.clockOut) : null;

                                return (
                                  <tr key={entry.id} style={{
                                    borderBottom: '1px solid #e5e7eb',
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
                                        <span style={{
                                          display: 'inline-block',
                                          padding: '2px 8px',
                                          backgroundColor: '#fef3c7',
                                          color: '#92400e',
                                          borderRadius: '12px',
                                          fontSize: '12px',
                                          fontWeight: 500
                                        }}>
                                          Edited ({entry.edits.length})
                                        </span>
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
                                );
                              })}
                            </tbody>
                          </table>
                        </div>

                        {/* Show edits if any */}
                        {group.entries.some(e => e.edits && e.edits.length > 0) && (
                          <div style={{ padding: '16px 24px', backgroundColor: '#fffbeb', borderTop: '1px solid #fde68a' }}>
                            <h3 style={{ fontSize: '14px', fontWeight: 600, color: '#92400e', marginBottom: '12px' }}>
                              Edit History
                            </h3>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                              {group.entries
                                .filter(e => e.edits && e.edits.length > 0)
                                .map(entry =>
                                  entry.edits.map((edit, idx) => (
                                    <div key={`${entry.id}-${idx}`} style={{
                                      backgroundColor: 'white',
                                      padding: '12px',
                                      borderRadius: '8px',
                                      border: '1px solid #fde68a',
                                      fontSize: '13px'
                                    }}>
                                      <div style={{ display: 'grid', gridTemplateColumns: isMobile ? 'repeat(2, 1fr)' : 'repeat(4, 1fr)', gap: '8px' }}>
                                        <div><strong>Date:</strong> {format(new Date(entry.clockIn), 'MM/dd/yyyy')}</div>
                                        <div><strong>Type:</strong> <span style={{ textTransform: 'capitalize' }}>{entry.type}</span></div>
                                        <div><strong>Edited By:</strong> {edit.editedBy}</div>
                                        <div><strong>When:</strong> {format(new Date(edit.timestamp), 'MM/dd h:mm a')}</div>
                                      </div>
                                      <div style={{ marginTop: '8px' }}><strong>Comment:</strong> {edit.comment}</div>
                                    </div>
                                  ))
                                )}
                            </div>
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
              resendApiKey={resendApiKey}
              onError={setError}
              onSuccess={setSuccess}
            />
          )}

          {/* Students Tab */}
          {activeTab === 'students' && (
            <div style={{ ...cardStyle }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
                <h3 style={{ fontSize: '16px', fontWeight: 600, margin: 0 }}>Student Management</h3>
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
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {allStudents
                  .filter(s => studentFilter === 'all' ? true : studentFilter === 'active' ? s.isActive : !s.isActive)
                  .map(student => (
                    <div key={student.id} style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      padding: '12px 16px', backgroundColor: '#f9fafb', borderRadius: '8px',
                      border: '1px solid #e5e7eb'
                    }}>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: 600 }}>{student.name}</div>
                        <div style={{ fontSize: '12px', color: '#6b7280' }}>
                          Added {student.createdAt ? format(new Date(student.createdAt), 'MM/dd/yyyy') : 'N/A'}
                          {!student.isActive && <span style={{ color: '#dc2626', marginLeft: '8px' }}>Archived</span>}
                        </div>
                      </div>
                      <button
                        onClick={() => student.isActive ? handleArchiveStudent(student.id) : handleReactivateStudent(student.id)}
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
                  ))}
                {allStudents.filter(s => studentFilter === 'all' ? true : studentFilter === 'active' ? s.isActive : !s.isActive).length === 0 && (
                  <div style={{ textAlign: 'center', color: '#6b7280', padding: '24px', fontSize: '14px' }}>
                    No {studentFilter !== 'all' ? studentFilter : ''} students found.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Accounts Tab */}
          {activeTab === 'accounts' && (
            <div style={{ ...cardStyle }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
                <h3 style={{ fontSize: '16px', fontWeight: 600, margin: 0 }}>Account Management</h3>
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
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {allAccounts
                  .filter(a => accountFilter === 'all' ? true : accountFilter === 'active' ? a.isActive !== false : a.isActive === false)
                  .map(account => (
                    <div key={account.id} style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      padding: '12px 16px', backgroundColor: '#f9fafb', borderRadius: '8px',
                      border: '1px solid #e5e7eb'
                    }}>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: 600 }}>
                          {account.name}
                          {account.role === 'owner' && (
                            <span style={{ fontSize: '11px', color: '#6b7280', marginLeft: '8px', fontWeight: 400 }}>
                              (Owner)
                            </span>
                          )}
                        </div>
                        <div style={{ fontSize: '12px', color: '#6b7280' }}>
                          Created {account.createdAt ? format(new Date(account.createdAt), 'MM/dd/yyyy') : 'N/A'}
                          {account.isActive === false && <span style={{ color: '#dc2626', marginLeft: '8px' }}>Inactive</span>}
                        </div>
                      </div>
                      {account.id !== user.id && (
                        <button
                          onClick={() => account.isActive !== false ? handleDeactivateAccount(account.id) : handleReactivateAccount(account.id)}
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
                  ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Settings Modal */}
      <Modal
        isOpen={showSettingsModal}
        onClose={() => setShowSettingsModal(false)}
        title="Admin Settings"
        size="md"
      >
        <form onSubmit={handleSaveSettings}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
            <div>
              <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                Owner Email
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
                Resend API Key
              </label>
              <input
                type="password"
                value={resendApiKey}
                onChange={(e) => setResendApiKey(e.target.value)}
                style={inputStyle}
                placeholder="re_..."
                required
              />
              <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>
                Get your API key from resend.com/api-keys
              </p>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>
                Pay Period Start Date
              </label>
              <input
                type="date"
                value={payPeriodStartDate}
                onChange={(e) => setPayPeriodStartDate(e.target.value)}
                style={inputStyle}
              />
              <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>
                Enter the start date of any pay period (bi-weekly cycles are calculated from this date)
              </p>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '12px', marginTop: '24px' }}>
            <button
              type="button"
              onClick={() => setShowSettingsModal(false)}
              style={{ ...secondaryButtonStyle, flex: 1 }}
            >
              Cancel
            </button>
            <button type="submit" style={{ ...primaryButtonStyle, flex: 1 }}>
              Save Settings
            </button>
          </div>
        </form>
      </Modal>

      {/* Edit Time Entry Modal */}
      <Modal
        isOpen={!!editingEntry}
        onClose={() => setEditingEntry(null)}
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

            <div style={{ display: 'flex', gap: '16px' }}>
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
                {!editClockOut && (
                  <p style={{ fontSize: '12px', color: '#6b7280', marginTop: '4px' }}>
                    Leave empty if still clocked in
                  </p>
                )}
              </div>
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
                onClick={() => setEditingEntry(null)}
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
          </div>
        )}
      </Modal>
    </div>
  );
};

export default AdminPanel;
