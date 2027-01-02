import { textSize, radius } from '../../styles/scale';
import { lazy, Suspense, useEffect, useState } from 'react';
import Button from '../ui/Button';
import useConfirm from '../../hooks/useConfirm';
import { getSettings, updateSettings, updateResendApiKey, updateQuickbooksCredentials, getQuickbooksAuthUrl } from '../../services/settingsService';
import { CARD_PAGE_READY } from '@shared/features.mjs';
import { backfillPaymentMethodRequests } from '../../services/paymentMethodService';
import { DEFAULT_PAY_PERIOD_LENGTH, DEFAULT_PAY_PERIOD_START, payPeriodAt, payPeriodsFrom } from '@shared/pay-period.mjs';
import { TIME_ZONE_CHOICES, businessZone } from '@shared/time-zone.mjs';
import { periodText } from '@shared/format.mjs';
import { cardStyle, inputStyle, cardHeaderTitleStyle, autoFitGrid, helpTextStyle, labelStyle } from '../../styles/common';
import useAdminLayout from './useAdminLayout';
import { colors } from '@shared/colors.mjs';
import IconButton from '../ui/IconButton';
import { errorText } from '../../services/callableErrors';
const ClassBillingSettings = lazy(() => import('./ClassBillingSettings'));
const QuickbooksImportCard = lazy(() => import('./QuickbooksImportCard'));

