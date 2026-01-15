import { useState, useEffect } from 'react';
import { format } from 'date-fns';
import { getEmployeeEntries, getCurrentPayPeriod } from '../services/timeEntriesService';
import { getEmployeeRates } from '../services/ratesService';

const PayPeriodOverview = ({ employeeId }) => {
  const [stats, setStats] = useState({
    totalHours: 0,
    tutoringHours: 0,
    teachingHours: 0,
    totalEntries: 0,
    estimatedPay: 0
  });
  const [loading, setLoading] = useState(true);
  const payPeriod = getCurrentPayPeriod();

  useEffect(() => {
    loadStats();
  }, [employeeId]);

  const loadStats = async () => {
    setLoading(true);
    try {
      const entries = await getEmployeeEntries(employeeId, payPeriod.start, payPeriod.end);
      const rates = await getEmployeeRates(employeeId);

      let totalHours = 0;
      let tutoringHours = 0;
      let teachingHours = 0;
      let estimatedPay = 0;

      entries.forEach(entry => {
        const hours = entry.totalHours || 0;
        totalHours += hours;

        if (entry.type === 'tutoring') {
          tutoringHours += hours;
          estimatedPay += hours * (rates.tutoringRate || 0);
        } else {
          teachingHours += hours;
          estimatedPay += hours * (rates.teachingRate || 0);
        }
      });

      setStats({
        totalHours: parseFloat(totalHours.toFixed(2)),
        tutoringHours: parseFloat(tutoringHours.toFixed(2)),
        teachingHours: parseFloat(teachingHours.toFixed(2)),
        totalEntries: entries.length,
        estimatedPay: parseFloat(estimatedPay.toFixed(2))
      });
    } catch (error) {
      console.error('Error loading pay period stats:', error);
    } finally {
      setLoading(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-lg shadow-lg p-6">
        <div className="text-center text-gray-500">Loading...</div>
      </div>
    );
  }

  return (
    <div className="bg-gradient-to-br from-kairos-light/20 to-kairos-light/30 rounded-lg shadow-lg p-4 sm:p-6">
      <h3 className="text-lg sm:text-xl font-bold text-kairos-darker mb-4">
        Current Pay Period
      </h3>
      <div className="text-sm text-kairos-dark mb-4">
        {format(payPeriod.start, 'MMM d')} - {format(payPeriod.end, 'MMM d, yyyy')}
      </div>

      {/* Stats Grid - Mobile Responsive */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
        {/* Total Hours */}
        <div className="bg-white rounded-lg p-3 sm:p-4 shadow">
          <div className="text-xs sm:text-sm text-gray-600 mb-1">Total Hours</div>
          <div className="text-2xl sm:text-3xl font-bold text-kairos-dark">
            {stats.totalHours}
          </div>
        </div>

        {/* Tutoring Hours */}
        <div className="bg-white rounded-lg p-3 sm:p-4 shadow">
          <div className="text-xs sm:text-sm text-gray-600 mb-1">Tutoring</div>
          <div className="text-2xl sm:text-3xl font-bold text-green-600">
            {stats.tutoringHours}
          </div>
        </div>

        {/* Teaching Hours */}
        <div className="bg-white rounded-lg p-3 sm:p-4 shadow">
          <div className="text-xs sm:text-sm text-gray-600 mb-1">Teaching</div>
          <div className="text-2xl sm:text-3xl font-bold text-purple-600">
            {stats.teachingHours}
          </div>
        </div>

        {/* Total Entries */}
        <div className="bg-white rounded-lg p-3 sm:p-4 shadow">
          <div className="text-xs sm:text-sm text-gray-600 mb-1">Sessions</div>
          <div className="text-2xl sm:text-3xl font-bold text-gray-700">
            {stats.totalEntries}
          </div>
        </div>

        {/* Estimated Pay */}
        {stats.estimatedPay > 0 && (
          <div className="bg-white rounded-lg p-3 sm:p-4 shadow col-span-2">
            <div className="text-xs sm:text-sm text-gray-600 mb-1">Estimated Pay</div>
            <div className="text-2xl sm:text-3xl font-bold text-green-600">
              ${stats.estimatedPay.toFixed(2)}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default PayPeriodOverview;
