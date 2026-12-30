import { textSize, radius } from '../styles/scale';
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
import StatTile from './ui/StatTile';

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
        borderRadius: `${radius.card} ${radius.card} 0 0`
      }}>
        <h3 style={{ fontSize: textSize.heading, fontWeight: 600, margin: 0 }}>
          Current Pay Period
        </h3>
        <p style={{ fontSize: textSize.roomy, opacity: 0.85, margin: '6px 0 0' }}>
          {periodText(payPeriod, 'MMM d', 'MMM d, yyyy')}
        </p>
      </div>

      {/* Stats Grid */}
      <div style={{
        backgroundColor: colors.panel,
        padding: '20px',
        borderRadius: `0 0 ${radius.card} ${radius.card}`,
        border: `1px solid ${colors.line}`,
        borderTop: 'none'
      }}>
        <div style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
          gap: '14px'
        }}>
          <StatTile label="Total Hours" value={hoursText(stats.totalHours)} color={colors.brand} />
          <StatTile label="Tutoring" value={hoursText(stats.tutoringHours)} color={colors.success} />
          <StatTile label="Teaching" value={hoursText(stats.teachingHours)} color={colors.accent} />
          <StatTile label="Admin" value={hoursText(stats.adminHours)} color={colors.textMuted} />
          <StatTile label="Sessions" value={stats.sessions} color={colors.textBody} />

          {stats.payCents > 0 && (
            <StatTile label="Estimated Pay" value={formatUsd(stats.payCents)} color={colors.success} style={{ gridColumn: 'span 2' }} />
          )}
        </div>
      </div>
    </div>
  );
};

export default PayPeriodOverview;
