import { textSize, radius } from '../../styles/scale';
import { useCallback, useEffect, useState } from 'react';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { getAllEntries } from '../../services/timeEntriesService';
import { businessZone } from '@shared/time-zone.mjs';
import { AUTO_CLOCK_OUT_RULE, isFinished } from '@shared/hours.mjs';
import { payPeriodAt } from '@shared/pay-period.mjs';
import { summarizeByEmployee } from '@shared/payroll.mjs';
import { periodText, shortDayText } from '@shared/format.mjs';
import { downloadCSV } from '../../services/reports';
import { emailPayReport, payReportCsv } from '../../services/payReport';
import { cardStyle, inputStyle } from '../../styles/common';
import useAdminLayout from './useAdminLayout';
import EditEntryModal from './EditEntryModal';
import AddEntryModal from './AddEntryModal';
import PayPeriodHistory from './PayPeriodHistory';
import DeletedEntries from './DeletedEntries';
import EmployeeEntriesCard from './EmployeeEntriesCard';
import { colors } from '@shared/colors.mjs';
import { errorText } from '../../services/callableErrors';

const AutoLogoutAlerts = ({ entries, timezone, onFix }) => {
  const { btnSize } = useAdminLayout();
  const autoLogoutEntries = entries.filter((e) => e.isAutoClockOut);
  if (autoLogoutEntries.length === 0) return null;
  return (
    <div style={{ marginBottom: '20px', padding: '16px 20px', backgroundColor: colors.warningTint, border: `2px solid ${colors.warningBorder}`, borderRadius: radius.card }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '12px' }}>
        <span aria-hidden="true" style={{ fontSize: textSize.title }}>&#9888;</span>
        <span style={{ fontSize: textSize.input, fontWeight: 700, color: colors.warning }}>
          Forgot to Clock Out ({autoLogoutEntries.length})
        </span>
      </div>
      <p style={{ fontSize: textSize.note, color: colors.warning, marginBottom: '12px' }}>
        The kiosk closed these shifts {AUTO_CLOCK_OUT_RULE}. Tap Fix Hours to put in the time they really left.
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {autoLogoutEntries.map((entry) => (
          <div key={entry.id} style={{
            display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap',
            padding: '10px 14px', backgroundColor: 'white', borderRadius: radius.box, border: `1px solid ${colors.warningBorder}`
          }}>
            <div>
              <span style={{ fontWeight: 600, fontSize: textSize.body, color: colors.text }}>{entry.employeeName}</span>
              <span style={{ color: colors.textSoft, fontSize: textSize.note, marginLeft: '12px' }}>
                {shortDayText(entry.clockIn, timezone)} — {entry.type}
              </span>
            </div>
            <Button
              size={btnSize}
              variant="secondary"
              style={{ borderColor: colors.warningBorder, backgroundColor: colors.warningTint, color: colors.warning }}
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
      const period = payPeriodAt(new Date(), settings);
      const data = await getAllEntries(period.start, period.end);
      setEntries(data.filter(isFinished));
      setLoadedPeriod(period);
    } catch {
      onError('Failed to load entries');
    } finally {
      setLoading(false);
    }
  }, [settings, onError]);

  useEffect(() => {
    // Wait for settings before the first load: with settings still null the
    // pay period falls back to defaults, so loading now just fetches the
    // wrong period and then refetches as soon as settings arrive.
    if (!settings) return;
    loadEntries();
  }, [settings, loadEntries]);

  const ownerEmail = settings?.ownerEmail || '';
  const displayPeriod = loadedPeriod || payPeriod;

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
      await emailPayReport(ownerEmail, entries, loadedPeriod, user);
      onSuccess('Email sent successfully!');
    } catch (err) {
      onError(errorText(err, 'Failed to send email'));
    } finally {
      setSending(false);
    }
  };

  const handleExportCSV = () => {
    if (!loadedPeriod) return;
    try {
      const csv = payReportCsv(entries);
      const filename = `timesheet_${loadedPeriod.id}_to_${loadedPeriod.lastDay}.csv`;
      downloadCSV(csv, filename);
      onSuccess('CSV exported successfully!');
    } catch {
      onError('Failed to export CSV. Nothing was downloaded — please try again.');
    }
  };

  const searchTerm = employeeSearch.trim().toLowerCase();
  const people = summarizeByEmployee(entries)
    .filter((person) => !searchTerm || person.name.toLowerCase().includes(searchTerm))
    .sort((a, b) => a.name.localeCompare(b.name));

  return (
    <>
      <div style={{
        ...cardStyle, marginBottom: '20px', display: 'flex', justifyContent: 'space-between',
        alignItems: 'center', flexWrap: 'wrap', gap: '12px'
      }}>
        <div>
          <h2 style={{ fontSize: textSize.input, fontWeight: 600, margin: 0 }}>Time entries</h2>
          <div style={{ fontSize: textSize.note, color: colors.textSoft, marginTop: '2px' }}>
            Pay period {periodText(displayPeriod)}
          </div>
        </div>
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <Button size={btnSize} onClick={() => setShowAddEntryModal(true)}>Add Entry</Button>
          <Button size={btnSize} variant="secondary" onClick={handleSendEmail} disabled={loading || sending || !loadedPeriod}>
            {sending ? 'Sending…' : 'Email Report'}
          </Button>
          <Button size={btnSize} variant="secondary" onClick={handleExportCSV} disabled={loading || !loadedPeriod}>Export CSV</Button>
        </div>
      </div>

      <AutoLogoutAlerts entries={entries} timezone={businessZone(settings)} onFix={setEditingEntry} />

      <PayPeriodHistory settings={settings} onError={onError} onSuccess={onSuccess} />
      <DeletedEntries user={user} entries={entries} timezone={businessZone(settings)} onRestored={loadEntries} onSuccess={onSuccess} />

      <div style={{ marginBottom: '20px' }}>
        <input
          type="text"
          value={employeeSearch}
          onChange={(e) => setEmployeeSearch(e.target.value)}
          placeholder="Search employees…"
          aria-label="Search employees"
          style={{ ...inputStyle, padding: '12px 16px', backgroundColor: 'white' }}
        />
      </div>

      {people.map((person) => (
        <EmployeeEntriesCard
          key={person.employeeId}
          person={person}
          timezone={businessZone(settings)}
          expanded={expandedEmployeeId === person.employeeId}
          onToggle={() => setExpandedEmployeeId(expandedEmployeeId === person.employeeId ? null : person.employeeId)}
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
          timezone={businessZone(settings)}
          onClose={() => setEditingEntry(null)}
          onSaved={async () => { setEditingEntry(null); await loadEntries(); }}
          onDeleted={async () => { setEditingEntry(null); await loadEntries(); }}
          onSuccess={onSuccess}
        />
      )}

      {showAddEntryModal && (
        // Starts over if the settings arrive after it opens, so the date is the
        // business's today and not the default zone's.
        <AddEntryModal
          key={settings?.timezone}
          user={user}
          employees={employees}
          timezone={businessZone(settings)}
          onClose={() => setShowAddEntryModal(false)}
          onCreated={async () => { setShowAddEntryModal(false); await loadEntries(); }}
          onSuccess={onSuccess}
        />
      )}
    </>
  );
};

export default PayrollTab;
