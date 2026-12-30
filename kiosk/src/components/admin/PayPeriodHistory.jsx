import { textSize, radius } from '../../styles/scale';
import { useState } from 'react';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import { getAllEntries } from '../../services/timeEntriesService';
import { isFinished } from '@shared/hours.mjs';
import { payPeriodsUntil } from '@shared/pay-period.mjs';
import { periodText } from '@shared/format.mjs';
import { downloadCSV } from '../../services/reports';
import { payReportCsv } from '../../services/payReport';
import { cardStyle } from '../../styles/common';
import useAdminLayout from './useAdminLayout';
import { colors } from '@shared/colors.mjs';

const PayPeriodHistory = ({ settings, onError, onSuccess }) => {
  const { btnSize } = useAdminLayout();
  const [open, setOpen] = useState(false);
  const [downloadingId, setDownloadingId] = useState(null);

  const handleDownloadHistoricalCSV = async (period) => {
    setDownloadingId(period.id);
    onError('');
    try {
      const periodEntries = await getAllEntries(period.start, period.end);
      const completedEntries = periodEntries.filter(isFinished);

      if (completedEntries.length === 0) {
        onError('No completed entries found for this pay period.');
        return;
      }

      const csv = payReportCsv(completedEntries);
      const filename = `timesheet_${period.id}_to_${period.lastDay}.csv`;
      downloadCSV(csv, filename);
      onSuccess('CSV exported successfully!');
    } catch {
      onError('Failed to download CSV for this pay period.');
    } finally {
      setDownloadingId(null);
    }
  };

  const periods = open ? payPeriodsUntil(new Date(), settings) : [];

  return (
    <div style={{ ...cardStyle, marginBottom: '24px', padding: 0, overflow: 'hidden' }}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        style={{
          width: '100%', minHeight: '56px', padding: '16px 24px', backgroundColor: 'white', border: 'none',
          cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          fontSize: textSize.input, fontWeight: 600, color: colors.text, fontFamily: 'inherit'
        }}
      >
        <span>Pay Period History</span>
        <svg
          width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>

      {open && (
        <div style={{ borderTop: `1px solid ${colors.line}`, padding: '16px 24px' }}>
          <p style={{ fontSize: textSize.note, color: colors.textSoft, marginBottom: '16px' }}>
            Download the CSV summary report for any pay period.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '400px', overflowY: 'auto' }}>
            {periods.length === 0 && <EmptyState title="No pay periods to show yet." />}
            {periods.map((period, index) => {
              // payPeriodsUntil returns newest first, ending at the period
              // containing today.
              const isCurrent = index === 0;
              const busy = downloadingId === period.id;
              return (
                <div
                  key={period.id}
                  style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
                    padding: '12px 16px', backgroundColor: isCurrent ? colors.successTint : colors.panel, borderRadius: radius.box,
                    border: `1px solid ${isCurrent ? colors.successBorder : colors.line}`
                  }}
                >
                  <div style={{ fontSize: textSize.body, fontWeight: 600, color: colors.text, display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {periodText(period, 'MMM d', 'MMM d, yyyy')}
                    {isCurrent && <Badge tone="brand">Current</Badge>}
                  </div>
                  <Button variant="secondary" size={btnSize} onClick={() => handleDownloadHistoricalCSV(period)} disabled={busy}>
                    {busy ? 'Loading…' : 'Download CSV'}
                  </Button>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

export default PayPeriodHistory;
