import { useState, useEffect } from 'react';
import { format } from 'date-fns';
import Modal from '../components/Modal';
import CustomerBilling from '../components/CustomerBilling';
import KairosLogo from '../components/KairosLogo';
import {
  getCurrentPayPeriodEntries,
  getAllEntries,
  getCurrentPayPeriod
} from '../services/timeEntriesService';
import { getSettings, updateSettings } from '../services/settingsService';
import {
  generatePayPeriodReport,
  generateCSV,
  downloadCSV
} from '../services/emailService';
import { sendPayPeriodEmailResend } from '../services/resendService';
import { getAllRates, updateEmployeeRates, calculatePay } from '../services/ratesService';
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
  const [showRates, setShowRates] = useState(false);
  const [now, setNow] = useState(new Date());

  const payPeriod = getCurrentPayPeriod();

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    loadEntries();
    loadSettings();
    loadEmployeesAndRates();
  }, []);

  const loadEntries = async () => {
    setLoading(true);
    try {
      const data = await getCurrentPayPeriodEntries();
      setEntries(data);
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
        const empRate = ratesData[emp.id] || { tutoringRate: 0, teachingRate: 0 };
        editing[emp.id] = {
          tutoringRate: empRate.tutoringRate || 0,
          teachingRate: empRate.teachingRate || 0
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
        await updateEmployeeRates(employeeId, empRates.tutoringRate, empRates.teachingRate);
      }
      await loadEmployeesAndRates();
      setShowRates(false);
      setSuccess('Rates updated successfully!');
      setTimeout(() => setSuccess(''), 3000);
    } catch (err) {
      setError('Failed to save rates');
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
        payPeriodType: 'biweekly'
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
    totalEntries: entries.length,
    totalEdits: 0,
    totalPay: 0
  };

  entries.forEach(entry => {
    summary.totalHours += entry.totalHours || 0;
    if (entry.type === 'tutoring') {
      summary.tutoringHours += entry.totalHours || 0;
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
    <div style={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
      {/* Left Panel - Time & Branding */}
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

      {/* Main Content */}
      <div style={{ flex: 1, backgroundColor: '#f9fafb', overflow: 'auto', height: '100vh' }}>
        {/* Header */}
        <div style={{
          backgroundColor: 'white',
          borderBottom: '1px solid #e5e7eb',
          padding: '16px 32px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}>
          <h1 style={{ fontSize: '24px', fontWeight: 600, color: '#111827', margin: 0 }}>
            Admin Panel
          </h1>
          <div style={{ display: 'flex', gap: '8px' }}>
            <button
              onClick={() => setActiveTab('payroll')}
              style={{
                padding: '10px 20px',
                borderRadius: '8px',
                border: 'none',
                fontSize: '14px',
                fontWeight: 500,
                cursor: 'pointer',
                backgroundColor: activeTab === 'payroll' ? '#4e6b35' : '#f3f4f6',
                color: activeTab === 'payroll' ? 'white' : '#6b7280'
              }}
            >
              Employee Payroll
            </button>
            <button
              onClick={() => setActiveTab('billing')}
              style={{
                padding: '10px 20px',
                borderRadius: '8px',
                border: 'none',
                fontSize: '14px',
                fontWeight: 500,
                cursor: 'pointer',
                backgroundColor: activeTab === 'billing' ? '#4e6b35' : '#f3f4f6',
                color: activeTab === 'billing' ? 'white' : '#6b7280'
              }}
            >
              Customer Billing
            </button>
          </div>
        </div>

        {/* Content Area */}
        <div style={{ padding: '24px 32px' }}>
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

          {/* Payroll Tab */}
          {activeTab === 'payroll' && (
            <>
              {/* Action Buttons */}
              <div style={{ display: 'flex', gap: '12px', marginBottom: '24px' }}>
                <button
                  onClick={handleSendEmail}
                  disabled={loading}
                  style={{
                    ...primaryButtonStyle,
                    opacity: loading ? 0.6 : 1
                  }}
                >
                  Send Email Report
                </button>
                <button
                  onClick={() => setShowRates(!showRates)}
                  style={{
                    ...secondaryButtonStyle,
                    backgroundColor: showRates ? '#4e6b35' : '#f3f4f6',
                    color: showRates ? 'white' : '#374151'
                  }}
                >
                  {showRates ? 'Hide Rates' : 'Manage Rates'}
                </button>
                <button onClick={handleExportCSV} style={secondaryButtonStyle}>
                  Export CSV
                </button>
                <button onClick={() => setShowSettingsModal(true)} style={secondaryButtonStyle}>
                  Settings
                </button>
              </div>

              {/* Inline Rates Management - Toggle */}
              {showRates && (
                <div style={{ ...cardStyle, marginBottom: '24px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px' }}>
                    <h3 style={{ fontSize: '16px', fontWeight: 600, margin: 0 }}>Employee Hourly Rates</h3>
                    <button
                      onClick={handleSaveRates}
                      disabled={loading}
                      style={{ ...primaryButtonStyle, padding: '8px 16px', fontSize: '13px', opacity: loading ? 0.6 : 1 }}
                    >
                      Save Rates
                    </button>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '12px' }}>
                    {employees.map(employee => (
                      <div key={employee.id} style={{
                        backgroundColor: '#f9fafb',
                        padding: '12px 16px',
                        borderRadius: '8px',
                        border: '1px solid #e5e7eb'
                      }}>
                        <div style={{ fontSize: '14px', fontWeight: 600, marginBottom: '8px' }}>{employee.name}</div>
                        <div style={{ display: 'flex', gap: '12px' }}>
                          <div style={{ flex: 1 }}>
                            <label style={{ display: 'block', fontSize: '11px', color: '#6b7280', marginBottom: '4px' }}>
                              Tutoring $/hr
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={editingRates[employee.id]?.tutoringRate || 0}
                              onChange={(e) => handleRateChange(employee.id, 'tutoringRate', e.target.value)}
                              style={{ ...inputStyle, padding: '8px 10px', fontSize: '13px' }}
                            />
                          </div>
                          <div style={{ flex: 1 }}>
                            <label style={{ display: 'block', fontSize: '11px', color: '#6b7280', marginBottom: '4px' }}>
                              Teaching $/hr
                            </label>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              value={editingRates[employee.id]?.teachingRate || 0}
                              onChange={(e) => handleRateChange(employee.id, 'teachingRate', e.target.value)}
                              style={{ ...inputStyle, padding: '8px 10px', fontSize: '13px' }}
                            />
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Summary Cards */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '16px', marginBottom: '24px' }}>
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
                            {['Date', 'Type', 'Student', 'Clock In', 'Clock Out', 'Hours', 'Status'].map(header => (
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
                                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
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
                Pay Period Type
              </label>
              <input
                type="text"
                value="Bi-weekly (every 2 weeks)"
                disabled
                style={{ ...inputStyle, backgroundColor: '#f3f4f6' }}
              />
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
    </div>
  );
};

export default AdminPanel;
