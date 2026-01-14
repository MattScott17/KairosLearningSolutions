import { useState, useEffect } from 'react';
import { format } from 'date-fns';
import Button from './Button';
import Modal from './Modal';
import {
  getCurrentWeek,
  generateCustomerBillingReport,
  calculateTotalBilling,
  getAllCustomerRates,
  updateCustomerRate
} from '../services/billingService';
import { getAllEntries } from '../services/timeEntriesService';
import { getActiveStudents } from '../services/studentsService';
import { sendCustomerBillingSummaryEmail, downloadCustomerBillingPDF, generateCustomerBillingCSV } from '../services/customerEmailService';

const CustomerBilling = ({ ownerEmail, resendApiKey, onError, onSuccess }) => {
  const [loading, setLoading] = useState(false);
  const [studentBilling, setStudentBilling] = useState({});
  const [customerRates, setCustomerRates] = useState({});
  const [students, setStudents] = useState([]);
  const [showRatesModal, setShowRatesModal] = useState(false);
  const [editingRates, setEditingRates] = useState({});
  const [totals, setTotals] = useState({ totalHours: 0, totalAmount: 0, totalStudents: 0 });

  const weekRange = getCurrentWeek();

  useEffect(() => {
    loadBillingData();
  }, []);

  const loadBillingData = async () => {
    setLoading(true);
    try {
      // Load all time entries for the current week
      const entries = await getAllEntries(weekRange.start, weekRange.end);

      // Load customer rates
      const rates = await getAllCustomerRates();
      setCustomerRates(rates);

      // Load students
      const studentsData = await getActiveStudents();
      setStudents(studentsData);

      // Generate billing report
      const billing = generateCustomerBillingReport(entries, rates, weekRange);
      setStudentBilling(billing);

      // Calculate totals
      const totalsData = calculateTotalBilling(billing);
      setTotals(totalsData);

      // Initialize editing rates
      const editing = {};
      studentsData.forEach(student => {
        const rate = rates[student.id] || { rate: 0, parentEmail: '' };
        editing[student.id] = {
          rate: rate.rate || 0,
          parentEmail: rate.parentEmail || ''
        };
      });
      setEditingRates(editing);
    } catch (err) {
      console.error('Error loading billing data:', err);
      onError('Failed to load billing data');
    } finally {
      setLoading(false);
    }
  };

  const handleRateChange = (studentId, field, value) => {
    setEditingRates(prev => ({
      ...prev,
      [studentId]: {
        ...prev[studentId],
        [field]: value
      }
    }));
  };

  const handleSaveRates = async () => {
    setLoading(true);
    try {
      // Save all rates
      for (const student of students) {
        const studentRate = editingRates[student.id];
        if (studentRate) {
          await updateCustomerRate(
            student.id,
            student.name,
            studentRate.rate,
            studentRate.parentEmail
          );
        }
      }

      // Reload data
      await loadBillingData();
      setShowRatesModal(false);
      onSuccess('Customer rates updated successfully!');
    } catch (err) {
      onError('Failed to save customer rates');
    } finally {
      setLoading(false);
    }
  };

  const handleSendEmail = async () => {
    if (!ownerEmail) {
      onError('Please set owner email in settings first');
      return;
    }

    if (!resendApiKey) {
      onError('Please set Resend API key in settings first');
      return;
    }

    setLoading(true);
    try {
      await sendCustomerBillingSummaryEmail(
        ownerEmail,
        studentBilling,
        weekRange,
        resendApiKey,
        { name: 'Tutoring Center' }
      );
      onSuccess('Customer billing email sent successfully!');
    } catch (err) {
      onError('Failed to send email: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadPDF = () => {
    try {
      downloadCustomerBillingPDF(studentBilling, weekRange, { name: 'Tutoring Center' });
      onSuccess('PDF downloaded successfully!');
    } catch (err) {
      onError('Failed to download PDF');
    }
  };

  const handleExportCSV = () => {
    try {
      const csv = generateCustomerBillingCSV(studentBilling, weekRange);
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);

      link.setAttribute('href', url);
      link.setAttribute('download', `customer-billing-${format(weekRange.start, 'yyyy-MM-dd')}.csv`);
      link.style.visibility = 'hidden';

      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);

      onSuccess('CSV exported successfully!');
    } catch (err) {
      onError('Failed to export CSV');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-gradient-to-r from-green-50 to-green-100 rounded-lg p-6">
        <h2 className="text-2xl font-bold text-green-900 mb-2">Customer Billing</h2>
        <p className="text-green-700">
          Week of {format(weekRange.start, 'MMM d')} - {format(weekRange.end, 'MMM d, yyyy')}
        </p>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="bg-white rounded-lg shadow p-6">
          <div className="text-sm text-gray-600 mb-1">Total Students</div>
          <div className="text-3xl font-bold text-blue-600">{totals.totalStudents}</div>
        </div>
        <div className="bg-white rounded-lg shadow p-6">
          <div className="text-sm text-gray-600 mb-1">Total Hours</div>
          <div className="text-3xl font-bold text-purple-600">{totals.totalHours.toFixed(2)}</div>
        </div>
        <div className="bg-white rounded-lg shadow p-6">
          <div className="text-sm text-gray-600 mb-1">Total Billing</div>
          <div className="text-3xl font-bold text-green-600">${totals.totalAmount.toFixed(2)}</div>
        </div>
      </div>

      {/* Action Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-4">
        <Button
          onClick={handleSendEmail}
          variant="primary"
          size="lg"
          fullWidth
          disabled={loading}
        >
          📧 Email Report
        </Button>
        <Button
          onClick={handleDownloadPDF}
          variant="success"
          size="lg"
          fullWidth
        >
          📄 Download PDF
        </Button>
        <Button
          onClick={handleExportCSV}
          variant="secondary"
          size="lg"
          fullWidth
        >
          📊 Export CSV
        </Button>
        <Button
          onClick={() => setShowRatesModal(true)}
          variant="warning"
          size="lg"
          fullWidth
        >
          💰 Manage Rates
        </Button>
      </div>

      {/* Student Billing List */}
      <div className="space-y-4">
        {Object.values(studentBilling).length === 0 ? (
          <div className="bg-white rounded-lg shadow p-12 text-center text-gray-500">
            No tutoring sessions this week yet.
          </div>
        ) : (
          Object.values(studentBilling).map(student => (
            <div key={student.studentId} className="bg-white rounded-lg shadow overflow-hidden">
              {/* Student Header */}
              <div className="bg-gradient-to-r from-blue-500 to-blue-600 text-white px-6 py-4">
                <div className="flex justify-between items-center">
                  <div>
                    <h3 className="text-xl font-bold">{student.studentName}</h3>
                    {student.parentEmail && (
                      <p className="text-blue-100 text-sm">{student.parentEmail}</p>
                    )}
                  </div>
                  <div className="text-right">
                    <div className="text-2xl font-bold">${student.totalAmount.toFixed(2)}</div>
                    <div className="text-blue-100 text-sm">
                      {student.totalHours.toFixed(2)} hrs × ${student.rate.toFixed(2)}/hr
                    </div>
                  </div>
                </div>
              </div>

              {/* Sessions Table */}
              <div className="overflow-x-auto">
                <table className="w-full">
                  <thead className="bg-gray-50 border-b">
                    <tr>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                        Date & Time
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                        Tutor
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                        Hours
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                        Amount
                      </th>
                      <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase">
                        Notes
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {student.sessions.map((session, idx) => (
                      <tr key={idx}>
                        <td className="px-6 py-4 whitespace-nowrap text-sm">
                          {format(new Date(session.date), 'MM/dd/yyyy h:mm a')}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm">
                          {session.tutor}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-semibold">
                          {session.hours.toFixed(2)}
                        </td>
                        <td className="px-6 py-4 whitespace-nowrap text-sm font-semibold text-green-600">
                          ${(session.hours * student.rate).toFixed(2)}
                        </td>
                        <td className="px-6 py-4 text-sm text-gray-600">
                          {session.notes || '-'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Customer Rates Modal */}
      <Modal
        isOpen={showRatesModal}
        onClose={() => setShowRatesModal(false)}
        title="Manage Customer Billing Rates"
        size="lg"
      >
        <div className="space-y-4 max-h-[60vh] overflow-y-auto">
          {students.map(student => (
            <div key={student.id} className="bg-gray-50 p-4 rounded-lg">
              <h3 className="font-semibold text-lg mb-3">{student.name}</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium mb-1">
                    Tutoring Rate ($/hour)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={editingRates[student.id]?.rate || 0}
                    onChange={(e) => handleRateChange(student.id, 'rate', e.target.value)}
                    className="w-full px-3 py-2 border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
                    placeholder="0.00"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1">
                    Parent Email (optional)
                  </label>
                  <input
                    type="email"
                    value={editingRates[student.id]?.parentEmail || ''}
                    onChange={(e) => handleRateChange(student.id, 'parentEmail', e.target.value)}
                    className="w-full px-3 py-2 border-2 border-gray-300 rounded-lg focus:border-blue-500 focus:outline-none"
                    placeholder="parent@example.com"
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
    </div>
  );
};

export default CustomerBilling;
