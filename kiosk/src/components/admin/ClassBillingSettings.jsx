import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import useConfirm from '../../hooks/useConfirm';
import { updateSettings } from '../../services/settingsService';
import { getClassBillingConfig } from '../../services/classesService';
import { getCallableErrorInfo } from '../../services/callableErrors';
import { cardStyle, inputStyle, cardHeaderTitleStyle } from '../../styles/common';
import { fieldLabelStyle, helpTextStyle } from './adminStyles';
import useAdminLayout from './useAdminLayout';
import { colors } from '@shared/colors.mjs';

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'
];
const MONTH_LAST_DAY = ['31', '28 or 29', '31', '30', '31', '30', '31', '31', '30', '31', '30', '31'];

const schoolYearLine = (startMonth) => {
  const index = Number(startMonth) - 1;
  if (!MONTHS[index]) return '';
  const endIndex = (index + 11) % 12;
  return `School year runs ${MONTHS[index]} 1 – ${MONTHS[endIndex]} ${MONTH_LAST_DAY[endIndex]}.`;
};

const tiersFromConfig = (config) => (config?.tiers || []).map((tier) => ({
  id: tier.id,
  label: tier.label,
  amount: tier.amount?.input ?? ''
}));

const nextLevelId = (rows) => {
  const taken = new Set(rows.map((row) => row.id));
  let n = rows.length + 1;
  while (taken.has(`level-${n}`)) n += 1;
  return `level-${n}`;
};

