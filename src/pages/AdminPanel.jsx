import { useState, useEffect } from 'react';
import { format } from 'date-fns';
import Button from '../components/Button';
import Modal from '../components/Modal';
import CustomerBilling from '../components/CustomerBilling';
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
  const [showRatesModal, setShowRatesModal] = useState(false);
  const [activeTab, setActiveTab] = useState('payroll'); // 'payroll' or 'billing'
  const [ownerEmail, setOwnerEmail] = useState('');
  const [resendApiKey, setResendApiKey] = useState('');
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [employees, setEmployees] = useState([]);
  const [rates, setRates] = useState({});
  const [editingRates, setEditingRates] = useState({});

  const payPeriod = getCurrentPayPeriod();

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
      // Load all users
      const usersSnapshot = await getDocs(collection(db, 'users'));
      const employeesList = usersSnapshot.docs.map(doc => ({
        id: doc.id,
        ...doc.data()
      }));
      setEmployees(employeesList);

      // Load all rates
      const ratesData = await getAllRates();
      setRates(ratesData);

      // Initialize editing rates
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
      // Save all rates
      for (const [employeeId, empRates] of Object.entries(editingRates)) {
        await updateEmployeeRates(employeeId, empRates.tutoringRate, empRates.teachingRate);
      }

      // Reload rates
      await loadEmployeesAndRates();
      setShowRatesModal(false);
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

  // Calculate total pay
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

  return (
    <div className="min-h-screen bg-gray-100">
      {/* Header */}
      <div className="bg-white shadow">
        <div className="max-w-7xl mx-auto px-4 py-4 flex justify-between items-center">
          <div>
            <h1 className="text-2xl font-bold text-blue-600">Admin Panel</h1>
            <p className="text-gray-600">
              Pay Period: {format(payPeriod.start, 'MMM d')} - {format(payPeriod.end, 'MMM d, yyyy')}
            </p>
          </div>
          <Button onClick={onBack} variant="secondary" size="md">
            Back to Dashboard
          </Button>
        </div>
      </div>

      {/* Main Content */}
      <div className="max-w-7xl mx-auto px-4 py-8">
        {error && (
          <div className="mb-6 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700">
            {error}
          </div>
        )}

        {success && (
          <div className="mb-6 p-4 bg-green-50 border border-green-200 rounded-lg text-green-700">
            {success}
          </div>
        )}

        {/* Tab Navigation */}
        <div className="mb-6 flex gap-2 border-b border-gray-200">
          <button
            onClick={() => setActiveTab('payroll')}
            className={`px-6 py-3 font-semibold transition-colors ${
              activeTab === 'payroll'
                ? 'border-b-2 border-blue-600 text-blue-600'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            👥 Employee Payroll
          </button>
          <button
            onClick={() => setActiveTab('billing')}
            className={`px-6 py-3 font-semibold transition-colors ${
              activeTab === 'billing'
                ? 'border-b-2 border-green-600 text-green-600'
                : 'text-gray-600 hover:text-gray-900'
            }`}
          >
            💰 Customer Billing
          </button>
        </div>

        {/* Payroll Tab */}
        {activeTab === 'payroll' && (
          <>
        {/* Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-4 mb-6">
          <div className="bg-white rounded-lg shadow p-4 sm:p-6">
            <div className="text-xs sm:text-sm text-gray-600 mb-1">Total Hours</div>
            <div className="text-2xl sm:text-3xl font-bold text-blue-600">
              {summary.totalHours.toFixed(2)}
            </div>
          </div>
          <div className="bg-white rounded-lg shadow p-4 sm:p-6">
            <div className="text-xs sm:text-sm text-gray-600 mb-1">Tutoring Hours</div>
            <div className="text-2xl sm:text-3xl font-bold text-green-600">
              {summary.tutoringHours.toFixed(2)}
            </div>
          </div>
          <div className="bg-white rounded-lg shadow p-4 sm:p-6">
            <div className="text-xs sm:text-sm text-gray-600 mb-1">Teaching Hours</div>
            <div className="text-2xl sm:text-3xl font-bold text-purple-600">
              {summary.teachingHours.toFixed(2)}
            </div>
          </div>
          <div className="bg-white rounded-lg shadow p-4 sm:p-6">
            <div className="text-xs sm:text-sm text-gray-600 mb-1">Total Entries</div>
            <div className="text-2xl sm:text-3xl font-bold text-gray-700">
              {summary.totalEntries}
            </div>
          </div>
          <div className="bg-white rounded-lg shadow p-4 sm:p-6">
            <div className="text-xs sm:text-sm text-gray-600 mb-1">Total Pay</div>
            <div className="text-2xl sm:text-3xl font-bold text-green-700">
              ${summary.totalPay.toFixed(2)}
            </div>
          </div>
        </div>

        {/* Action Buttons */}
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4 mb-6">
          <Button
            onClick={handleSendEmail}
            variant="primary"
            size="lg"
            fullWidth
            disabled={loading}
          >
            Send Email Report
          </Button>
          <Button
            onClick={handleExportCSV}
            variant="success"
            size="lg"
            fullWidth
          >
            Export CSV
          </Button>
          <Button
            onClick={() => setShowRatesModal(true)}
            variant="warning"
            size="lg"
            fullWidth
          >
            Manage Rates
          </Button>
          <Button
            onClick={() => setShowSettingsModal(true)}
            variant="secondary"
            size="lg"
            fullWidth
          >
            Settings
          </Button>
        </div>

        {/* Entries by Employee */}
        {Object.entries(employeeGroups).map(([employeeId, group]) => {
          const employeeTotalHours = group.entries.reduce(
            (sum, entry) => sum + (entry.totalHours || 0),
            0
          );

          return (
            <div key={employeeId} className="bg-white rounded-lg shadow mb-6">
              <div className="bg-blue-600 text-white px-6 py-4 rounded-t-lg">
                <h2 className="text-xl font-bold">{group.name}</h2>
                <p className="text-blue-100">
                  Total: {employeeTotalHours.toFixed(2)} hours ({group.entries.length} entries)
                </p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                        Date
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                        Type
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                        Student
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                        Clock In
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                        Clock Out
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                        Hours
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {group.entries.map((entry) => {
                      const hasEdits = entry.edits && entry.edits.length > 0;
                      const clockInDate = new Date(entry.clockIn);
                      const clockOutDate = entry.clockOut ? new Date(entry.clockOut) : null;

                      return (
                        <tr key={entry.id} className={hasEdits ? 'bg-yellow-50' : ''}>
                          <td className="px-6 py-4 whitespace-nowrap text-sm">
                            {format(clockInDate, 'MM/dd/yyyy')}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-sm capitalize">
                            {entry.type}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-sm">
                            {entry.studentName || 'N/A'}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-sm">
                            {format(clockInDate, 'h:mm a')}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-sm">
                            {clockOutDate ? format(clockOutDate, 'h:mm a') : '-'}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-sm font-semibold">
                            {entry.totalHours ? entry.totalHours.toFixed(2) : '0.00'}
                          </td>
                          <td className="px-6 py-4 whitespace-nowrap text-sm">
                            {hasEdits && (
                              <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-yellow-200 text-yellow-800">
                                Edited ({entry.edits.length})
                              </span>
                            )}
                            {entry.isAutoClockOut && (
                              <span className="inline-flex items-center px-2 py-1 rounded-full text-xs font-medium bg-orange-200 text-orange-800 ml-2">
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
                <div className="p-6 bg-yellow-50 border-t">
                  <h3 className="text-lg font-bold text-yellow-800 mb-4">
                    Edits for {group.name}
                  </h3>
                  <div className="space-y-3">
                    {group.entries
                      .filter(e => e.edits && e.edits.length > 0)
                      .map(entry =>
                        entry.edits.map((edit, idx) => (
                          <div key={`${entry.id}-${idx}`} className="bg-white p-4 rounded border border-yellow-300">
                            <div className="grid grid-cols-2 gap-2 text-sm">
                              <div>
                                <span className="font-semibold">Date:</span>{' '}
                                {format(new Date(entry.clockIn), 'MM/dd/yyyy')}
                              </div>
                              <div>
                                <span className="font-semibold">Type:</span>{' '}
                                <span className="capitalize">{entry.type}</span>
                              </div>
                              <div>
                                <span className="font-semibold">Edited By:</span> {edit.editedBy}
                              </div>
                              <div>
                                <span className="font-semibold">Timestamp:</span>{' '}
                                {format(new Date(edit.timestamp), 'MM/dd h:mm a')}
                              </div>
                              <div className="col-span-2">
                                <span className="font-semibold">Comment:</span> {edit.comment}
                              </div>
                            </div>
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
          <div className="bg-white rounded-lg shadow p-12 text-center text-gray-500">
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

      {/* Rates Management Modal */}
      <Modal
        isOpen={showRatesModal}
        onClose={() => setShowRatesModal(false)}
        title="Manage Employee Hourly Rates"
        size="lg"
      >
        <div className="space-y-4 max-h-[60vh] overflow-y-auto">
          {employees.map(employee => (
            <div key={employee.id} className="bg-gray-50 p-4 rounded-lg">
              <h3 className="font-semibold text-lg mb-3">{employee.name}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">
                    Tutoring Rate ($/hour)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={editingRates[employee.id]?.tutoringRate || 0}
                    onChange={(e) => handleRateChange(employee.id, 'tutoringRate', e.target.value)}
                    className="w-full px-3 py-2 border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">
                    Teaching Rate ($/hour)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={editingRates[employee.id]?.teachingRate || 0}
                    onChange={(e) => handleRateChange(employee.id, 'teachingRate', e.target.value)}
                    className="w-full px-3 py-2 border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
                    placeholder="0.00"
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        <div className="mt-6 flex gap-4">
          <Button
            onClick={() => setShowRatesModal(false)}
            variant="outline"
            fullWidth
          >
            Cancel
          </Button>
          <Button
            onClick={handleSaveRates}
            fullWidth
            disabled={loading}
          >
            Save All Rates
          </Button>
        </div>
      </Modal>

      {/* Settings Modal */}
      <Modal
        isOpen={showSettingsModal}
        onClose={() => setShowSettingsModal(false)}
        title="Admin Settings"
        size="md"
      >
        <form onSubmit={handleSaveSettings}>
          <div className="space-y-6">
            <div>
              <label className="block text-sm font-semibold mb-2">
                Owner Email
              </label>
              <input
                type="email"
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
                placeholder="owner@example.com"
                required
              />
              <p className="text-xs text-gray-500 mt-1">
                Email where pay period reports will be sent
              </p>
            </div>

            <div>
              <label className="block text-sm font-semibold mb-2">
                Resend API Key
              </label>
              <input
                type="password"
                value={resendApiKey}
                onChange={(e) => setResendApiKey(e.target.value)}
                className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
                placeholder="re_..."
                required
              />
              <p className="text-xs text-gray-500 mt-1">
                Get your API key from{' '}
                <a
                  href="https://resend.com/api-keys"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-600 hover:underline"
                >
                  resend.com/api-keys
                </a>
              </p>
            </div>

            <div>
              <label className="block text-sm font-semibold mb-2">
                Pay Period Type
              </label>
              <input
                type="text"
                value="Bi-weekly (every 2 weeks)"
                disabled
                className="w-full px-4 py-2 border-2 border-gray-300 rounded-lg bg-gray-100"
              />
            </div>
          </div>

          <div className="mt-6 flex gap-4">
            <Button
              type="button"
              onClick={() => setShowSettingsModal(false)}
              variant="outline"
              fullWidth
            >
              Cancel
            </Button>
            <Button type="submit" fullWidth>
              Save Settings
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
};

export default AdminPanel;
