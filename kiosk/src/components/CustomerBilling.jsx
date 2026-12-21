import { useState, useEffect, useCallback, useMemo } from 'react';
import useConfirm from '../hooks/useConfirm';
import { format } from 'date-fns';
import Modal from './Modal';
import Notice from './ui/Notice';
import {
  getCurrentWeek,
  generateCustomerBillingReport,
  calculateTotalBilling,
  getAllCustomerRates,
  updateCustomerRate
} from '../services/billingService';
import { getAllEntries, formatInTimezone } from '../services/timeEntriesService';
import { getActiveStudents } from '../services/studentsService';
import { sendCustomerBillingSummaryEmail, downloadCustomerBillingPDF, generateCustomerBillingCSV } from '../services/customerEmailService';
import { downloadCSV } from '../services/emailService';
import { cardStyle, inputStyle } from '../styles/common';

const CustomerBilling = ({ ownerEmail, hasResendApiKey, currentUser, timezone, onError, onSuccess }) => {
  const confirm = useConfirm();
  const [loading, setLoading] = useState(false);
  const [studentBilling, setStudentBilling] = useState({});
  const [students, setStudents] = useState([]);
  const [showRatesModal, setShowRatesModal] = useState(false);
  const [editingRates, setEditingRates] = useState({});
  // Snapshot of what's actually on the server, so Save can skip any student
  // this admin never touched — without this, saving rewrites every
  // student's rate from this (possibly stale) snapshot, silently reverting
  // a concurrent edit another admin made in the meantime. Mirrors the same
  // fix already applied to the employee-rates save in AdminPanel.jsx.
  const [originalRates, setOriginalRates] = useState({});
  const [rateSearch, setRateSearch] = useState('');
  const [totals, setTotals] = useState({ totalHours: 0, totalAmount: 0, totalStudents: 0 });

  const weekRange = useMemo(() => getCurrentWeek(timezone), [timezone]);

  // Rebuilds only the report (billing + totals) from the server, leaving the
  // rate-editing state alone — used after a partial rate-save failure so the
  // exports reflect the rates that DID save without discarding the
  // still-unsaved edits for the ones that failed.
  const fetchReport = useCallback(async () => {
    const entries = await getAllEntries(weekRange.start, weekRange.end);
    const rates = await getAllCustomerRates();
    const billing = generateCustomerBillingReport(entries, rates);
    setStudentBilling(billing);
    setTotals(calculateTotalBilling(billing));
    return rates;
  }, [weekRange.end, weekRange.start]);

  const loadBillingData = useCallback(async () => {
    setLoading(true);
    try {
      const rates = await fetchReport();

      const studentsData = await getActiveStudents(currentUser);
      setStudents(studentsData);

      const editing = {};
      studentsData.forEach(student => {
        const rate = rates[student.id] || { rate: 0, parentEmail: '' };
        editing[student.id] = {
          rate: rate.rate || 0,
          parentEmail: rate.parentEmail || ''
        };
      });
      setEditingRates(editing);
      setOriginalRates(editing);
    } catch (err) {
      console.error('Error loading billing data:', err);
      onError('Failed to load billing data');
    } finally {
      setLoading(false);
    }
  }, [onError, fetchReport, currentUser]);

  useEffect(() => {
    loadBillingData();
  }, [loadBillingData]);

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
      // Only write students actually edited since the last load — writing
      // every student from this (possibly stale) snapshot would silently
      // revert a rate another admin saved concurrently.
      const changedStudents = students.filter((student) => {
        const studentRate = editingRates[student.id];
        if (!studentRate) return false;
        const original = originalRates[student.id];
        return !original
          || String(original.rate) !== String(studentRate.rate)
          || String(original.parentEmail) !== String(studentRate.parentEmail);
      });

      const results = await Promise.allSettled(
        changedStudents.map((student) => (
          updateCustomerRate(
            student.id,
            student.name,
            editingRates[student.id].rate,
            editingRates[student.id].parentEmail,
            currentUser
          )
        ))
      );

      const failedStudentIds = new Set(
        changedStudents
          .filter((_student, index) => results[index].status === 'rejected')
          .map((student) => student.id)
      );

      if (failedStudentIds.size > 0) {
        // Don't reload/close on a partial failure — loadBillingData would
        // rebuild editingRates/originalRates from the server, discarding
        // the still-unsaved edits for the students that failed (the admin
        // would have to remember and retype them). Mark the ones that DID
        // save as the new baseline so retrying only resends what actually
        // failed, and leave the modal open with everything else intact.
        setOriginalRates((prev) => {
          const next = { ...prev };
          changedStudents.forEach((student) => {
            if (!failedStudentIds.has(student.id)) {
              next[student.id] = editingRates[student.id];
            }
          });
          return next;
        });
        onError(`Failed to save ${failedStudentIds.size} of ${changedStudents.length} rate change(s) — those edits are still here, ready to retry.`);
        // The rates that did save must still reach the report/exports.
        try {
          await fetchReport();
        } catch (err) {
          console.error('Error refreshing billing report:', err);
        }
        return;
      }

      await loadBillingData();
      setShowRatesModal(false);

      if (changedStudents.length === 0) {
        onSuccess('No rate changes to save.');
      } else {
        onSuccess('Customer rates updated successfully!');
      }
    } catch {
      onError('Failed to save customer rates');
    } finally {
      setLoading(false);
    }
  };

  // Backdrop click, Escape, and the header × all route through Modal's
  // onClose — an admin could have edited rates/emails for many students
  // before closing, so discard those silently the same way the Cancel
  // button below already asks about.
  const closeRatesModal = async () => {
    const hasUnsavedRateEdits = Object.entries(editingRates).some(([studentId, rate]) => {
      const original = originalRates[studentId];
      return !original
        || String(original.rate) !== String(rate.rate)
        || String(original.parentEmail) !== String(rate.parentEmail);
    });
    if (hasUnsavedRateEdits && !(await confirm({
      title: 'Discard rate changes?',
      message: 'Discard unsaved rate changes?',
      tone: 'discard'
    }))) {
      return;
    }
    setShowRatesModal(false);
  };

  const handleSendEmail = async () => {
    if (!ownerEmail) {
      onError('Please set owner email in settings first');
      return;
    }
    if (!hasResendApiKey) {
      onError('Please set Resend API key in settings first');
      return;
    }
    setLoading(true);
    try {
      await sendCustomerBillingSummaryEmail(
        ownerEmail,
        studentBilling,
        weekRange,
        currentUser,
        { name: 'Tutoring Center' }
      );
      onSuccess('Customer billing email sent successfully!');
    } catch (err) {
      onError('Failed to send email: ' + err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadPDF = async () => {
    try {
      await downloadCustomerBillingPDF(studentBilling, weekRange, { name: 'Tutoring Center' });
      onSuccess('PDF downloaded successfully!');
    } catch {
      onError('Failed to download PDF');
    }
  };

  const handleExportCSV = () => {
    try {
      const csv = generateCustomerBillingCSV(studentBilling);
      downloadCSV(csv, `customer-billing-${formatInTimezone(weekRange.start, timezone, 'yyyy-MM-dd')}.csv`);
      onSuccess('CSV exported successfully!');
    } catch {
      onError('Failed to export CSV');
    }
  };

  const actionBtnStyle = (bg) => ({
    padding: '10px 16px',
    borderRadius: '8px',
    border: 'none',
    fontSize: '14px',
    fontWeight: 600,
    cursor: 'pointer',
    backgroundColor: bg,
    color: 'white',
    flex: 1,
    textAlign: 'center',
    opacity: loading ? 0.6 : 1
  });

  const billingEntries = Object.values(studentBilling);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div style={{
        backgroundColor: '#4e6b35',
        color: 'white',
        padding: '20px 24px',
        borderRadius: '12px'
      }}>
        <h2 style={{ fontSize: '20px', fontWeight: 700, margin: '0 0 4px' }}>Customer Billing</h2>
        <p style={{ fontSize: '15px', opacity: 0.85, margin: 0 }}>
          Week of {formatInTimezone(weekRange.start, timezone, 'MMM d')} - {formatInTimezone(weekRange.end, timezone, 'MMM d, yyyy')}
        </p>
      </div>

      <Notice tone="info">
        Class tuition and registration fees are invoiced separately in Classes → Invoices. This report covers tutoring hours only.
      </Notice>

      {/* Summary Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '14px' }}>
        <div style={cardStyle}>
          <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Total Students</div>
          <div style={{ fontSize: '28px', fontWeight: 700, color: '#2563eb' }}>{totals.totalStudents}</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Total Hours</div>
          <div style={{ fontSize: '28px', fontWeight: 700, color: '#7c3aed' }}>{totals.totalHours.toFixed(2)}</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Total Billing</div>
          <div style={{ fontSize: '28px', fontWeight: 700, color: '#16a34a' }}>${totals.totalAmount.toFixed(2)}</div>
        </div>
      </div>

      {/* Action Buttons */}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <button onClick={handleSendEmail} disabled={loading} style={actionBtnStyle('#4e6b35')}>
          Email Report
        </button>
        <button onClick={handleDownloadPDF} style={actionBtnStyle('#059669')}>
          Download PDF
        </button>
        <button onClick={handleExportCSV} style={actionBtnStyle('#6b7280')}>
          Export CSV
        </button>
        <button onClick={() => setShowRatesModal(true)} style={actionBtnStyle('#d97706')}>
          Manage Rates
        </button>
      </div>

      {/* Student Billing List */}
      {billingEntries.length === 0 ? (
        <div style={{ ...cardStyle, textAlign: 'center', color: '#6b7280', padding: '48px 20px' }}>
          No tutoring sessions this week yet.
        </div>
      ) : (
        billingEntries.map(student => (
          <div key={student.studentId} style={{ backgroundColor: 'white', borderRadius: '12px', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.1)' }}>
            {/* Student Header */}
            <div style={{
              background: 'linear-gradient(135deg, #2563eb, #1d4ed8)',
              color: 'white',
              padding: '16px 20px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <div>
                <div style={{ fontSize: '17px', fontWeight: 700 }}>{student.studentName}</div>
                {student.parentEmail && (
                  <div style={{ fontSize: '13px', opacity: 0.8, marginTop: '2px' }}>{student.parentEmail}</div>
                )}
                {!student.rateConfigured && (
                  <div style={{
                    marginTop: '4px',
                    display: 'inline-block',
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: '999px',
                    backgroundColor: '#fef3c7',
                    color: '#92400e'
                  }}>
                    No rate set — not billed
                  </div>
                )}
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: '22px', fontWeight: 700 }}>${student.totalAmount.toFixed(2)}</div>
                <div style={{ fontSize: '12px', opacity: 0.8 }}>
                  {student.totalHours.toFixed(2)} hrs × ${student.rate.toFixed(2)}/hr
                </div>
              </div>
            </div>

            {/* Sessions Table */}
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ borderBottom: '2px solid #e5e7eb' }}>
                    {['Date & Time', 'Tutor', 'Hours', 'Amount', 'Notes'].map(header => (
                      <th key={header} style={{
                        textAlign: 'left',
                        padding: '10px 16px',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: '#6b7280',
                        textTransform: 'uppercase',
                        letterSpacing: '0.5px',
                        backgroundColor: '#f9fafb'
                      }}>
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {student.sessions.map((session, idx) => (
                    <tr key={idx} style={{
                      borderBottom: idx < student.sessions.length - 1 ? '1px solid #f3f4f6' : 'none'
                    }}>
                      <td style={{ padding: '10px 16px', fontSize: '14px', whiteSpace: 'nowrap' }}>
                        {format(new Date(session.date), 'MM/dd/yyyy h:mm a')}
                      </td>
                      <td style={{ padding: '10px 16px', fontSize: '14px' }}>
                        {session.tutor}
                      </td>
                      <td style={{ padding: '10px 16px', fontSize: '14px', fontWeight: 600 }}>
                        {session.hours.toFixed(2)}
                      </td>
                      <td style={{ padding: '10px 16px', fontSize: '14px', fontWeight: 600, color: '#16a34a' }}>
                        ${(session.hours * student.rate).toFixed(2)}
                      </td>
                      <td style={{ padding: '10px 16px', fontSize: '13px', color: '#6b7280' }}>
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

      {/* Customer Rates Modal */}
      <Modal
        isOpen={showRatesModal}
        onClose={closeRatesModal}
        title="Manage Customer Billing Rates"
        size="lg"
      >
        {students.length > 8 && (
          <input
            type="text"
            value={rateSearch}
            onChange={(e) => setRateSearch(e.target.value)}
            placeholder="Search students…"
            aria-label="Search students"
            style={{ ...inputStyle, marginBottom: '12px' }}
          />
        )}
        <div style={{ maxHeight: '60vh', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' }}>
          {students
            .filter((student) => student.name.toLowerCase().includes(rateSearch.trim().toLowerCase()))
            .map(student => (
            <div key={student.id} style={{
              backgroundColor: '#f9fafb',
              padding: '14px 16px',
              borderRadius: '10px',
              border: '1px solid #e5e7eb'
            }}>
              <div style={{ fontSize: '15px', fontWeight: 600, marginBottom: '10px' }}>{student.name}</div>
              <div style={{ display: 'flex', gap: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', fontSize: '12px', color: '#6b7280', fontWeight: 500, marginBottom: '4px' }}>
                    Rate ($/hour)
                  </label>
                  <div style={{ position: 'relative' }}>
                    <span style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#9ca3af', fontSize: '14px', pointerEvents: 'none' }}>$</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={editingRates[student.id]?.rate || 0}
                      onChange={(e) => handleRateChange(student.id, 'rate', e.target.value)}
                      style={{ ...inputStyle, paddingLeft: '24px' }}
                    />
                  </div>
                </div>
                <div style={{ flex: 2 }}>
                  <label style={{ display: 'block', fontSize: '12px', color: '#6b7280', fontWeight: 500, marginBottom: '4px' }}>
                    Parent Email (optional)
                  </label>
                  <input
                    type="email"
                    value={editingRates[student.id]?.parentEmail || ''}
                    onChange={(e) => handleRateChange(student.id, 'parentEmail', e.target.value)}
                    placeholder="parent@example.com"
                    style={inputStyle}
                  />
                </div>
              </div>
            </div>
          ))}
        </div>

        <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
          <button
            onClick={closeRatesModal}
            style={{
              flex: 1,
              padding: '12px',
              border: '1px solid #d1d5db',
              borderRadius: '10px',
              background: 'white',
              fontSize: '15px',
              fontWeight: 500,
              cursor: 'pointer'
            }}
          >
            Cancel
          </button>
          <button
            onClick={handleSaveRates}
            disabled={loading}
            style={{
              flex: 1,
              padding: '12px',
              border: 'none',
              borderRadius: '10px',
              backgroundColor: '#4e6b35',
              color: 'white',
              fontSize: '15px',
              fontWeight: 600,
              cursor: 'pointer',
              opacity: loading ? 0.6 : 1
            }}
          >
            Save All Rates
          </button>
        </div>
      </Modal>
    </div>
  );
};

export default CustomerBilling;
