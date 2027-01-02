import { textSize } from '../../styles/scale';
import { useState } from 'react';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import { updateEmployeeRates } from '../../services/ratesService';
import { cardStyle, cardHeaderTitleStyle, tableStyle, tableHeadCellStyle, tableCellStyle } from '../../styles/common';
import useAdminLayout from './useAdminLayout';
import { getChangedRateEntries } from './useAdminData';
import { WORK_TYPES } from '@shared/lists.mjs';
import { colors } from '@shared/colors.mjs';
import { rebaseEdits } from '@shared/merge-edits.mjs';
import MoneyInput from '../ui/MoneyInput';
import { errorText } from '../../services/callableErrors';

const RATE_COLORS = { tutoring: colors.success, teaching: colors.accent, admin: colors.textMuted };
const RATE_FIELDS = WORK_TYPES.map(({ type, label, rateField }) => ({ key: rateField, label, color: RATE_COLORS[type] }));

const RatesTab = ({ user, employees, editingRates, setEditingRates, originalRates, reloadRates, onError, onSuccess }) => {
  const { isMobile, btnSize } = useAdminLayout();
  const [saving, setSaving] = useState(false);

  const handleRateChange = (employeeId, field, value) => {
    setEditingRates((prev) => ({
      ...prev,
      [employeeId]: { ...prev[employeeId], [field]: value }
    }));
  };

  const handleSaveRates = async () => {
    setSaving(true);
    try {
      // Only write employees actually edited since the last load — writing
      // every employee from this (possibly stale) snapshot would silently
      // revert a rate another admin saved concurrently.
      const changedEntries = getChangedRateEntries(editingRates, originalRates);

      const results = await Promise.allSettled(
        changedEntries.map(([employeeId, empRates]) => (
          updateEmployeeRates(employeeId, empRates.tutoringRate, empRates.teachingRate, empRates.adminRate, user, originalRates[employeeId])
        ))
      );

      const latest = await reloadRates();

      const failures = results.filter((result) => result.status === 'rejected');
      if (failures.length > 0) {
        // reloadRates() resets every edit to the server value — put the
        // rejected edits back so they stay dirty and the admin can fix and
        // retry them instead of having to remember and retype them. Only the
        // boxes they typed in: the others may have been changed by somebody else.
        const failedEdits = Object.fromEntries(
          changedEntries.filter((_, i) => results[i].status === 'rejected')
            .map(([id, rates]) => [id, latest?.[id] ? rebaseEdits(latest[id], originalRates[id], rates) : rates])
        );
        setEditingRates((prev) => ({ ...prev, ...failedEdits }));
        onError(`Failed to save ${failures.length} of ${changedEntries.length} rate change(s). ${errorText(failures[0].reason, 'Please review and retry.')}`);
      } else if (changedEntries.length === 0) {
        onSuccess('No rate changes to save.');
      } else {
        onSuccess('Rates updated successfully!');
      }
    } catch {
      onError('Failed to save rates');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', padding: '16px 20px', borderBottom: `1px solid ${colors.line}` }}>
        <h2 style={cardHeaderTitleStyle}>Hourly rates by employee</h2>
        <Button size={btnSize} onClick={handleSaveRates} disabled={saving}>
          {saving ? 'Saving…' : 'Save Rates'}
        </Button>
      </div>
      {employees.length === 0 && <EmptyState title="No employees yet" />}
      {isMobile ? (
        <div style={{ padding: '12px' }}>
          {employees.map((employee, idx) => (
            <div key={employee.id} style={{
              padding: '14px 16px',
              borderBottom: idx < employees.length - 1 ? `1px solid ${colors.page}` : 'none'
            }}>
              <div style={{ fontSize: textSize.roomy, fontWeight: 600, marginBottom: '10px', color: colors.text }}>{employee.name}</div>
              <div style={{ display: 'flex', gap: '10px' }}>
                {RATE_FIELDS.map((rate) => (
                  <div key={rate.key} style={{ flex: 1 }}>
                    <label
                      htmlFor={`rate-${employee.id}-${rate.key}`}
                      style={{ display: 'block', fontSize: textSize.tiny, color: rate.color, fontWeight: 600, marginBottom: '4px' }}
                    >
                      {rate.label}
                    </label>
                    <MoneyInput
                        id={`rate-${employee.id}-${rate.key}`}
                        type="number"
                        step="0.01"
                        min="0"
                        value={editingRates[employee.id]?.[rate.key] || 0}
                        onChange={(e) => handleRateChange(employee.id, rate.key, e.target.value)}
                        />
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div style={{ overflowX: 'auto' }}>
          <table style={tableStyle}>
            <thead>
              <tr>
                <th scope="col" style={tableHeadCellStyle}>Employee</th>
                {RATE_FIELDS.map((rate) => <th key={rate.key} scope="col" style={{ ...tableHeadCellStyle, color: rate.color, textAlign: 'center' }}>{rate.label} $/hr</th>)}
              </tr>
            </thead>
            <tbody>
              {employees.map((employee, idx) => (
                <tr key={employee.id} style={{
                  borderBottom: idx < employees.length - 1 ? `1px solid ${colors.page}` : 'none',
                  backgroundColor: idx % 2 === 0 ? 'white' : colors.panel
                }}>
                  <td style={{ ...tableCellStyle, fontWeight: 600, color: colors.text }}>
                    {employee.name}
                  </td>
                  {RATE_FIELDS.map((rate) => (
                    <td key={rate.key} style={{ padding: '8px 16px', textAlign: 'center' }}>
                      <MoneyInput
                          type="number"
                          step="0.01"
                          min="0"
                          aria-label={`${rate.label} rate per hour for ${employee.name}`}
                          value={editingRates[employee.id]?.[rate.key] || 0}
                          onChange={(e) => handleRateChange(employee.id, rate.key, e.target.value)}
                          width="110px"
                          style={{ textAlign: 'right' }}
                        />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};

export default RatesTab;
