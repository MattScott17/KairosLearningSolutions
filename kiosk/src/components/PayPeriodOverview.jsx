import { useState, useEffect, useCallback } from 'react';
import { getEmployeeEntries, getCurrentPayPeriod, addPayPeriodLength, formatInTimezone } from '../services/timeEntriesService';
import { getEmployeeRates } from '../services/ratesService';
import { cardStyle } from '../styles/common';

// `settings` is passed down from Dashboard.jsx, which already keeps it
// live via subscribeToSettings — this component used to do its own
// one-shot getSettings() call instead, which meant if an admin changed
// payPeriodStartDate/payPeriodLengthDays/timezone while an employee's
// Dashboard tab was open, THIS card's "Current Pay Period" header and
// totals stayed frozen on the old boundary while the rest of the
// Dashboard (which reacts to the live subscription) moved on — two
// different pay-period boundaries implied on the same screen at once.
const PayPeriodOverview = ({ employeeId, settings }) => {
  const [stats, setStats] = useState({
    totalHours: 0,
    tutoringHours: 0,
    teachingHours: 0,
    adminHours: 0,
    totalEntries: 0,
    estimatedPay: 0
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payPeriod, setPayPeriod] = useState(null);

  const loadStats = useCallback(async () => {
    if (!settings) return;
    setLoading(true);
    setError('');
    try {
      const pp = getCurrentPayPeriod(settings.payPeriodStartDate || null, settings.payPeriodLengthDays || null, settings.timezone);
      setPayPeriod(pp);

      // Exclude still-active (not yet clocked out) entries — matches the
      // filter AdminPanel.jsx applies for the same period, otherwise a
      // currently-clocked-in session inflates the "Sessions" count here.
      const rawEntries = await getEmployeeEntries(employeeId, pp.start, pp.end);
      const entries = rawEntries.filter((entry) => entry.clockOut && entry.totalHours > 0);
      const rates = await getEmployeeRates(employeeId);

      let totalHours = 0;
      let tutoringHours = 0;
      let teachingHours = 0;
      let adminHours = 0;
      let estimatedPay = 0;

      entries.forEach(entry => {
        const hours = entry.totalHours || 0;
        totalHours += hours;

        if (entry.type === 'tutoring') {
          tutoringHours += hours;
          estimatedPay += hours * (rates.tutoringRate || 0);
        } else if (entry.type === 'admin') {
          adminHours += hours;
          estimatedPay += hours * (rates.adminRate || 0);
        } else {
          teachingHours += hours;
          estimatedPay += hours * (rates.teachingRate || 0);
        }
      });

      setStats({
        totalHours: parseFloat(totalHours.toFixed(2)),
        tutoringHours: parseFloat(tutoringHours.toFixed(2)),
        teachingHours: parseFloat(teachingHours.toFixed(2)),
        adminHours: parseFloat(adminHours.toFixed(2)),
        totalEntries: entries.length,
        // Clamp defensively in case a rate was set to a negative value
        // before validation was added (e.g. edited directly in Firestore).
        estimatedPay: Math.max(0, parseFloat(estimatedPay.toFixed(2)))
      });
    } catch (err) {
      console.error('Error loading pay period stats:', err);
      // Without this, a Firestore read failure left `stats` at its last
      // value (all zeros on first load) with no indication anything went
      // wrong — silently indistinguishable from "genuinely worked 0 hours."
      setError('Unable to load pay period data. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [employeeId, settings]);

  useEffect(() => {
    loadStats();
  }, [employeeId, loadStats]);

  if (loading || (!payPeriod && !error)) {
    return (
      <div style={{ ...cardStyle, textAlign: 'center', color: '#6b7280', padding: '32px' }}>
        Loading...
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ ...cardStyle, textAlign: 'center', color: '#b91c1c', padding: '32px' }}>
        {error}
      </div>
    );
  }

  return (
    <div>
      {/* Header */}
      <div style={{
        backgroundColor: '#4e6b35',
        color: 'white',
        padding: '20px 24px',
        borderRadius: '12px 12px 0 0'
      }}>
        <h3 style={{ fontSize: '18px', fontWeight: 600, margin: 0 }}>
          Current Pay Period
        </h3>
        <p style={{ fontSize: '15px', opacity: 0.85, margin: '6px 0 0' }}>
          {/* Business-timezone boundaries, formatted in that zone (not the browser's). */}
          {formatInTimezone(payPeriod.start, settings?.timezone, 'MMM d')} - {formatInTimezone(addPayPeriodLength(payPeriod.end, -1, settings?.timezone), settings?.timezone, 'MMM d, yyyy')}
        </p>
      </div>

      {/* Stats Grid */}
      <div style={{
        backgroundColor: '#f9fafb',
        padding: '20px',
        borderRadius: '0 0 12px 12px',
        border: '1px solid #e5e7eb',
        borderTop: 'none'
      }}>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '14px'
        }}>
          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Total Hours</div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: '#4e6b35' }}>
              {stats.totalHours}
            </div>
          </div>

          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Tutoring</div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: '#059669' }}>
              {stats.tutoringHours}
            </div>
          </div>

          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Teaching</div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: '#7c3aed' }}>
              {stats.teachingHours}
            </div>
          </div>

          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Admin</div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: '#4b5563' }}>
              {stats.adminHours}
            </div>
          </div>

          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Sessions</div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: '#374151' }}>
              {stats.totalEntries}
            </div>
          </div>

          {stats.estimatedPay > 0 && (
            <div style={{ ...cardStyle, gridColumn: 'span 2' }}>
              <div style={{ fontSize: '12px', color: '#6b7280', marginBottom: '4px' }}>Estimated Pay</div>
              <div style={{ fontSize: '28px', fontWeight: 700, color: '#16a34a' }}>
                ${stats.estimatedPay.toFixed(2)}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default PayPeriodOverview;
