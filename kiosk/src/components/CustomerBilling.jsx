import { textSize, radius, shadow } from '../styles/scale';
import { useState, useEffect, useCallback, useMemo } from 'react';
import useConfirm from '../hooks/useConfirm';
import useWarnOnClose from '../hooks/useWarnOnClose';
import Modal from './Modal';
import Notice from './ui/Notice';
import { getAllCustomerRates, updateCustomerRate } from '../services/billingService';
import { getAllEntries } from '../services/timeEntriesService';
import { dayText, hoursText, periodText, timeText } from '@shared/format.mjs';
import { formatUsd } from '@shared/money.mjs';
import { billingWeek, tutoringBill } from '@shared/tutoring-bill.mjs';
import { getActiveStudents } from '../services/studentsService';
import { emailBillingReport, downloadBillingReportPdf, billingReportCsv, billFileName } from '../services/billingReport';
import { downloadCSV } from '../services/reports';
import { cardStyle, inputStyle, tableStyle, tableHeadCellStyle, tableCellStyle } from '../styles/common';
import { colors } from '@shared/colors.mjs';
import Button from './ui/Button';
import StatTile from './ui/StatTile';
import MoneyInput from './ui/MoneyInput';
import Badge from './ui/Badge';
import { errorText } from '../services/callableErrors';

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

  useWarnOnClose(() => changedStudents.length > 0);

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
            currentUser,
            savedRates[student.id]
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
        // Only the boxes really typed in are kept, so a retry can't put back
        // something another owner changed.
        const typed = ({ id }) => Object.fromEntries(Object.entries(rateEdits[id] || {})
          .filter(([field, value]) => String(value) !== String(savedRates[id][field])));
        setRateEdits(Object.fromEntries(changedStudents.filter(({ id }) => failedStudentIds.has(id)).map((student) => [student.id, typed(student)])));
        const why = results.find((result) => result.status === 'rejected').reason;
        onError(`Failed to save ${failedStudentIds.size} of ${changedStudents.length} rate change(s). Those edits are still here, ready to retry. ${errorText(why, '')}`.trim());
        // The rates that did save must still reach the report/exports.
        try {
          await Promise.all([fetchReport(), fetchRates()]);
        } catch (err) {
          console.error('Error refreshing billing report:', err);
        }
        return;
      }

      await load(() => Promise.all([fetchReport(), fetchRates()]));
      setRateEdits({});
      setShowRatesModal(false);
      setRateSearch('');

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
    setRateSearch('');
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
      await emailBillingReport(
        ownerEmail,
        bill,
        currentUser,
        { name: 'Tutoring Center' }
      );
      onSuccess('Customer billing email sent successfully!');
    } catch (err) {
      onError(errorText(err, 'Failed to send email'));
    } finally {
      setLoading(false);
    }
  };

  const handleDownloadPDF = async () => {
    try {
      await downloadBillingReportPdf(bill, { name: 'Tutoring Center' });
      onSuccess('PDF downloaded successfully!');
    } catch {
      onError('Failed to download PDF');
    }
  };

  const handleExportCSV = () => {
    try {
      const csv = billingReportCsv(bill);
      downloadCSV(csv, billFileName(bill, 'csv'));
      onSuccess('CSV exported successfully!');
    } catch {
      onError('Failed to export CSV');
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header */}
      <div style={{
        backgroundColor: colors.brand,
        color: 'white',
        padding: '20px 24px',
        borderRadius: radius.card
      }}>
        <h2 style={{ fontSize: textSize.title, fontWeight: 700, margin: '0 0 4px' }}>Customer Billing</h2>
        <p style={{ fontSize: textSize.roomy, opacity: 0.9, margin: 0 }}>
          Week of {periodText(week, 'MMM d', 'MMM d, yyyy')}
        </p>
        <div style={{ display: 'flex', gap: '10px', marginTop: '14px' }}>
          <Button variant="onBrand" onClick={() => setWeeksAgo(weeksAgo + 1)}>
            Previous week
          </Button>
          <Button variant="onBrand" onClick={() => setWeeksAgo(weeksAgo - 1)} disabled={weeksAgo === 0}>
            Next week
          </Button>
        </div>
      </div>

      <Notice tone="info">
        Class tuition and registration fees are invoiced separately in Classes → Invoices. This report covers tutoring hours only.
      </Notice>

      {/* Summary Cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '14px' }}>
        <StatTile label="Total Students" value={bill.students.length} color={colors.info} />
        <StatTile label="Total Hours" value={hoursText(bill.hours)} color={colors.accent} />
        <StatTile label="Total Billing" value={formatUsd(bill.cents)} color={colors.success} />
      </div>

      {/* Action Buttons */}
      <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
        <Button onClick={handleSendEmail} disabled={loading || !loaded}>
          Email Report
        </Button>
        <Button variant="secondary" onClick={handleDownloadPDF} disabled={!loaded}>
          Download PDF
        </Button>
        <Button variant="secondary" onClick={handleExportCSV} disabled={!loaded}>
          Export CSV
        </Button>
        <Button variant="secondary" onClick={() => setShowRatesModal(true)}>
          Family Rates
        </Button>
      </div>

      {/* Student Billing List */}
      {bill.students.length === 0 ? (
        <div style={{ ...cardStyle, textAlign: 'center', color: colors.textSoft, padding: '48px 20px' }}>
          {!loaded && (loading ? 'Loading…' : 'This week could not be loaded.')}
          {loaded && (weeksAgo === 0 ? 'No tutoring sessions this week yet.' : 'No tutoring sessions that week.')}
        </div>
      ) : (
        bill.students.map(student => (
          <div key={student.id} style={{ backgroundColor: 'white', borderRadius: radius.card, overflow: 'hidden', boxShadow: shadow.card }}>
            {/* Student Header */}
            <div style={{
              backgroundColor: colors.brand,
              color: 'white',
              padding: '16px 20px',
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center'
            }}>
              <div>
                <div style={{ fontSize: textSize.heading, fontWeight: 700 }}>{student.name}</div>
                {student.parentEmail && (
                  <div style={{ fontSize: textSize.note, opacity: 0.9, marginTop: '2px' }}>{student.parentEmail}</div>
                )}
                {student.rateCents === null && (
                  <Badge tone="warning" style={{ marginTop: '4px' }}>
                    No rate set — not billed
                  </Badge>
                )}
                {student.rateCents === null && (
                  <Button
                    variant="onBrand"
                    size="sm"
                    aria-label={`Set rate for ${student.name}`}
                    onClick={() => {
                      setRateSearch(student.name);
                      setShowRatesModal(true);
                    }}
                    style={{ marginLeft: '8px' }}
                  >
                    Set rate
                  </Button>
                )}
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: textSize.pageTitle, fontWeight: 700 }}>{formatUsd(student.cents)}</div>
                <div style={{ fontSize: textSize.small, opacity: 0.9 }}>
                  {hoursText(student.hours)} hrs × {formatUsd(student.rateCents ?? 0)}/hr
                </div>
              </div>
            </div>

            {/* Sessions Table */}
            <div style={{ overflowX: 'auto' }}>
              <table style={tableStyle}>
                <thead>
                  <tr>
                    {['Date & Time', 'Tutor', 'Hours', 'Amount', 'Notes'].map(header => (
                      <th key={header} scope="col" style={tableHeadCellStyle}>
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
                      <td style={{ ...tableCellStyle, whiteSpace: 'nowrap' }}>
                        {dayText(session.at, timezone)} {timeText(session.at, timezone)}
                      </td>
                      <td style={tableCellStyle}>
                        {session.tutor}
                      </td>
                      <td style={{ ...tableCellStyle, fontWeight: 600 }}>
                        {hoursText(session.hours)}
                      </td>
                      <td style={{ ...tableCellStyle, fontWeight: 600, color: colors.success }}>
                        {formatUsd(session.cents)}
                      </td>
                      <td style={{ ...tableCellStyle, color: colors.textSoft }}>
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
        title="Family Rates"
        size="lg"
      >
        {(!students || students.length === 0) && (
          <p style={{ margin: 0, color: colors.textSoft }}>
            {students && 'No active students yet.'}
            {!students && (loading ? 'Loading students…' : 'Students could not be loaded. Close this and open Billing again.')}
          </p>
        )}
        {(students?.length > 8 || rateSearch) && (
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
              borderRadius: radius.box,
              border: `1px solid ${colors.line}`
            }}>
              <div style={{ fontSize: textSize.roomy, fontWeight: 600, marginBottom: '10px' }}>{student.name}</div>
              <div style={{ display: 'flex', gap: '12px' }}>
                <div style={{ flex: 1 }}>
                  <label style={{ display: 'block', fontSize: textSize.small, color: colors.textSoft, fontWeight: 500, marginBottom: '4px' }}>
                    Rate ($/hour)
                  </label>
                  <MoneyInput
                      type="number"
                      step="0.01"
                      min="0"
                      value={rateFor(student.id).rate}
                      placeholder="Not set"
                      onChange={(e) => handleRateChange(student.id, 'rate', e.target.value)}
                        />
                </div>
                <div style={{ flex: 2 }}>
                  <label style={{ display: 'block', fontSize: textSize.small, color: colors.textSoft, fontWeight: 500, marginBottom: '4px' }}>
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
          <Button variant="secondary" onClick={closeRatesModal} style={{ flex: 1 }}>
            Cancel
          </Button>
          <Button onClick={handleSaveRates} disabled={loading || !students} style={{ flex: 1 }}>
            Save All Rates
          </Button>
        </div>
      </Modal>
    </div>
  );
};

export default CustomerBilling;