const PayPeriodPreview = ({ startDate, lengthDays, timezone }) => {
  let periods;
  try {
    const settings = { payPeriodStartDate: startDate, payPeriodLengthDays: Number(lengthDays), timezone };
    periods = payPeriodsFrom(payPeriodAt(new Date(), settings), 4, settings);
  } catch {
    return <div style={{ fontSize: textSize.note, color: colors.danger }}>Invalid date</div>;
  }
  return periods.map((period, i) => (
    <div key={period.id} style={{ fontSize: textSize.note, color: colors.textBody, padding: '4px 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
      <span style={{ fontWeight: 500 }}>{periodText(period, 'MMM d, yyyy')}</span>
      {i === 0 && (
        <span style={{ fontSize: textSize.tiny, fontWeight: 600, padding: '1px 6px', backgroundColor: colors.brand, color: 'white', borderRadius: radius.box }}>
          Current
        </span>
      )}
    </div>
  ));
};

// The form drafts live here (initialised from `settings` when the tab opens,
// so leaving the tab discards them — AdminPanel's requestTabChange confirms
// first). `dirtyRef` is how AdminPanel's tab guard learns whether there is
// anything to discard.
const SettingsTab = ({ user, settings, onSettingsSaved, onCancel, dirtyRef, onError, onSuccess, focusClassBilling = false }) => {
  const confirm = useConfirm();
  const { touch, btnSize } = useAdminLayout();
  const [ownerEmail, setOwnerEmail] = useState(settings?.ownerEmail || '');
  const [leadNotifyEmail, setLeadNotifyEmail] = useState(settings?.leadNotifyEmail || '');
  const [tutorSubjects, setTutorSubjects] = useState(settings?.tutorSubjects || []);
  const [newSubject, setNewSubject] = useState('');
  // The real key is never sent to the client — this field is write-only.
  // Left blank means "leave the configured key as-is".
  const [resendApiKey, setResendApiKey] = useState('');
  const [quickbooksClientId, setQuickbooksClientId] = useState('');
  const [quickbooksClientSecret, setQuickbooksClientSecret] = useState('');
  const [connectingQuickbooks, setConnectingQuickbooks] = useState(false);
  const [backfillingPaymentRequests, setBackfillingPaymentRequests] = useState(false);
  const [saving, setSaving] = useState(false);
  const [classBillingDirty, setClassBillingDirty] = useState(false);
  // "Open Settings" from the Invoices checklist sets #classes-invoicing (or the
  // parent passes focusClassBilling): land on the Classes & invoicing card.
  const [focusBilling] = useState(
    () => focusClassBilling || (typeof window !== 'undefined' && window.location.hash === '#classes-invoicing')
  );
  const [payPeriodStartDate, setPayPeriodStartDate] = useState(settings?.payPeriodStartDate || DEFAULT_PAY_PERIOD_START);
  const [payPeriodLengthDays, setPayPeriodLengthDays] = useState(settings?.payPeriodLengthDays || DEFAULT_PAY_PERIOD_LENGTH);

  const [timezone, setTimezone] = useState(businessZone(settings));

  const isDirty = ownerEmail !== (settings?.ownerEmail || '')
    || leadNotifyEmail !== (settings?.leadNotifyEmail || '')
    || JSON.stringify(tutorSubjects) !== JSON.stringify(settings?.tutorSubjects || [])
    || payPeriodStartDate !== (settings?.payPeriodStartDate || DEFAULT_PAY_PERIOD_START)
    || Number(payPeriodLengthDays) !== (settings?.payPeriodLengthDays || DEFAULT_PAY_PERIOD_LENGTH)
    || timezone !== businessZone(settings)
    || resendApiKey.trim() !== ''
    || quickbooksClientId.trim() !== ''
    || quickbooksClientSecret.trim() !== '';

  useEffect(() => {
    dirtyRef.current = isDirty || classBillingDirty;
    return () => { dirtyRef.current = false; };
  }, [isDirty, classBillingDirty, dirtyRef]);

  useEffect(() => {
    if (typeof window === 'undefined' || window.location.hash !== '#classes-invoicing') return;
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }, []);

  const addSubject = () => {
    const trimmed = newSubject.trim();
    if (trimmed && !tutorSubjects.includes(trimmed)) {
      setTutorSubjects((prev) => [...prev, trimmed]);
    }
    setNewSubject('');
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    // Both QuickBooks fields are required together — silently skipping the
    // credential update when only one is filled in would save everything
    // else and still show "Settings saved successfully!", leaving the admin
    // to assume QuickBooks was configured when it wasn't touched at all.
    if (Boolean(quickbooksClientId.trim()) !== Boolean(quickbooksClientSecret.trim())) {
      onError('Enter both the QuickBooks Client ID and Client Secret (or leave both blank to leave QuickBooks unchanged).');
      return;
    }
    setSaving(true);
    try {
      // Only send the fields this form actually edits — `settings` was
      // loaded once (a plain getDoc, not a live subscription), so spreading
      // the rest of it into the write would silently re-save stale values
      // for any field someone else changed elsewhere in the meantime (e.g.
      // leadPhoneScript from ClientIntake, or hasResendApiKey/
      // hasQuickbooksCredentials from a concurrent credentials update).
      // updateSettings writes with merge:true, so omitting a key here
      // leaves it untouched in Firestore.
      const editedFields = {
        ownerEmail,
        leadNotifyEmail,
        tutorSubjects,
        payPeriodStartDate,
        payPeriodLengthDays: Number(payPeriodLengthDays),
        timezone
      };

      // Even among the fields THIS form edits, `settings` can be stale: two
      // admins can both have the Settings tab open. Re-fetch right before
      // writing and warn if any field this save would touch has changed
      // since load (settings has no updatedAt, so compare values directly).
      // strict: a failed read must abort the save — falling back to the
      // defaults would make the comparison below meaningless and push the
      // defaults into AdminPanel's state.
      let latestSettings;
      try {
        latestSettings = await getSettings({ strict: true });
      } catch {
        onError('Could not check the current settings before saving. Check your connection and try again.');
        return;
      }
      const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      const opened = {
        ownerEmail: settings?.ownerEmail || '',
        leadNotifyEmail: settings?.leadNotifyEmail || '',
        tutorSubjects: settings?.tutorSubjects || [],
        payPeriodStartDate: settings?.payPeriodStartDate || DEFAULT_PAY_PERIOD_START,
        payPeriodLengthDays: settings?.payPeriodLengthDays || DEFAULT_PAY_PERIOD_LENGTH,
        timezone: businessZone(settings)
      };
      const changedElsewhere = Object.keys(editedFields).filter((key) => !same(latestSettings[key] ?? null, settings?.[key] ?? null));
      // A box nobody touched here takes the newer value. Only a box both
      // people changed is worth asking about.
      const clobberedFields = changedElsewhere.filter((key) => !same(editedFields[key], opened[key]));
      const show = {
        ownerEmail: setOwnerEmail,
        leadNotifyEmail: setLeadNotifyEmail,
        tutorSubjects: setTutorSubjects,
        payPeriodStartDate: setPayPeriodStartDate,
        payPeriodLengthDays: setPayPeriodLengthDays,
        timezone: setTimezone
      };
      changedElsewhere.filter((key) => !clobberedFields.includes(key)).forEach((key) => {
        editedFields[key] = latestSettings[key];
        show[key](latestSettings[key]);
      });
      if (clobberedFields.length > 0) {
        const proceed = await confirm({
          title: 'Overwrite newer settings?',
          message: 'These settings were changed elsewhere since you opened this page. Saving now will overwrite those changes. Continue anyway?',
          confirmLabel: 'Overwrite',
        });
        if (!proceed) {
          onError('Save cancelled. Reload to see the latest changes before saving.');
          return;
        }
      }

      const newSettings = { ...latestSettings, ...editedFields };
      try {
        await updateSettings(editedFields, user);
      } catch (err) {
        console.error('Failed to save settings:', err);
        onError(`Failed to save settings: ${errorText(err, 'please try again')}`);
        return;
      }
      // The main settings are committed now — hand them to AdminPanel
      // before the credential calls, so a credential failure below can't
      // leave the rest of the admin panel on the pre-save values (and the
      // next Save raising a false "changed elsewhere" prompt).
      onSettingsSaved({ ...newSettings });

      // Each credential update reports its own failure.
      const failures = [];
      if (resendApiKey.trim()) {
        try {
          await updateResendApiKey(resendApiKey.trim(), user);
          newSettings.hasResendApiKey = true;
          setResendApiKey('');
        } catch (err) {
          console.error('Failed to update Resend API key:', err);
          failures.push(`the Resend API key could not be updated (${errorText(err, 'please try again')})`);
        }
      }

      if (quickbooksClientId.trim() && quickbooksClientSecret.trim()) {
        try {
          await updateQuickbooksCredentials(quickbooksClientId.trim(), quickbooksClientSecret.trim(), user);
          newSettings.hasQuickbooksCredentials = true;
          setQuickbooksClientId('');
          setQuickbooksClientSecret('');
        } catch (err) {
          console.error('Failed to update QuickBooks credentials:', err);
          failures.push(`the QuickBooks credentials could not be updated (${errorText(err, 'please try again')})`);
        }
      }

      onSettingsSaved(newSettings);
      if (failures.length) {
        onError(`Settings saved, but ${failures.join(' and ')}.`);
      } else {
        onSuccess('Settings saved successfully!');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleConnectQuickbooks = async () => {
    setConnectingQuickbooks(true);
    onError('');
    try {
      const url = await getQuickbooksAuthUrl(user);
      window.location.href = url;
    } catch (err) {
      console.error('Failed to start QuickBooks connection:', err);
      onError(errorText(err, 'Failed to start QuickBooks connection.'));
      setConnectingQuickbooks(false);
    }
  };

  // One-time migration step: leads already 'scheduled' before this feature
  // shipped were never asked for a payment method (the automatic ask only
  // fires when a lead TRANSITIONS into 'scheduled') — this walks all
  // currently-scheduled leads and asks any family that hasn't already been
  // asked/declined/completed. Safe to run more than once.
  const handleBackfillPaymentRequests = async () => {
    if (!(await confirm({
      title: 'Send payment-method requests?',
      message: 'This sends a payment-method-on-file email to every currently scheduled family that hasn\'t already been asked (or already has one on file, or already told staff they\'ll pay a different way). Families already covered are skipped automatically. Continue?',
      confirmLabel: 'Send emails',
    }))) {
      return;
    }
    setBackfillingPaymentRequests(true);
    onError('');
    try {
      const result = await backfillPaymentMethodRequests(user);
      const failedSuffix = result.failed ? ` ${result.failed} lead(s) failed and were skipped — safe to run again.` : '';
      onSuccess(`Checked ${result.totalScheduledLeads} scheduled lead(s): sent ${result.requested} new payment-method request(s), skipped ${result.skipped} already covered.${failedSuffix}`);
    } catch (err) {
      console.error('Failed to backfill payment method requests:', err);
      onError(errorText(err, 'Failed to backfill payment method requests.'));
    } finally {
      setBackfillingPaymentRequests(false);
    }
  };

  const qbConnectDisabled = connectingQuickbooks || !settings?.hasQuickbooksCredentials;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
    <div style={{ ...cardStyle, padding: 0, overflow: 'hidden' }}>
      <div style={{ padding: '16px 20px', borderBottom: `1px solid ${colors.line}` }}>
        <h2 style={cardHeaderTitleStyle}>Business and integrations</h2>
      </div>
      <form onSubmit={handleSaveSettings} style={{ padding: '20px' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div style={autoFitGrid}>
            <div>
              <label htmlFor="settings-owner-email" style={labelStyle}>
                Owner Email <span style={{ color: colors.danger }}>*</span>
              </label>
              <input
                id="settings-owner-email"
                type="email"
                value={ownerEmail}
                onChange={(e) => setOwnerEmail(e.target.value)}
                style={inputStyle}
                placeholder="owner@example.com"
                required
              />
              <p style={helpTextStyle}>Email where pay period reports will be sent</p>
            </div>

            <div>
              <label htmlFor="settings-lead-email" style={labelStyle}>Lead Notification Email</label>
              <input
                id="settings-lead-email"
                type="email"
                value={leadNotifyEmail}
                onChange={(e) => setLeadNotifyEmail(e.target.value)}
                style={inputStyle}
                placeholder="owner@example.com"
              />
              <p style={helpTextStyle}>
                Where first-session notifications are sent (defaults to Owner Email if blank)
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="settings-new-subject" style={labelStyle}>Manage Subjects</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
              {tutorSubjects.map((subject) => (
                <span
                  key={subject}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    padding: '4px 4px 4px 12px',
                    borderRadius: radius.pill,
                    backgroundColor: colors.brandTint,
                    border: `1px solid ${colors.brandBorder}`,
                    color: colors.brandDark,
                    fontSize: textSize.note,
                    fontWeight: 600
                  }}
                >
                  {subject}
                  <IconButton
                    size={touch ? 36 : 28} color={colors.brandDark}
                    onClick={() => setTutorSubjects((prev) => prev.filter((s) => s !== subject))}
                    label={`Remove ${subject}`}
>×</IconButton>
                </span>
              ))}
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <input
                id="settings-new-subject"
                type="text"
                value={newSubject}
                onChange={(e) => setNewSubject(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  addSubject();
                }}
                style={inputStyle}
                placeholder="Add a subject…"
              />
              <Button size="md" onClick={addSubject} style={{ whiteSpace: 'nowrap' }}>Add</Button>
            </div>
            <p style={helpTextStyle}>
              Shared by tutor availability and the Client Intake subject dropdown
            </p>
          </div>

          <div>
            <label htmlFor="settings-resend-key" style={labelStyle}>
              Resend API Key {settings?.hasResendApiKey && <span style={{ color: colors.success, fontWeight: 400 }}>(configured)</span>}
            </label>
            <input
              id="settings-resend-key"
              type="password"
              value={resendApiKey}
              onChange={(e) => setResendApiKey(e.target.value)}
              style={inputStyle}
              placeholder={settings?.hasResendApiKey ? 'Leave blank to keep current key' : 're_...'}
            />
            <p style={helpTextStyle}>Get your API key from resend.com/api-keys</p>
          </div>

          <div>
            <div style={autoFitGrid}>
              <div>
                <label htmlFor="settings-qb-id" style={labelStyle}>
                  QuickBooks Client ID {settings?.hasQuickbooksCredentials && <span style={{ color: colors.success, fontWeight: 400 }}>(configured)</span>}
                </label>
                <input
                  id="settings-qb-id"
                  type="password"
                  value={quickbooksClientId}
                  onChange={(e) => setQuickbooksClientId(e.target.value)}
                  style={inputStyle}
                  placeholder={settings?.hasQuickbooksCredentials ? 'Leave blank to keep current' : 'Client ID from the Intuit Developer dashboard'}
                />
              </div>
              <div>
                <label htmlFor="settings-qb-secret" style={labelStyle}>QuickBooks Client Secret</label>
                <input
                  id="settings-qb-secret"
                  type="password"
                  value={quickbooksClientSecret}
                  onChange={(e) => setQuickbooksClientSecret(e.target.value)}
                  style={inputStyle}
                  placeholder={settings?.hasQuickbooksCredentials ? 'Leave blank to keep current' : 'Client Secret from the Intuit Developer dashboard'}
                />
              </div>
            </div>
            <p style={{ ...helpTextStyle, marginBottom: '10px' }}>
              Get these from developer.intuit.com under your app's Keys and credentials. Save settings
              after entering both, then use the button below to connect.
            </p>
            <Button variant="secondary" size={btnSize} onClick={handleConnectQuickbooks} disabled={qbConnectDisabled}>
              {settings?.hasQuickbooksConnection ? 'Reconnect to QuickBooks' : 'Connect to QuickBooks'}
              {settings?.hasQuickbooksConnection && <span style={{ color: colors.success, fontWeight: 400 }}> (connected)</span>}
            </Button>

            {settings?.hasQuickbooksConnection && (
              <>
                <p style={{ ...helpTextStyle, marginTop: '14px', marginBottom: '6px' }}>
                  {CARD_PAGE_READY
                    ? 'Emails a payment method link to every scheduled family that hasn\'t been asked, declined, or added one yet. Safe to run more than once.'
                    : 'Payment method emails to families are turned off until the add a card page is tested.'}
                </p>
                <Button variant="secondary" size={btnSize} onClick={handleBackfillPaymentRequests} disabled={!CARD_PAGE_READY || backfillingPaymentRequests}>
                  {backfillingPaymentRequests ? 'Sending…' : 'Ask Existing Scheduled Families for a Payment Method'}
                </Button>
              </>
            )}
          </div>

          <div style={autoFitGrid}>
            <div>
              <label htmlFor="settings-pp-length" style={labelStyle}>Pay Period Length</label>
              <select
                id="settings-pp-length"
                value={payPeriodLengthDays}
                onChange={(e) => setPayPeriodLengthDays(Number(e.target.value))}
                style={inputStyle}
              >
                <option value={7}>Weekly (7 days)</option>
                <option value={14}>Bi-weekly (14 days)</option>
                <option value={30}>Every 30 days</option>
              </select>
            </div>

            <div>
              <label htmlFor="settings-pp-start" style={labelStyle}>Pay Period Reference Date</label>
              <input
                id="settings-pp-start"
                type="date"
                value={payPeriodStartDate}
                onChange={(e) => setPayPeriodStartDate(e.target.value)}
                style={inputStyle}
              />
              <p style={helpTextStyle}>
                The first day of any pay period, usually a Sunday. Every other period is counted from it.
              </p>
            </div>
          </div>

          <div>
            <label htmlFor="settings-timezone" style={labelStyle}>Time Zone</label>
            <select id="settings-timezone" value={timezone} onChange={(e) => setTimezone(e.target.value)} style={inputStyle}>
              {!TIME_ZONE_CHOICES.some((choice) => choice.value === timezone) && <option value={timezone}>{timezone}</option>}
              {TIME_ZONE_CHOICES.map((choice) => <option key={choice.value} value={choice.value}>{choice.label}</option>)}
            </select>
            <p style={helpTextStyle}>
              Used for every clock, shift time, pay period and the 11:59 PM automatic clock out.
            </p>
          </div>

          {/* Live preview of calculated pay periods */}
          {payPeriodStartDate && (
            <div style={{ padding: '14px 16px', backgroundColor: colors.successTint, border: `1px solid ${colors.successBorder}`, borderRadius: radius.box }}>
              <div style={{ fontSize: textSize.note, fontWeight: 600, color: colors.success, marginBottom: '10px' }}>
                Preview — Upcoming Pay Periods
              </div>
              <PayPeriodPreview startDate={payPeriodStartDate} lengthDays={payPeriodLengthDays} timezone={timezone} />
            </div>
          )}
        </div>

        <div style={{ display: 'flex', gap: '12px', marginTop: '24px' }}>
          <Button variant="secondary" size="md" onClick={onCancel} style={{ flex: 1 }}>Cancel</Button>
          <Button type="submit" size="md" disabled={saving} style={{ flex: 1 }}>
            {saving ? 'Saving…' : 'Save Settings'}
          </Button>
        </div>
      </form>
    </div>
    {settings?.hasQuickbooksConnection && (
      <Suspense fallback={null}>
        <QuickbooksImportCard user={user} onError={onError} onSuccess={onSuccess} />
      </Suspense>
    )}
    <Suspense fallback={<p role="status" style={{ color: colors.textMuted }}>Loading class settings…</p>}>
      <ClassBillingSettings user={user} onError={onError} onSuccess={onSuccess} onDirtyChange={setClassBillingDirty} focusOnMount={focusBilling} />
    </Suspense>
    </div>
  );
};

export default SettingsTab;
