import { useCallback, useEffect, useMemo, useState } from 'react';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Notice from '../ui/Notice';
import EmptyState from '../ui/EmptyState';
import FilterChips from '../admin/FilterChips';
import MoreMenu from '../admin/MoreMenu';
import useAdminLayout from '../admin/useAdminLayout';
import useConfirm from '../../hooks/useConfirm';
import { cardStyle, cardHeaderTitleStyle, inputStyle } from '../../styles/common';
import {
  listClassInvoices,
  retryClassInvoice,
  resendClassInvoice,
  rebillClassInvoice,
  acknowledgeVoidedInvoice,
  refreshClassInvoiceStatuses,
  runClassBillingNow
} from '../../services/classInvoicingService';
import { getCallableErrorInfo } from '../../services/callableErrors';
import { INVOICE_STATUS, INVOICE_KIND } from './statusLabels';
import BillingSetupChecklist from './BillingSetupChecklist';
import DryRunResultModal from './DryRunResultModal';
import AuditHistoryDrawer from './AuditHistoryDrawer';
import useBusinessZone from '../../hooks/useBusinessZone';
import { dateTimeText } from '@shared/format.mjs';
import { colors } from '@shared/colors.mjs';

const FILTER_OPTIONS = ['needs attention', 'awaiting payment', 'paid', 'all'];
const AWAITING_PAYMENT = ['sent', 'pending', 'syncing'];

const matchesFilter = (invoice, filter) => {
  if (filter === 'needs attention') return Boolean(invoice.needsAttention);
  if (filter === 'awaiting payment') return AWAITING_PAYMENT.includes(invoice.status);
  if (filter === 'paid') return invoice.status === 'paid';
  return true;
};

const summarizeRefresh = (summary) => {
  if (!summary || typeof summary !== 'object') return 'Payment status refreshed.';
  const parts = [];
  if (summary.paid) parts.push(`${summary.paid} paid`);
  if (summary.voided) parts.push(`${summary.voided} void`);
  if (summary.failed) parts.push(`${summary.failed} couldn't be checked`);
  return parts.length > 0 ? `Payment status refreshed: ${parts.join(', ')}.` : 'Payment status refreshed. No changes.';
};

const SkeletonRows = () => (
  <div aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
    {[0, 1, 2].map((i) => (
      <div
        key={i}
        style={{ height: '72px', backgroundColor: colors.page, border: `1px solid ${colors.line}`, borderRadius: '8px' }}
      />
    ))}
  </div>
);

