import { useState, useEffect, useCallback, useMemo } from 'react';
import useConfirm from '../hooks/useConfirm';
import Modal from './Modal';
import Notice from './ui/Notice';
import { getAllCustomerRates, updateCustomerRate } from '../services/billingService';
import { getAllEntries } from '../services/timeEntriesService';
import { dayText, hoursText, periodText, timeText } from '@shared/format.mjs';
import { formatUsd } from '@shared/money.mjs';
import { billingWeek, tutoringBill } from '@shared/tutoring-bill.mjs';
import { getActiveStudents } from '../services/studentsService';
import { sendCustomerBillingSummaryEmail, downloadCustomerBillingPDF, generateCustomerBillingCSV, billFileName } from '../services/customerEmailService';
import { downloadCSV } from '../services/emailService';
import { cardStyle, inputStyle } from '../styles/common';
import { colors } from '@shared/colors.mjs';

const CustomerBilling = ({ ownerEmail, hasResendApiKey, currentUser, timezone, onError, onSuccess }) => {
  const confirm = useConfirm();
  const [loading, setLoading] = useState(false);
  const [reports, setReports] = useState({}); // by week
  const [weeksAgo, setWeeksAgo] = useState(0);
  const [students, setStudents] = useState(null); // null until loaded
  const [showRatesModal, setShowRatesModal] = useState(false);
  // What the server has, and only what has been typed since. Loading again
  // never touches the typing, and Save writes only the students who changed,
  // so it can't undo a rate another owner just saved.
  const [savedRates, setSavedRates] = useState({});
  const [rateEdits, setRateEdits] = useState({});
  const [rateSearch, setRateSearch] = useState('');

  const week = useMemo(() => billingWeek(new Date(), timezone, weeksAgo), [timezone, weeksAgo]);
  // Never show, email or export one week's sessions under another week's dates.
  const report = reports[week.id];
  const loaded = Boolean(report) && report.zone === timezone;
  const bill = loaded ? report : { students: [], hours: 0, cents: 0, week, zone: timezone };

  const fetchReport = useCallback(async () => {
    const entries = await getAllEntries(week.start, week.end);
    const rates = await getAllCustomerRates();
    const fresh = { ...tutoringBill(entries, rates), week, zone: timezone };
    setReports((prev) => ({ ...prev, [week.id]: fresh }));
  }, [week, timezone]);

  const fetchRates = useCallback(async () => {
    const [studentsData, rates] = await Promise.all([getActiveStudents(currentUser), getAllCustomerRates()]);
    setStudents(studentsData);
    // Blank means no rate is set, which is not the same as a $0 rate.
    setSavedRates(Object.fromEntries(studentsData.map(({ id }) => [id, {
      rate: rates[id]?.rate ?? '',
      parentEmail: rates[id]?.parentEmail || ''
    }])));
  }, [currentUser]);

  const load = useCallback(async (fetchData) => {
    setLoading(true);
    try {
      await fetchData();
    } catch (err) {
      console.error('Error loading billing data:', err);
      onError('Failed to load billing data');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => { load(fetchReport); }, [load, fetchReport]);
  useEffect(() => { load(fetchRates); }, [load, fetchRates]);

  const rateFor = (studentId) => ({ ...savedRates[studentId], ...rateEdits[studentId] });
  const changedStudents = (students || []).filter(({ id }) => {
    const now = rateFor(id);
    return ['rate', 'parentEmail'].some((field) => String(now[field]) !== String(savedRates[id][field]));
  });

  const handleRateChange = (studentId, field, value) => {
    setRateEdits((prev) => ({ ...prev, [studentId]: { ...prev[studentId], [field]: value } }));
  };

  const handleSaveRates = async () => {
    setLoading(true);
    try {
      const results = await Promise.allSettled(
        changedStudents.map((student) => (
          updateCustomerRate(
            student.id,
            student.name,
            rateFor(student.id).rate,
            rateFor(student.id).parentEmail,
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
        // Keep the window open with the failed edits still typed in. The ones
        // that did save become the new starting point, so a retry only resends
        // what failed.
        const done = changedStudents.filter((student) => !failedStudentIds.has(student.id));
        setSavedRates((prev) => ({ ...prev, ...Object.fromEntries(done.map(({ id }) => [id, rateFor(id)])) }));
        onError(`Failed to save ${failedStudentIds.size} of ${changedStudents.length} rate change(s) — those edits are still here, ready to retry.`);
        // The rates that did save must still reach the report/exports.
        try {
          await fetchReport();
        } catch (err) {
          console.error('Error refreshing billing report:', err);
        }
        return;
      }

      await load(() => Promise.all([fetchReport(), fetchRates()]));
      setRateEdits({});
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
    if (changedStudents.length > 0 && !(await confirm({
      title: 'Discard rate changes?',
      message: 'Discard unsaved rate changes?',
      tone: 'discard'
    }))) {
      return;
    }
    setRateEdits({});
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
        bill,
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
      await downloadCustomerBillingPDF(bill, { name: 'Tutoring Center' });
      onSuccess('PDF downloaded successfully!');
    } catch {
      onError('Failed to download PDF');
    }
  };

  const handleExportCSV = () => {
    try {
      const csv = generateCustomerBillingCSV(bill);
      downloadCSV(csv, billFileName(bill, 'csv'));
      onSuccess('CSV exported successfully!');
    } catch {
      onError('Failed to export CSV');
    }
  };

  const weekBtnStyle = (off) => ({
    padding: '10px 16px',
    borderRadius: '8px',
    border: '1px solid rgba(255,255,255,0.5)',
    background: 'transparent',
    color: 'white',
    fontSize: '14px',
    fontWeight: 600,
    cursor: off ? 'default' : 'pointer',
    opacity: off ? 0.5 : 1
  });

  const actionBtnStyle = (bg, off = loading) => ({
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
    opacity: off ? 0.6 : 1
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div style={{
        backgroundColor: colors.brand,
        color: 'white',
        padding: '20px 24px',
        borderRadius: '12px'
      }}>
        <h2 style={{ fontSize: '20px', fontWeight: 700, margin: '0 0 4px' }}>Customer Billing</h2>
        <p style={{ fontSize: '15px', opacity: 0.85, margin: 0 }}>
          Week of {periodText(week, 'MMM d', 'MMM d, yyyy')}
        </p>
        <div style={{ display: 'flex', gap: '10px', marginTop: '14px' }}>
          <button onClick={() => setWeeksAgo(weeksAgo + 1)} style={weekBtnStyle(false)}>
            Previous week
          </button>
          <button onClick={() => setWeeksAgo(weeksAgo - 1)} disabled={weeksAgo === 0} style={weekBtnStyle(weeksAgo === 0)}>
            Next week
          </button>
        </div>
      </div>

      <Notice tone="info">
        Class tuition and registration fees are invoiced separately in Classes → Invoices. This report covers tutoring hours only.
      </Notice>

      {/* Summary Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '14px' }}>
        <div style={cardStyle}>
          <div style={{ fontSize: '12px', color: colors.textSoft, marginBottom: '4px' }}>Total Students</div>
          <div style={{ fontSize: '28px', fontWeight: 700, color: colors.info }}>{bill.students.length}</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: '12px', color: colors.textSoft, marginBottom: '4px' }}>Total Hours</div>
          <div style={{ fontSize: '28px', fontWeight: 700, color: colors.accent }}>{hoursText(bill.hours)}</div>
        </div>
        <div style={cardStyle}>
          <div style={{ fontSize: '12px', color: colors.textSoft, marginBottom: '4px' }}>Total Billing</div>
          <div style={{ fontSize: '28px', fontWeight: 700, color: colors.success }}>{formatUsd(bill.cents)}</div>
        </div>
      </div>

      {/* Action Buttons */}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <button onClick={handleSendEmail} disabled={loading || !loaded} style={actionBtnStyle(colors.brand)}>
          Email Report
        </button>
        <button onClick={handleDownloadPDF} disabled={!loaded} style={actionBtnStyle(colors.success, !loaded)}>
          Download PDF
        </button>
        <button onClick={handleExportCSV} disabled={!loaded} style={actionBtnStyle(colors.textSoft, !loaded)}>
          Export CSV
        </button>
        <button onClick={() => setShowRatesModal(true)} style={actionBtnStyle(colors.warning)}>
          Manage Rates
        </button>
      </div>

      {/* Student Billing List */}
      {bill.students.length === 0 ? (
        <div style={{ ...cardStyle, textAlign: 'center', color: colors.textSoft, padding: '48px 20px' }}>
          {!loaded && (loading ? 'Loading…' : 'This week could not be loaded.')}
          {loaded && (weeksAgo === 0 ? 'No tutoring sessions this week yet.' : 'No tutoring sessions that week.')}
        </div>
      ) : (
        bill.students.map(student => (
          <div key={student.id} style={{ backgroundColor: 'white', borderRadius: '12px', overflow: 'hidden', boxShadow: '0 1px 3px rgba(0,0,0,0.1)' }}>
            {/* Student Header */}
            <div style={{
              background: `linear-gradient(135deg, ${colors.info}, ${colors.info})`,
              color: 'white',
              padding: '16px 20px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <div>
                <div style={{ fontSize: '17px', fontWeight: 700 }}>{student.name}</div>
                {student.parentEmail && (
                  <div style={{ fontSize: '13px', opacity: 0.8, marginTop: '2px' }}>{student.parentEmail}</div>
                )}
                {student.rateCents === null && (
                  <div style={{
                    marginTop: '4px',
                    display: 'inline-block',
                    fontSize: '11px',
                    fontWeight: 700,
                    padding: '2px 8px',
                    borderRadius: '999px',
                    backgroundColor: colors.warningTint,
                    color: colors.warning
                  }}>
                    No rate set — not billed
                  </div>
                )}
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: '22px', fontWeight: 700 }}>{formatUsd(student.cents)}</div>
                <div style={{ fontSize: '12px', opacity: 0.8 }}>
                  {hoursText(student.hours)} hrs × {formatUsd(student.rateCents ?? 0)}/hr
                </div>
              </div>
            </div>

            {/* Sessions Table */}
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ borderBottom: `2px solid ${colors.line}` }}>
                    {['Date & Time', 'Tutor', 'Hours', 'Amount', 'Notes'].map(header => (
                      <th key={header} style={{
                        textAlign: 'left',
                        padding: '10px 16px',
                        fontSize: '12px',
                        fontWeight: 600,
                        color: colors.textSoft,
                        textTransform: 'uppercase',
                        letterSpacing: '0.5px',
                        backgroundColor: colors.panel
                      }}>
                        {header}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {student.sessions.map((session, idx) => (
                    <tr key={idx} style={{
                      borderBottom: idx < student.sessions.length - 1 ? `1px solid ${colors.page}` : 'none'
                    }}>
                      <td style={{ padding: '10px 16px', fontSize: '14px', whiteSpace: 'nowrap' }}>
                        {dayText(session.at, timezone)} {timeText(session.at, timezone)}
                      </td>
                      <td style={{ padding: '10px 16px', fontSize: '14px' }}>
                        {session.tutor}
                      </td>
                      <td style={{ padding: '10px 16px', fontSize: '14px', fontWeight: 600 }}>
                        {hoursText(session.hours)}
                      </td>
                      <td style={{ padding: '10px 16px', fontSize: '14px', fontWeight: 600, color: colors.success }}>
                        {formatUsd(session.cents)}
                      </td>
                      <td style={{ padding: '10px 16px', fontSize: '13px', color: colors.textSoft }}>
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
        {(!students || students.length === 0) && (
          <p style={{ margin: 0, color: colors.textSoft }}>
            {students && 'No active students yet.'}
            {!students && (loading ? 'Loading students…' : 'Students could not be loaded. Close this and open Billing again.')}
          </p>
        )}
        {students?.length > 8 && (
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
          {(students || [])
            .filter((student) => student.name.toLowerCase().includes(rateSearch.trim().toLowerCase()))
            .map(student => (
            <div key={student.id} style={{
              backgroundColor: colors.panel,
              padding: '14px 16px',
              borderRadius: '10px',
              border: `1px solid ${colors.line}`
            }}>
              <div style={{ fontSize: '15px', fontWeight: 600, marginBottom: '10px' }}>{student.name}</div>
              <div style={{ display: 'flex', gap: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', fontSize: '12px', color: colors.textSoft, fontWeight: 500, marginBottom: '4px' }}>
                    Rate ($/hour)
                  </label>
                  <div style={{ position: 'relative' }}>
                    <span style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: colors.textFaint, fontSize: '14px', pointerEvents: 'none' }}>$</span>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      value={rateFor(student.id).rate}
                      placeholder="Not set"
                      onChange={(e) => handleRateChange(student.id, 'rate', e.target.value)}
                      style={{ ...inputStyle, paddingLeft: '24px' }}
                    />
                  </div>
                </div>
                <div style={{ flex: 2 }}>
                  <label style={{ display: 'block', fontSize: '12px', color: colors.textSoft, fontWeight: 500, marginBottom: '4px' }}>
                    Parent Email (optional)
                  </label>
                  <input
                    type="email"
                    value={rateFor(student.id).parentEmail}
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
              border: `1px solid ${colors.border}`,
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
            disabled={loading || !students}
            style={{
              flex: 1,
              padding: '12px',
              border: 'none',
              borderRadius: '10px',
              backgroundColor: colors.brand,
              color: 'white',
              fontSize: '15px',
              fontWeight: 600,
              cursor: 'pointer',
              opacity: loading || !students ? 0.6 : 1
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
