import { useCallback, useEffect, useState } from 'react';
import { format } from 'date-fns';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { getCurrentPayPeriod, getAllEntries, addPayPeriodLength, formatInTimezone } from '../../services/timeEntriesService';
import { generatePayPeriodReport, generateCSV, downloadCSV } from '../../services/emailService';
import { sendPayPeriodEmailResend } from '../../services/resendService';
import { cardStyle, inputStyle } from '../../styles/common';
import useAdminLayout from './useAdminLayout';
import EditEntryModal from './EditEntryModal';
import AddEntryModal from './AddEntryModal';
import PayPeriodHistory from './PayPeriodHistory';
import EmployeeEntriesCard from './EmployeeEntriesCard';

const AutoLogoutAlerts = ({ entries, onFix }) => {
  const { btnSize } = useAdminLayout();
  const autoLogoutEntries = entries.filter((e) => e.isAutoClockOut);
  if (autoLogoutEntries.length === 0) return null;
  return (
    <div style={{ marginBottom: '20px', padding: '16px 20px', backgroundColor: '#fff7ed', border: '2px solid #fb923c', borderRadius: '12px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
        <span aria-hidden="true" style={{ fontSize: '20px' }}>&#9888;</span>
        <span style={{ fontSize: '16px', fontWeight: 700, color: '#9a3412' }}>
          Auto-Logout Alerts ({autoLogoutEntries.length})
        </span>
      </div>
      <p style={{ fontSize: '13px', color: '#9a3412', marginBottom: '12px' }}>
        The following employees were automatically clocked out after 12 hours or at 11:59 PM and need review:
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {autoLogoutEntries.map((entry) => (
          <div key={entry.id} style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap',
            padding: '10px 14px', backgroundColor: 'white', borderRadius: '8px', border: '1px solid #fed7aa'
          }}>
            <div>
              <span style={{ fontWeight: 600, fontSize: '14px', color: '#111827' }}>{entry.employeeName}</span>
              <span style={{ color: '#6b7280', fontSize: '13px', marginLeft: '12px' }}>
                {format(new Date(entry.clockIn), 'MMM d')} — {entry.type}
              </span>
            </div>
            <Button
              size={btnSize}
              variant="secondary"
              style={{ borderColor: '#fb923c', backgroundColor: '#fff7ed', color: '#9a3412' }}
              onClick={() => onFix(entry)}
            >
              Fix Hours
            </Button>
          </div>
        ))}
      </div>
    </div>
  );
};