const ClassBillingSettings = ({ user, onError, onSuccess, onDirtyChange, focusOnMount = false }) => {
  const confirm = useConfirm();
  const headingRef = useRef(null);
  const { touch, btnSize } = useAdminLayout();
  const [config, setConfig] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [tiers, setTiers] = useState([]);
  const [defaultTier, setDefaultTier] = useState('');
  const [startMonth, setStartMonth] = useState('8');
  const [leadDays, setLeadDays] = useState('0');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [monthError, setMonthError] = useState('');
  const [switching, setSwitching] = useState(false);

  const applyConfig = useCallback((next) => {
    setConfig(next);
    setTiers(tiersFromConfig(next));
    setDefaultTier(next.defaultRegistrationFeeTier || '');
    setStartMonth(String(next.schoolYearStartMonth || 8));
    setLeadDays(String(next.invoiceLeadDays ?? 0));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      applyConfig(await getClassBillingConfig(user));
    } catch (err) {
      console.error('Failed to load class billing settings:', err);
      setLoadError(getCallableErrorInfo(err).message);
    } finally {
      setLoading(false);
    }
  }, [user, applyConfig]);

  useEffect(() => { load(); }, [load]);

  // Arriving from "Open Settings" on the Invoices checklist: bring this card
  // into view and put focus on its heading.
  useEffect(() => {
    if (!focusOnMount) return;
    const node = headingRef.current;
    if (!node) return;
    const reduce = typeof window !== 'undefined' && window.matchMedia
      && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    node.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' });
    node.focus({ preventScroll: true });
  }, [focusOnMount]);

  const isDirty = useMemo(() => {
    if (!config) return false;
    return JSON.stringify(tiers) !== JSON.stringify(tiersFromConfig(config))
      || defaultTier !== (config.defaultRegistrationFeeTier || '')
      || String(startMonth) !== String(config.schoolYearStartMonth)
      || String(leadDays) !== String(config.invoiceLeadDays ?? 0);
  }, [config, tiers, defaultTier, startMonth, leadDays]);

  useEffect(() => {
    if (onDirtyChange) onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  useEffect(() => () => {
    if (onDirtyChange) onDirtyChange(false);
  }, [onDirtyChange]);

  const updateTier = (id, patch) => {
    setTiers((rows) => rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  const addTier = () => {
    setTiers((rows) => [...rows, { id: nextLevelId(rows), label: '', amount: '' }]);
  };

  const removeTier = (id) => {
    const remaining = tiers.filter((row) => row.id !== id);
    setTiers(remaining);
    if (defaultTier === id) setDefaultTier(remaining[0]?.id || '');
  };

  const handleSave = async (e) => {
    e.preventDefault();
    setSaveError('');
    setMonthError('');
    if (tiers.some((row) => !row.label.trim() || !row.amount.trim())) {
      setSaveError('Give every fee level a name and an amount, or remove the empty ones.');
      return;
    }
    // Format and range only; the server remains the one place money is parsed.
    for (const row of tiers) {
      const amount = row.amount.trim();
      if (!/^\d{1,6}(\.\d{1,2})?$/.test(amount)) {
        setSaveError(`“${row.label.trim()}”: enter a dollar amount like 75 or 75.00 (no negative or more than two decimals).`);
        return;
      }
      const [whole, cents = ''] = amount.split('.');
      if (Number(whole) > 10000 || (Number(whole) === 10000 && /[1-9]/.test(cents))) {
        setSaveError(`“${row.label.trim()}”: fee levels are limited to $10,000.00 — double-check it wasn't a typo.`);
        return;
      }
    }
    if (leadDays.trim() === '' || !Number.isInteger(Number(leadDays)) || Number(leadDays) < 0 || Number(leadDays) > 14) {
      setSaveError('Days before each class must be a whole number from 0 to 14.');
      return;
    }
    const onlyMonthChanged = config
      && JSON.stringify(tiers) === JSON.stringify(tiersFromConfig(config))
      && defaultTier === (config.defaultRegistrationFeeTier || '')
      && String(leadDays) === String(config.invoiceLeadDays ?? 0)
      && String(startMonth) !== String(config.schoolYearStartMonth);
    setSaving(true);
    try {
      await updateSettings({
        registrationFeeTiers: tiers.map((row) => ({ id: row.id, label: row.label.trim(), amount: row.amount.trim() })),
        defaultRegistrationFeeTier: defaultTier,
        schoolYearStartMonth: Number(startMonth),
        invoiceLeadDays: Number(leadDays)
      }, user);
      onSuccess('Classes & invoicing settings saved.');
      await load();
    } catch (err) {
      console.error('Failed to save class billing settings:', err);
      const message = getCallableErrorInfo(err).message;
      if (onlyMonthChanged) {
        setMonthError(message);
      } else {
        setSaveError(message);
      }
    } finally {
      setSaving(false);
    }
  };

  const setInvoicing = async (enabled) => {
    const ok = enabled
      ? await confirm({
        title: 'Turn on invoicing?',
        message: 'Real invoices will be created in QuickBooks and emailed to families. Nothing is charged by this app — families pay through QuickBooks. Students enrolled while invoicing was off are not billed automatically: switch billing on for each from the class roster (the Invoices tab preview lists how many). You can turn this off at any time; invoices already created are not removed.',
        confirmLabel: 'Turn on invoicing'
      })
      : await confirm({
        title: 'Turn off invoicing?',
        message: isDirty
          ? 'You have unsaved fee-level changes. Turn invoicing off and discard them?'
          : 'No new invoices will be created or sent until you turn it back on. Invoices already created are not removed.',
        confirmLabel: isDirty ? 'Turn off and discard changes' : 'Turn off invoicing'
      });
    if (!ok) return;
    setSwitching(true);
    try {
      await updateSettings({ classBillingEnabled: enabled }, user);
      onSuccess(enabled ? 'Invoicing is now ON.' : 'Invoicing is now OFF.');
    } catch (err) {
      console.error('Failed to change invoicing setting:', err);
      onError(getCallableErrorInfo(err).message);
    } finally {
      setSwitching(false);
      await load();
    }
  };

  const invoicingOn = Boolean(config?.classBillingEnabled);
  const qbConnected = Boolean(config?.quickbooksConnected);
  const tiersConfigured = Boolean(config?.tiersConfigured);
  const schoolYearLocked = Boolean(config?.schoolYearLocked);
  let invoicingBlockedReason = '';
  if (!qbConnected) invoicingBlockedReason = 'Connect QuickBooks above before turning on invoicing.';
  else if (isDirty) invoicingBlockedReason = 'Save your changes first.';
  else if (!tiersConfigured) invoicingBlockedReason = 'Save your fee levels first — invoicing can’t be turned on until you do.';
  const rowTarget = touch ? '44px' : '36px';

  return (
    <div id="classes-invoicing-settings" style={{ ...cardStyle, padding: 0, overflow: 'hidden', scrollMarginTop: '16px' }}>
      <div style={{ padding: '16px 20px', borderBottom: `1px solid ${colors.line}` }}>
        <h2 ref={headingRef} tabIndex={-1} style={{ ...cardHeaderTitleStyle, outline: 'none' }}>Classes &amp; invoicing</h2>
      </div>

      <div style={{ padding: '20px' }}>
        {loading && !config && (
          <div aria-hidden="true" style={{ height: '120px', backgroundColor: colors.page, borderRadius: '8px' }} />
        )}
        {loadError && !config && <Notice tone="error" onRetry={load}>Couldn&apos;t load class settings. {loadError}</Notice>}

        {config && (
          <>
            <form onSubmit={handleSave} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
              {!tiersConfigured && (
                <Notice tone="info">
                  These are suggested fee levels. Save them to confirm — invoicing can&apos;t be turned on until you do.
                </Notice>
              )}
              <fieldset style={{ border: 'none', margin: 0, padding: 0, minWidth: 0 }}>
                <legend style={{ ...fieldLabelStyle, padding: 0 }}>Registration fee levels</legend>
                <p style={{ ...helpTextStyle, marginTop: 0, marginBottom: '10px' }}>
                  A one-time fee per student each school year. Each class uses one level.
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {tiers.map((row, index) => (
                    <div key={row.id} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
                      <input
                        type="text"
                        aria-label={`Fee level ${index + 1} name`}
                        value={row.label}
                        onChange={(e) => updateTier(row.id, { label: e.target.value })}
                        placeholder="Name, e.g. Standard"
                        style={{ ...inputStyle, flex: '2 1 160px', width: 'auto' }}
                      />
                      <div style={{ position: 'relative', flex: '1 1 120px' }}>
                        <span
                          aria-hidden="true"
                          style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)', color: colors.textSoft }}
                        >
                          $
                        </span>
                        <input
                          type="text"
                          inputMode="decimal"
                          aria-label={`Fee level ${index + 1} amount in dollars`}
                          value={row.amount}
                          onChange={(e) => updateTier(row.id, { amount: e.target.value })}
                          placeholder="75.00"
                          style={{ ...inputStyle, paddingLeft: '28px', fontVariantNumeric: 'tabular-nums' }}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => removeTier(row.id)}
                        disabled={tiers.length <= 1}
                        aria-label={`Remove fee level ${row.label || index + 1}`}
                        style={{
                          background: 'none',
                          border: `1px solid ${colors.border}`,
                          borderRadius: '8px',
                          color: colors.textBody,
                          fontSize: '20px',
                          lineHeight: 1,
                          minWidth: rowTarget,
                          minHeight: rowTarget,
                          cursor: tiers.length <= 1 ? 'not-allowed' : 'pointer',
                          opacity: tiers.length <= 1 ? 0.5 : 1
                        }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: '10px' }}>
                  <Button variant="secondary" size={btnSize} onClick={addTier}>Add a fee level</Button>
                </div>
              </fieldset>

              {tiers.length > 0 && (
                <fieldset style={{ border: 'none', margin: 0, padding: 0, minWidth: 0 }}>
                  <legend style={{ ...fieldLabelStyle, padding: 0 }}>Default for new classes</legend>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                    {tiers.map((row, index) => (
                      <label
                        key={row.id}
                        style={{ display: 'flex', alignItems: 'center', gap: '10px', minHeight: rowTarget, fontSize: '14px' }}
                      >
                        <input
                          type="radio"
                          name="default-registration-fee-level"
                          checked={defaultTier === row.id}
                          onChange={() => setDefaultTier(row.id)}
                        />
                        {row.label.trim() || `Fee level ${index + 1}`}
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}

              <div>
                <label htmlFor="class-school-year-month" style={fieldLabelStyle}>School year starts in</label>
                <select
                  id="class-school-year-month"
                  value={startMonth}
                  onChange={(e) => { setStartMonth(e.target.value); setMonthError(''); }}
                  disabled={schoolYearLocked}
                  aria-describedby={monthError ? 'class-school-year-help class-school-year-error' : 'class-school-year-help'}
                  aria-invalid={monthError ? 'true' : undefined}
                  style={inputStyle}
                >
                  {MONTHS.map((name, index) => (
                    <option key={name} value={String(index + 1)}>{name}</option>
                  ))}
                </select>
                <p id="class-school-year-help" style={helpTextStyle}>
                  {schoolYearLine(startMonth)} The registration fee is charged once per school year.
                  {schoolYearLocked && ' The school year start month can’t change once registration fees exist.'}
                </p>
                {monthError && (
                  <p id="class-school-year-error" role="alert" style={{ margin: '4px 0 0', fontSize: '13px', color: colors.danger }}>
                    {monthError}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="class-invoice-lead-days" style={fieldLabelStyle}>
                  Days before each class to invoice, when invoicing in advance
                </label>
                <input
                  id="class-invoice-lead-days"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={14}
                  step={1}
                  value={leadDays}
                  onChange={(e) => setLeadDays(e.target.value)}
                  aria-describedby="class-invoice-lead-help"
                  style={{ ...inputStyle, maxWidth: '160px' }}
                />
                <p id="class-invoice-lead-help" style={helpTextStyle}>A whole number from 0 to 14.</p>
              </div>

              {saveError && <Notice tone="error" onDismiss={() => setSaveError('')}>{saveError}</Notice>}

              <div>
                <Button type="submit" size={btnSize} disabled={saving || (!isDirty && tiersConfigured)}>
                  {saving ? 'Saving…' : tiersConfigured ? 'Save class settings' : 'Save fee levels'}
                </Button>
              </div>
            </form>

            <div style={{ borderTop: `1px solid ${colors.line}`, marginTop: '24px', paddingTop: '20px' }}>
              <h3 style={{ ...cardHeaderTitleStyle, marginBottom: '8px' }}>Invoicing</h3>
              <p style={{ margin: '0 0 12px', fontSize: '14px', fontWeight: 600, color: invoicingOn ? colors.success : colors.textBody }}>
                {invoicingOn ? 'Invoicing is ON' : 'Invoicing is OFF'}
              </p>
              {invoicingOn && !qbConnected && (
                <Notice tone="warning" style={{ marginBottom: '12px' }}>
                  QuickBooks isn&apos;t connected, so nothing is being sent. Reconnect QuickBooks above.
                </Notice>
              )}
              {invoicingOn ? (
                <Button variant="dangerSoft" size={btnSize} onClick={() => setInvoicing(false)} disabled={switching}>
                  {switching ? 'Working…' : 'Turn off invoicing'}
                </Button>
              ) : (
                <>
                  <Button
                    size={btnSize}
                    onClick={() => setInvoicing(true)}
                    disabled={switching || Boolean(invoicingBlockedReason)}
                    aria-describedby={invoicingBlockedReason ? 'class-invoicing-reason' : undefined}
                  >
                    {switching ? 'Working…' : 'Turn on invoicing…'}
                  </Button>
                  {invoicingBlockedReason && (
                    <p id="class-invoicing-reason" style={helpTextStyle}>
                      {invoicingBlockedReason}
                    </p>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default ClassBillingSettings;
