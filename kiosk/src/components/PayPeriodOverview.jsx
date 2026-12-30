import { useState, useEffect, useCallback } from 'react';
import { getEmployeeEntries } from '../services/timeEntriesService';
import { isFinished } from '@shared/hours.mjs';
import { payPeriodAt } from '@shared/pay-period.mjs';
import { estimatedPayCents, summarizeHours } from '@shared/payroll.mjs';
import { hoursText, periodText } from '@shared/format.mjs';
import { formatUsd } from '@shared/money.mjs';
import { getEmployeeRates } from '../services/ratesService';
import { cardStyle } from '../styles/common';
import { colors } from '@shared/colors.mjs';

// `settings` is passed down from Dashboard.jsx, which already keeps it
// live via subscribeToSettings — this component used to do its own
// one-shot getSettings() call instead, which meant if an admin changed
// payPeriodStartDate/payPeriodLengthDays/timezone while an employee's
// Dashboard tab was open, THIS card's "Current Pay Period" header and
// totals stayed frozen on the old boundary while the rest of the
// Dashboard (which reacts to the live subscription) moved on — two
// different pay-period boundaries implied on the same screen at once.
const PayPeriodOverview = ({ employeeId, settings }) => {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [payPeriod, setPayPeriod] = useState(null);

  const loadStats = useCallback(async () => {
    if (!settings) return;
    setLoading(true);
    setError('');
    try {
      const pp = payPeriodAt(new Date(), settings);
      setPayPeriod(pp);

      const [allEntries, rates] = await Promise.all([
        getEmployeeEntries(employeeId, pp.start, pp.end),
        getEmployeeRates(employeeId)
      ]);
      const hours = summarizeHours(allEntries.filter(isFinished));
      setStats({ ...hours, payCents: estimatedPayCents(hours, rates) });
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

  if (loading || (!stats && !error)) {
    return (
      <div style={{ ...cardStyle, textAlign: 'center', color: colors.textSoft, padding: '32px' }}>
        Loading...
      </div>
    );
  }

  if (error) {
    return (
      <div style={{ ...cardStyle, textAlign: 'center', color: colors.danger, padding: '32px' }}>
        {error}
      </div>
    );
  }

  return (
    <div>
      {/* Header */}
      <div style={{
        backgroundColor: colors.brand,
        color: 'white',
        padding: '20px 24px',
        borderRadius: '12px 12px 0 0'
      }}>
        <h3 style={{ fontSize: '18px', fontWeight: 600, margin: 0 }}>
          Current Pay Period
        </h3>
        <p style={{ fontSize: '15px', opacity: 0.85, margin: '6px 0 0' }}>
          {periodText(payPeriod, 'MMM d', 'MMM d, yyyy')}
        </p>
      </div>

      {/* Stats Grid */}
      <div style={{
        backgroundColor: colors.panel,
        padding: '20px',
        borderRadius: '0 0 12px 12px',
        border: `1px solid ${colors.line}`,
        borderTop: 'none'
      }}>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '14px'
        }}>
          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: colors.textSoft, marginBottom: '4px' }}>Total Hours</div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: colors.brand }}>
              {hoursText(stats.totalHours)}
            </div>
          </div>

          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: colors.textSoft, marginBottom: '4px' }}>Tutoring</div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: colors.success }}>
              {hoursText(stats.tutoringHours)}
            </div>
          </div>

          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: colors.textSoft, marginBottom: '4px' }}>Teaching</div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: colors.accent }}>
              {hoursText(stats.teachingHours)}
            </div>
          </div>

          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: colors.textSoft, marginBottom: '4px' }}>Admin</div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: colors.textMuted }}>
              {hoursText(stats.adminHours)}
            </div>
          </div>

          <div style={cardStyle}>
            <div style={{ fontSize: '12px', color: colors.textSoft, marginBottom: '4px' }}>Sessions</div>
            <div style={{ fontSize: '28px', fontWeight: 700, color: colors.textBody }}>
              {stats.sessions}
            </div>
          </div>

          {stats.payCents > 0 && (
            <div style={{ ...cardStyle, gridColumn: 'span 2' }}>
              <div style={{ fontSize: '12px', color: colors.textSoft, marginBottom: '4px' }}>Estimated Pay</div>
              <div style={{ fontSize: '28px', fontWeight: 700, color: colors.success }}>
                {formatUsd(stats.payCents)}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default PayPeriodOverview;