const PayrollTab = ({ user, settings, payPeriod, employees, onNeedSettings, onError, onSuccess }) => {
  const { btnSize } = useAdminLayout();
  const [entries, setEntries] = useState([]);
  // The period `entries` actually belong to. AdminPanel's payPeriod is
  // recomputed from "now" on every render, so a panel left open across a
  // period boundary would otherwise label (and email/export) the old
  // period's hours with the new period's dates.
  const [loadedPeriod, setLoadedPeriod] = useState(null);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [editingEntry, setEditingEntry] = useState(null);
  const [showAddEntryModal, setShowAddEntryModal] = useState(false);
  const [employeeSearch, setEmployeeSearch] = useState('');
  const [expandedEmployeeId, setExpandedEmployeeId] = useState(null);

  const loadEntries = useCallback(async () => {
    setLoading(true);
    try {
      const period = getCurrentPayPeriod(settings?.payPeriodStartDate || null, settings?.payPeriodLengthDays || null, settings?.timezone);
      const data = await getAllEntries(period.start, period.end);
      setEntries(data.filter((entry) => entry.clockOut));
      setLoadedPeriod(period);
    } catch {
      onError('Failed to load entries');
    } finally {
      setLoading(false);
    }
  }, [settings?.payPeriodLengthDays, settings?.payPeriodStartDate, settings?.timezone, onError]);

  useEffect(() => {
    // Wait for settings before the first load: with settings still null the
    // pay period falls back to defaults, so loading now just fetches the
    // wrong period and then refetches as soon as settings arrive.
    if (!settings) return;
    loadEntries();
  }, [settings, loadEntries]);

  const ownerEmail = settings?.ownerEmail || '';
  const displayPeriod = loadedPeriod || payPeriod;
  // Boundaries are business-timezone midnights — format them there, not in
  // the browser's zone.
  const formatBoundary = (date, pattern) => formatInTimezone(date, settings?.timezone, pattern);
  const lastDay = (end) => addPayPeriodLength(end, -1, settings?.timezone);

  const handleSendEmail = async () => {
    if (!loadedPeriod) return;
    if (!ownerEmail) {
      onNeedSettings('Please set owner email in settings first');
      return;
    }
    if (!settings?.hasResendApiKey) {
      onNeedSettings('Please set Resend API key in settings first');
      return;
    }

    setSending(true);
    onError('');
    try {
      const employeeData = generatePayPeriodReport(entries, loadedPeriod);
      await sendPayPeriodEmailResend(ownerEmail, employeeData, loadedPeriod, user);
      onSuccess('Email sent successfully!');
    } catch (err) {
      onError(err.message || 'Failed to send email');
    } finally {
      setSending(false);
    }
  };

  const handleExportCSV = () => {
    if (!loadedPeriod) return;
    try {
      const csv = generateCSV(entries);
      const filename = `timesheet_${formatBoundary(loadedPeriod.start, 'yyyy-MM-dd')}_to_${formatBoundary(lastDay(loadedPeriod.end), 'yyyy-MM-dd')}.csv`;
      downloadCSV(csv, filename);
      onSuccess('CSV exported successfully!');
    } catch {
      onError('Failed to export CSV. Nothing was downloaded — please try again.');
    }
  };

  // Group entries by employee
  const employeeGroups = {};
  entries.forEach((entry) => {
    if (!employeeGroups[entry.employeeId]) {
      employeeGroups[entry.employeeId] = { name: entry.employeeName, entries: [] };
    }
    employeeGroups[entry.employeeId].entries.push(entry);
  });

  const searchTerm = employeeSearch.trim().toLowerCase();
  const sortedEmployeeGroups = Object.entries(employeeGroups)
    .filter(([, group]) => !searchTerm || group.name.toLowerCase().includes(searchTerm))
    .sort(([, a], [, b]) => a.name.localeCompare(b.name));

  return (
    <>
      <div style={{
        ...cardStyle, marginBottom: '20px', display: 'flex', justifyContent: 'space-between',
        alignItems: 'center', flexWrap: 'wrap', gap: '12px'
      }}>
        <div>
          <h2 style={{ fontSize: '16px', fontWeight: 600, margin: 0 }}>Time entries</h2>
          <div style={{ fontSize: '13px', color: '#6b7280', marginTop: '2px' }}>
            Pay period {formatBoundary(displayPeriod.start, 'MMM d')} - {formatBoundary(lastDay(displayPeriod.end), 'MMM d')}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <Button size={btnSize} onClick={() => setShowAddEntryModal(true)}>Add Entry</Button>
          <Button size={btnSize} variant="secondary" onClick={handleSendEmail} disabled={loading || sending || !loadedPeriod}>
            {sending ? 'Sending...' : 'Email Report'}
          </Button>
          <Button size={btnSize} variant="secondary" onClick={handleExportCSV} disabled={loading || !loadedPeriod}>Export CSV</Button>
        </div>
      </div>

      <AutoLogoutAlerts entries={entries} onFix={setEditingEntry} />

      <PayPeriodHistory settings={settings} onError={onError} onSuccess={onSuccess} />

      <div style={{ marginBottom: '20px' }}>
        <input
          type="text"
          value={employeeSearch}
          onChange={(e) => setEmployeeSearch(e.target.value)}
          placeholder="Search employees..."
          aria-label="Search employees"
          style={{ ...inputStyle, padding: '12px 16px', backgroundColor: 'white' }}
        />
      </div>

      {sortedEmployeeGroups.map(([employeeId, group]) => (
        <EmployeeEntriesCard
          key={employeeId}
          group={group}
          expanded={expandedEmployeeId === employeeId}
          onToggle={() => setExpandedEmployeeId(expandedEmployeeId === employeeId ? null : employeeId)}
          onEditEntry={setEditingEntry}
        />
      ))}

      {entries.length === 0 && !loading && (
        <div style={{ ...cardStyle, padding: '24px' }}>
          <EmptyState title="No time entries for this pay period yet." />
        </div>
      )}

      {editingEntry && (
        <EditEntryModal
          entry={editingEntry}
          user={user}
          timezone={settings?.timezone}
          onClose={() => setEditingEntry(null)}
          onSaved={async () => { setEditingEntry(null); await loadEntries(); }}
          onDeleted={async () => { setEditingEntry(null); await loadEntries(); }}
          onSuccess={onSuccess}
        />
      )}

      {showAddEntryModal && (
        <AddEntryModal
          user={user}
          employees={employees}
          timezone={settings?.timezone}
          onClose={() => setShowAddEntryModal(false)}
          onCreated={async () => { setShowAddEntryModal(false); await loadEntries(); }}
          onSuccess={onSuccess}
        />
      )}
    </>
  );
};

export default PayrollTab;
