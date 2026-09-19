import { useState } from 'react';
import { format, addDays } from 'date-fns';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import { getAllPayPeriods, getAllEntries } from '../../services/timeEntriesService';
import { generateCSV, downloadCSV } from '../../services/emailService';
import { cardStyle } from '../../styles/common';
import useAdminLayout from './useAdminLayout';

const PayPeriodHistory = ({ settings, onError, onSuccess }) => {
  const { btnSize } = useAdminLayout();
  const [open, setOpen] = useState(false);
  const [downloadingId, setDownloadingId] = useState(null);

  const handleDownloadHistoricalCSV = async (period) => {
    setDownloadingId(period.id);
    onError('');
    try {
      const periodEntries = await getAllEntries(period.start, period.end);
      const completedEntries = periodEntries.filter((entry) => entry.clockOut);

      if (completedEntries.length === 0) {
        onError('No completed entries found for this pay period.');
        return;
      }

      const csv = generateCSV(completedEntries);
      const filename = `timesheet_${format(period.start, 'yyyy-MM-dd')}_to_${format(addDays(period.end, -1), 'yyyy-MM-dd')}.csv`;
      downloadCSV(csv, filename);
      onSuccess('CSV exported successfully!');
    } catch {
      onError('Failed to download CSV for this pay period.');
    } finally {
      setDownloadingId(null);
    }
  };

  return (
    <div style={{ ...cardStyle, marginBottom: '24px', padding: 0, overflow: 'hidden' }}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        style={{
          width: '100%', minHeight: '56px', padding: '16px 24px', backgroundColor: 'white', border: 'none',
          cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          fontSize: '16px', fontWeight: 600, color: '#111827', fontFamily: 'inherit'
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
        <div style={{ borderTop: '1px solid #e5e7eb', padding: '16px 24px' }}>
          <p style={{ fontSize: '13px', color: '#6b7280', marginBottom: '16px' }}>
            Download the CSV summary report for any pay period.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '400px', overflowY: 'auto' }}>
            {getAllPayPeriods(settings?.payPeriodStartDate || null, settings?.payPeriodLengthDays || null, settings?.timezone).map((period, index) => {
              const isCurrent = index === 0;
              const busy = downloadingId === period.id;
              return (
                <div
                  key={period.id}
                  style={{
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap',
                    padding: '12px 16px', backgroundColor: isCurrent ? '#f0fdf4' : '#f9fafb', borderRadius: '8px',
                    border: `1px solid ${isCurrent ? '#bbf7d0' : '#e5e7eb'}`
                  }}
                >
                  <div style={{ fontSize: '14px', fontWeight: 600, color: '#111827', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {format(period.start, 'MMM d')} - {format(addDays(period.end, -1), 'MMM d, yyyy')}
                    {isCurrent && <Badge tone="brand">Current</Badge>}
                  </div>
                  <Button variant="secondary" size={btnSize} onClick={() => handleDownloadHistoricalCSV(period)} disabled={busy}>
                    {busy ? 'Loading...' : 'Download CSV'}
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
