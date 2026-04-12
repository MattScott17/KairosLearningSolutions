import { useState, useEffect, useCallback } from 'react';
import { format, addDays } from 'date-fns';
import { getEmployeeEntries, getCurrentPayPeriod } from '../services/timeEntriesService';
import { getEmployeeRates } from '../services/ratesService';
import { getSettings } from '../services/settingsService';

const PayPeriodOverview = ({ employeeId }) => {
  const [stats, setStats] = useState({
    totalHours: 0,
    tutoringHours: 0,
    teachingHours: 0,
    adminHours: 0,
    totalEntries: 0,
    estimatedPay: 0
  });
  const [loading, setLoading] = useState(true);
  const [payPeriod, setPayPeriod] = useState(null);

  const loadStats = useCallback(async () => {
    setLoading(true);
    try {
      const settings = await getSettings();
      const pp = getCurrentPayPeriod(settings.payPeriodStartDate || null, settings.payPeriodLengthDays || null);
      setPayPeriod(pp);

      const entries = await getEmployeeEntries(employeeId, pp.start, pp.end);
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
        estimatedPay: parseFloat(estimatedPay.toFixed(2))
      });
    } catch (error) {
      console.error('Error loading pay period stats:', error);
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => {
    loadStats();
  }, [employeeId, loadStats]);

  const cardStyle = {
    backgroundColor: 'white',
    borderRadius: '12px',
    padding: '20px',
    boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
  };

  if (loading || !payPeriod) {
    return (
      <div style={{ ...cardStyle, textAlign: 'center', color: '#6b7280', padding: '32px' }}>
        Loading...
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
          {format(payPeriod.start, 'MMM d')} - {format(addDays(payPeriod.end, -1), 'MMM d, yyyy')}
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