const ClassInvoicesPanel = ({
  user,
  config,
  configLoading = false,
  configError = '',
  isMobile: isMobileProp,
  btnSize: btnSizeProp,
  onConfigChanged,
  onOpenSettings,
  onCountsChanged,
  refreshToken = 0,
  onError,
  onSuccess
}) => {
  const zone = useBusinessZone();
  const layout = useAdminLayout();
  const isMobile = isMobileProp ?? layout.isMobile;
  const btnSize = btnSizeProp ?? layout.btnSize;
  const confirm = useConfirm();

  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [filter, setFilter] = useState(null);
  const [search, setSearch] = useState('');
  const [rowBusy, setRowBusy] = useState({});
  const [refreshing, setRefreshing] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [dryRun, setDryRun] = useState({ open: false, result: null, canRun: false });
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState('');
  const [previewDone, setPreviewDone] = useState(false);
  const [historyInvoice, setHistoryInvoice] = useState(null);

  const invoicingOn = Boolean(config?.classBillingEnabled && config?.quickbooksConnected);
  const offReason = !config?.quickbooksConnected
    ? "QuickBooks isn't connected."
    : 'Invoicing is turned off.';

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const rows = await listClassInvoices(user);
      setInvoices(rows);
      setFilter((current) => {
        if (current) return current;
        return rows.some((r) => r.needsAttention) ? 'needs attention' : 'awaiting payment';
      });
    } catch (err) {
      console.error('Failed to load class invoices:', err);
      setLoadError(getCallableErrorInfo(err).message);
    } finally {
      setLoading(false);
    }
  }, [user]);

  // The page bumps refreshToken (tab selected, roster changed) to ask for a
  // fresh list; the current rows stay on screen while it loads.
  useEffect(() => { load(); }, [load, refreshToken]);

  const reloadAfterChange = async () => {
    await load();
    if (onCountsChanged) onCountsChanged();
  };

  const runRowAction = async (invoice, busyLabel, action, successMessage) => {
    // The acted-on button is disabled while the call runs, which drops
    // keyboard focus: remember it and put it back afterwards.
    const opener = typeof document !== 'undefined' ? document.activeElement : null;
    setRowBusy((prev) => ({ ...prev, [invoice.id]: busyLabel }));
    try {
      const result = await action(invoice.id, user);
      // A retry that failed again is not a success.
      if (result && result.status === 'failed') {
        onError(result.lastError ? `Still failing: ${result.lastError}` : 'The invoice still could not be created.');
      } else {
        onSuccess(successMessage);
      }
    } catch (err) {
      console.error('Invoice action failed:', err);
      onError(getCallableErrorInfo(err).message);
    } finally {
      setRowBusy((prev) => {
        const next = { ...prev };
        delete next[invoice.id];
        return next;
      });
      await reloadAfterChange();
      // After the row has re-rendered: restore focus to the same control, or
      // to the first control left on that row.
      window.requestAnimationFrame(() => {
        if (document.activeElement && document.activeElement !== document.body) return;
        if (opener && opener.isConnected && typeof opener.focus === 'function' && !opener.disabled) {
          opener.focus();
          return;
        }
        const fallback = Array.from(document.querySelectorAll('button[aria-label]'))
          .find((button) => !button.disabled && (button.getAttribute('aria-label') || '').includes(invoice.familyEmail));
        if (fallback) fallback.focus();
      });
    }
  };

  const handleRetry = (invoice) => runRowAction(invoice, 'Retrying…', retryClassInvoice, 'Retrying the invoice in QuickBooks.');
  const handleResend = async (invoice) => {
    // A held invoice was deliberately not emailed; sending is a decision.
    const warnings = [];
    if (invoice.amountMismatch) {
      warnings.push('QuickBooks shows a different total than ours. The family will be emailed the QuickBooks amount. Send it?');
    }
    if (invoice.feeWaived) {
      warnings.push('The registration fee for this invoice was waived. Send it anyway?');
    }
    if (warnings.length === 0 && invoice.status === 'sent') {
      warnings.push(`This emails the invoice to ${invoice.familyEmail} again.`);
    }
    if (warnings.length > 0) {
      const ok = await confirm({
        title: 'Send this invoice?',
        message: warnings.join(' '),
        confirmLabel: 'Send invoice'
      });
      if (!ok) return;
    }
    await runRowAction(
      invoice,
      'Resending…',
      resendClassInvoice,
      invoice.status === 'created' ? 'Invoice emailed.' : 'Invoice email resent.'
    );
  };

  const handleLeaveVoid = async (invoice) => {
    const ok = await confirm({
      title: 'Leave this invoice void?',
      message: 'Mark this voided invoice as handled? It will not be billed again.',
      confirmLabel: 'Leave void'
    });
    if (!ok) return;
    await runRowAction(invoice, 'Saving…', acknowledgeVoidedInvoice, 'Marked as handled. It will not be billed again.');
  };

  const handleRebill = async (invoice) => {
    const ok = await confirm({
      title: 'Bill this period again?',
      message: 'Release these periods so the next billing run invoices them again? Only do this if the voided invoice should be replaced.',
      confirmLabel: 'Bill again'
    });
    if (!ok) return;
    await runRowAction(
      invoice,
      'Releasing…',
      rebillClassInvoice,
      'Released. The next billing run will invoice these periods again.'
    );
  };

  const handleCopyLink = async (invoice) => {
    try {
      await navigator.clipboard.writeText(invoice.payUrl);
      onSuccess('Pay link copied.');
    } catch {
      onError('Could not copy the pay link. Copy it from QuickBooks instead.');
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    try {
      const summary = await refreshClassInvoiceStatuses(user);
      onSuccess(summarizeRefresh(summary));
    } catch (err) {
      console.error('Failed to refresh invoice statuses:', err);
      onError(getCallableErrorInfo(err).message);
    } finally {
      setRefreshing(false);
      await reloadAfterChange();
    }
  };

  const openDryRun = async (canRun) => {
    setPreviewing(true);
    setRunError('');
    try {
      const result = await runClassBillingNow({ dryRun: true }, user);
      setPreviewDone(true);
      setDryRun({ open: true, result, canRun });
    } catch (err) {
      console.error('Billing preview failed:', err);
      onError(getCallableErrorInfo(err).message);
    } finally {
      setPreviewing(false);
    }
  };

  const closeDryRun = () => {
    if (running) return;
    setRunError('');
    setDryRun({ open: false, result: null, canRun: false });
  };

  const confirmAndRun = async () => {
    const count = dryRun.result?.invoices?.length || 0;
    const grandTotal = dryRun.result?.total?.display;
    const message = `This will create ${count} ${count === 1 ? 'invoice' : 'invoices'} totalling ${grandTotal} in QuickBooks and email ${count === 1 ? 'it' : 'them'} to the ${count === 1 ? 'family' : 'families'}. Families pay through QuickBooks; nothing is charged by this app.`;
    const ok = await confirm({
      title: `Create ${count} ${count === 1 ? 'invoice' : 'invoices'}?`,
      message,
      confirmLabel: `Create ${count === 1 ? 'invoice' : 'invoices'}`
    });
    if (!ok) return;

    setRunning(true);
    setRunError('');
    try {
      const result = await runClassBillingNow({ dryRun: false }, user);
      const created = result?.created || 0;
      const more = result?.remaining ? ` ${result.remaining} more will be handled on the next run.` : '';
      onSuccess(`Created ${created} ${created === 1 ? 'invoice' : 'invoices'}.${more}`);
      setRunError('');
      setDryRun({ open: false, result: null, canRun: false });
    } catch (err) {
      console.error('Billing run failed:', err);
      // Shown inside the preview, which stays open: the page-level notice sits behind its backdrop.
      const message = getCallableErrorInfo(err).message;
      setRunError(message);
      onError(message);
    } finally {
      setRunning(false);
      await reloadAfterChange();
      if (onConfigChanged) onConfigChanged();
    }
  };

  const visible = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return invoices.filter((invoice) => {
      if (!matchesFilter(invoice, filter || 'all')) return false;
      if (!needle) return true;
      const haystack = [
        invoice.familyEmail,
        ...(invoice.lines || []).map((line) => line.description)
      ].join(' ').toLowerCase();
      return haystack.includes(needle);
    });
  }, [invoices, filter, search]);

  const headerBusy = refreshing || previewing || running;

  const renderRow = (invoice) => {
    const status = INVOICE_STATUS[invoice.status] || { label: 'Unknown', tone: 'neutral' };
    const kind = INVOICE_KIND[invoice.kind] || 'Invoice';
    const lines = invoice.lines || [];
    const extra = lines.length - 1;
    const busyLabel = rowBusy[invoice.id];
    const synced = invoice.lastSyncedAt && dateTimeText(invoice.lastSyncedAt, zone);
    const metaParts = [];
    if (invoice.quickbooksDocNumber) metaParts.push(`QuickBooks #${invoice.quickbooksDocNumber}`);
    if (synced) metaParts.push(`updated ${synced}`);

    const awaitingDecision = invoice.kind === 'tuition' && invoice.status === 'void' && Boolean(invoice.needsAttention);
    const held = Boolean(invoice.amountMismatch || invoice.feeWaived);
    const heldMessages = [];
    if (invoice.amountMismatch) {
      heldMessages.push('QuickBooks shows a different total than ours. It was not emailed — check the invoice in QuickBooks before sending.');
    }
    if (invoice.feeWaived) {
      heldMessages.push('The registration fee was waived after this invoice reached QuickBooks, so it is on hold and not emailed. Void it in QuickBooks, or send it anyway.');
    }

    const checkQuickbooks = invoice.kind !== 'tuition' && invoice.status === 'void'
      && invoice.qbMayExist === true && Boolean(invoice.needsAttention);

    const primaryAction = (() => {
      if (checkQuickbooks) {
        return (
          <Button
            size={btnSize}
            variant="secondary"
            disabled={Boolean(busyLabel)}
            aria-label={`I've checked QuickBooks: ${invoice.familyEmail}`}
            onClick={() => runRowAction(invoice, 'Saving…', acknowledgeVoidedInvoice, 'Marked as checked.')}
          >
            {busyLabel === 'Saving…' ? busyLabel : "I've checked QuickBooks"}
          </Button>
        );
      }
      if (awaitingDecision) {
        return (
          <>
            <Button
              size={btnSize}
              variant="secondary"
              disabled={Boolean(busyLabel)}
              aria-label={`${busyLabel === 'Releasing…' ? busyLabel : 'Bill again'}: ${invoice.familyEmail}`}
              onClick={() => handleRebill(invoice)}
            >
              {busyLabel === 'Releasing…' ? busyLabel : 'Bill again'}
            </Button>
            <Button
              size={btnSize}
              variant="secondary"
              disabled={Boolean(busyLabel)}
              aria-label={`${busyLabel === 'Saving…' ? busyLabel : 'Leave void'}: ${invoice.familyEmail}`}
              onClick={() => handleLeaveVoid(invoice)}
            >
              {busyLabel === 'Saving…' ? busyLabel : 'Leave void'}
            </Button>
          </>
        );
      }
      if (invoice.status === 'failed') {
        const text = busyLabel || 'Retry';
        return (
          <Button
            size={btnSize}
            variant="secondary"
            disabled={Boolean(busyLabel)}
            aria-label={`${text}: ${invoice.familyEmail}`}
            onClick={() => handleRetry(invoice)}
          >
            {text}
          </Button>
        );
      }
      if (invoice.status === 'created' || invoice.status === 'sent') {
        const text = busyLabel || (invoice.status === 'created' ? 'Send' : 'Resend');
        return (
          <Button
            size={btnSize}
            variant="secondary"
            disabled={Boolean(busyLabel)}
            aria-label={`${text}: ${invoice.familyEmail}`}
            onClick={() => handleResend(invoice)}
          >
            {text}
          </Button>
        );
      }
      return null;
    })();

    return (
      <li
        key={invoice.id}
        style={{
          padding: '12px',
          backgroundColor: colors.panel,
          border: `1px solid ${colors.line}`,
          borderRadius: '8px',
          display: 'flex',
          flexDirection: 'column',
          gap: '8px'
        }}
      >
        <div
          style={{
            display: 'flex',
            flexDirection: isMobile ? 'column' : 'row',
            justifyContent: 'space-between',
            gap: '8px'
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <span style={{ fontWeight: 600, color: colors.text, overflowWrap: 'anywhere' }}>{invoice.familyEmail}</span>
              <Badge tone="neutral">{kind}</Badge>
              <Badge tone={status.tone}>{status.label}</Badge>
            </div>
            {lines[0] && (
              <div style={{ fontSize: '14px', color: colors.textBody, marginTop: '4px' }}>
                {lines[0].description}
                {extra > 0 && ` and ${extra} more`}
              </div>
            )}
          </div>
          <div
            style={{
              fontWeight: 600,
              fontSize: '16px',
              color: colors.text,
              textAlign: isMobile ? 'left' : 'right',
              fontVariantNumeric: 'tabular-nums',
              whiteSpace: 'nowrap'
            }}
          >
            {invoice.total?.display}
          </div>
        </div>

        {metaParts.length > 0 && (
          <div style={{ fontSize: '12px', color: colors.textSoft }}>{metaParts.join(' · ')}</div>
        )}
        {awaitingDecision && (
          <div style={{ fontSize: '13px', color: colors.textSoft }}>Voided — not billed again yet.</div>
        )}
        {!awaitingDecision && invoice.kind === 'tuition' && invoice.status === 'void' && invoice.rebillable && (
          <div style={{ fontSize: '13px', color: colors.textSoft }}>
            Void — this period won&apos;t be billed again unless you choose Bill again.
          </div>
        )}
        {invoice.kind === 'tuition' && invoice.status === 'void' && !invoice.rebillable && invoice.rebilledAt && (
          <div style={{ fontSize: '13px', color: colors.textSoft }}>Released for billing again.</div>
        )}
        {held && (
          <Notice tone="warning">{heldMessages.join(' ')}</Notice>
        )}
        {invoice.lastError && !(held && invoice.status !== 'failed') && (
          <div
            style={{
              fontSize: '13px',
              color: invoice.status === 'failed' ? colors.danger : colors.textSoft,
              overflowWrap: 'anywhere'
            }}
          >
            {invoice.lastError}
          </div>
        )}

        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
          {primaryAction}
          {invoice.quickbooksUrl && (
            <a
              href={invoice.quickbooksUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Open in QuickBooks, invoice for ${invoice.familyEmail} (opens in a new tab)`}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                minHeight: '44px',
                padding: '0 4px',
                fontSize: '14px',
                fontWeight: 600,
                color: colors.brand
              }}
            >
              Open in QuickBooks <span aria-hidden="true">&nbsp;↗</span>
            </a>
          )}
          <MoreMenu
            size={btnSize}
            ariaLabel={`More actions for ${invoice.familyEmail}`}
            items={[
              invoice.rebillable && !awaitingDecision
                ? { label: 'Bill again', disabled: Boolean(busyLabel), onClick: () => handleRebill(invoice) }
                : null,
              invoice.payUrl ? { label: 'Copy pay link', onClick: () => handleCopyLink(invoice) } : null,
              { label: 'History', onClick: () => setHistoryInvoice(invoice) }
            ]}
          />
        </div>
      </li>
    );
  };

  const renderList = () => {
    if (loading && invoices.length === 0) return <SkeletonRows />;
    if (loadError && invoices.length === 0) {
      return <Notice tone="error" onRetry={load}>Couldn&apos;t load invoices. {loadError}</Notice>;
    }
    if (invoices.length === 0) {
      return (
        <EmptyState
          title="No invoices yet"
          description={invoicingOn
            ? 'Invoices appear here when enrollments are billed.'
            : 'Invoices appear here once invoicing is turned on and a billing run creates them.'}
        />
      );
    }
    if (visible.length === 0) {
      return (
        <EmptyState
          title="No invoices match your filters"
          description={search ? 'Try a different search or choose All.' : 'Choose another filter to see more.'}
          action={filter !== 'all' ? <Button variant="secondary" size={btnSize} onClick={() => { setFilter('all'); setSearch(''); }}>Show all</Button> : null}
        />
      );
    }
    return (
      <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {visible.map(renderRow)}
      </ul>
    );
  };

  const buttonsDisabledReason = invoicingOn ? null : offReason;

  // Until the billing settings are known, the page must not claim invoicing
  // is off (or on): say what is happening instead.
  if (!config) {
    if (configError && !configLoading) {
      return <Notice tone="error" onRetry={onConfigChanged}>{configError}</Notice>;
    }
    return (
      <div role="status">
        <span style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>Loading invoices</span>
        <SkeletonRows />
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {Boolean(config.classBillingEnabled) && !config.quickbooksConnected && (
        <Notice tone="warning">
          Invoicing is on, but QuickBooks isn&apos;t connected, so nothing is being sent. Reconnect QuickBooks in Settings.
        </Notice>
      )}
      {!config.classBillingEnabled && (
        <>
          <Notice tone="warning">
            Invoicing is OFF. Enrolling students and online registration still work; nothing is sent to QuickBooks.
          </Notice>
          <BillingSetupChecklist
            config={config}
            onOpenSettings={onOpenSettings}
            onPreview={() => openDryRun(false)}
            previewing={previewing}
            previewDone={previewDone}
          />
        </>
      )}

      <div style={cardStyle}>
        <div
          style={{
            display: 'flex',
            flexDirection: isMobile ? 'column' : 'row',
            justifyContent: 'space-between',
            alignItems: isMobile ? 'stretch' : 'center',
            gap: '12px',
            marginBottom: '12px'
          }}
        >
          <h2 style={cardHeaderTitleStyle}>Invoices</h2>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <Button variant="secondary" size={btnSize} onClick={handleRefresh} disabled={headerBusy}>
              {refreshing ? 'Refreshing…' : 'Refresh payment status'}
            </Button>
            <Button
              variant="secondary"
              size={btnSize}
              onClick={() => openDryRun(false)}
              disabled={headerBusy}
            >
              {previewing ? 'Checking…' : 'Preview next billing run'}
            </Button>
            <Button
              variant="secondary"
              size={btnSize}
              onClick={() => openDryRun(true)}
              disabled={headerBusy || !invoicingOn}
            >
              Run billing now
            </Button>
          </div>
        </div>
        {buttonsDisabledReason && (
          <p style={{ fontSize: '12px', color: colors.textSoft, margin: '0 0 12px' }}>
            Run billing now is unavailable: {buttonsDisabledReason} You can still preview what a run would do.
          </p>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '12px' }}>
          <FilterChips
            label="Filter invoices"
            options={FILTER_OPTIONS}
            value={filter || 'all'}
            onChange={setFilter}
          />
          <div>
            <label
              htmlFor="class-invoices-search"
              style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)' }}
            >
              Search invoices by family email or student
            </label>
            <input
              id="class-invoices-search"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by family email or student"
              style={inputStyle}
            />
          </div>
        </div>

        {loadError && invoices.length > 0 && (
          <div style={{ marginBottom: '12px' }}>
            <Notice tone="error" onRetry={load}>Couldn&apos;t refresh invoices. {loadError}</Notice>
          </div>
        )}

        {renderList()}
      </div>

      <DryRunResultModal
        isOpen={dryRun.open}
        onClose={closeDryRun}
        result={dryRun.result}
        onConfirmRun={dryRun.canRun ? confirmAndRun : undefined}
        busy={running}
        error={runError}
      />

      <AuditHistoryDrawer
        isOpen={Boolean(historyInvoice)}
        onClose={() => setHistoryInvoice(null)}
        user={user}
        title={historyInvoice ? `History — ${historyInvoice.familyEmail}` : 'History'}
        filter={historyInvoice ? { invoiceId: historyInvoice.id } : {}}
      />
    </div>
  );
};

export default ClassInvoicesPanel;
