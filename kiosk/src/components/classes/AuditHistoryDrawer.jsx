import { textSize, radius } from '../../styles/scale';
import { useEffect, useState } from 'react';
import Modal from '../Modal';
import Notice from '../ui/Notice';
import EmptyState from '../ui/EmptyState';
import { listClassAuditEvents } from '../../services/enrollmentService';
import { errorText } from '../../services/callableErrors';
import { ENROLLMENT_STATUS } from './statusLabels';
import useBusinessZone from '../../hooks/useBusinessZone';
import { dateTimeText } from '@shared/format.mjs';
import { colors } from '@shared/colors.mjs';

const EVENT_LABELS = {
  enrolled: 'Enrolled',
  enrollment_reinstated: 'Re-enrolled',
  enrollment_dropped: 'Dropped',
  enrollment_activated_override: 'Activated without payment',
  status_changed: 'Status changed',
  billing_toggled: 'Billing turned on/off',
  fee_invoiced: 'Registration fee invoiced',
  fee_waived: 'Registration fee waived',
  fee_raised: 'Registration fee raised (higher fee level)',
  invoice_queued: 'Invoice queued',
  invoice_created: 'Created in QuickBooks',
  invoice_sent: 'Emailed to the family',
  invoice_failed: 'Invoice needs attention',
  invoice_paid: 'Paid',
  invoice_void: 'Void',
  invoice_retried: 'Retried',
  invoice_resent: 'Re-sent',
  amount_mismatch: 'QuickBooks total differs from ours',
  seats_recounted: 'Seat count recounted',
  class_created: 'Class created',
  class_updated: 'Class updated',
  session_cancelled: 'Session cancelled/restored',
  fee_tier_missing: 'Fee level missing',
  request_resolved: 'Registration request handled',
  invoice_rebilled: 'Released for billing again',
  invoice_acknowledged: 'Left void',
  fee_reissued: 'Registration fee re-issued',
  quickbooks_customer_reset: 'QuickBooks customer record refreshed'
};

// Events that are internal bookkeeping and mean nothing to staff.
const HIDDEN_EVENTS = ['registration_honeypot'];

// A reason that is really an internal code (snake_case, no spaces) is never shown.
const looksLikeCode = (value) => /^[a-z][a-z0-9]*(_[a-z0-9]+)+$/.test(String(value || '').trim());

const statusLabel = (value) => (ENROLLMENT_STATUS[value] ? ENROLLMENT_STATUS[value].label : null);

const eventTitle = (event) => {
  const detail = event.detail || {};
  if (event.type === 'status_changed') {
    const from = statusLabel(detail.from);
    const to = statusLabel(detail.to);
    if (from && to) return `Status changed from ${from} to ${to}`;
    if (to) return `Status changed to ${to}`;
  }
  if (event.type === 'billing_toggled') {
    const turnedOn = detail.event === 'BILLING_ENABLED' || detail.to === true || detail.to === 'on';
    const turnedOff = detail.event === 'BILLING_DISABLED' || detail.to === false || detail.to === 'off';
    if (turnedOn) return 'Billing turned on';
    if (turnedOff) return 'Billing turned off';
  }
  return eventLabel(event.type);
};

const eventLabel = (type) => EVENT_LABELS[type] || String(type || 'Event').replace(/_/g, ' ');

const actorLabel = (actor) => {
  const value = String(actor || '');
  if (value.startsWith('owner:')) return 'Staff';
  if (value.startsWith('job:')) return 'Automatic';
  if (value === 'public') return 'Online registration';
  return value || '';
};

const SKELETON_ROWS = [0, 1, 2];

// "History" for an enrollment, an invoice or a whole class. Filter is exactly
// one of { enrollmentId } | { invoiceId } | { classId }.
const AuditHistoryDrawer = ({ isOpen, onClose, user, title = 'History', filter }) => {
  const zone = useBusinessZone();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const requestKey = `${JSON.stringify(filter || {})}:${attempt}`;

  useEffect(() => {
    if (!isOpen || !filter) return undefined;
    let cancelled = false;
    listClassAuditEvents(filter, user)
      .then((events) => { if (!cancelled) setResult({ key: requestKey, events: events.filter((event) => !HIDDEN_EVENTS.includes(event.type)) }); })
      .catch((err) => {
        if (!cancelled) setResult({ key: requestKey, error: errorText(err) });
      });
    return () => { cancelled = true; };
    // `filter` is an object literal at call sites; requestKey is its stable identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, requestKey, user]);

  const current = result && result.key === requestKey ? result : null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="lg" zIndex={60}>
      {!current && (
        <div role="status" aria-busy="true" aria-label="Loading history" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {SKELETON_ROWS.map((row) => (
            <div key={row} style={{ height: '56px', borderRadius: radius.box, backgroundColor: colors.page }} />
          ))}
        </div>
      )}
      {current && current.error && (
        <Notice tone="error" onRetry={() => setAttempt((n) => n + 1)}>{current.error}</Notice>
      )}
      {current && !current.error && current.events.length === 0 && (
        <EmptyState title="No history yet" description="Changes will be listed here as they happen." />
      )}
      {current && !current.error && current.events.length > 0 && (
        <ol style={{ margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {current.events.map((event) => {
            const actor = actorLabel(event.actor);
            const when = event.at && dateTimeText(event.at, zone);
            return (
              <li
                key={event.id}
                style={{
                  listStyle: 'none',
                  padding: '10px 14px',
                  backgroundColor: colors.panel,
                  border: `1px solid ${colors.line}`,
                  borderRadius: radius.box
                }}
              >
                <div style={{ fontWeight: 600, color: colors.text }}>{eventTitle(event)}</div>
                <div style={{ fontSize: textSize.note, color: colors.textSoft, marginTop: '2px' }}>
                  {[actor, when].filter(Boolean).join(' · ')}
                </div>
                {event.reason && !looksLikeCode(event.reason) && (
                  <div style={{ fontSize: textSize.body, color: colors.textBody, marginTop: '4px', overflowWrap: 'anywhere' }}>
                    Reason: {event.reason}
                  </div>
                )}
                {event.quickbooksInvoiceId && (
                  <div style={{ fontSize: textSize.note, color: colors.textSoft, marginTop: '4px' }}>
                    QuickBooks invoice {event.quickbooksInvoiceId}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </Modal>
  );
};

export default AuditHistoryDrawer;
