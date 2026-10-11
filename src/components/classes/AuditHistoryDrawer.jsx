import { useEffect, useState } from 'react';
import Modal from '../Modal';
import Notice from '../ui/Notice';
import EmptyState from '../ui/EmptyState';
import { listClassAuditEvents } from '../../services/enrollmentService';
import { getCallableErrorInfo } from '../../services/callableErrors';

const EVENT_LABELS = {
  enrolled: 'Enrolled',
  enrollment_reinstated: 'Re-enrolled',
  enrollment_dropped: 'Dropped',
  enrollment_activated_override: 'Activated without payment',
  status_changed: 'Status changed',
  billing_toggled: 'Billing turned on/off',
  fee_invoiced: 'Registration fee invoiced',
  fee_waived: 'Registration fee waived',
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
  request_resolved: 'Registration request handled'
};

const eventLabel = (type) => EVENT_LABELS[type] || String(type || 'Event').replace(/_/g, ' ');

const actorLabel = (actor) => {
  const value = String(actor || '');
  if (value.startsWith('owner:')) return 'Staff';
  if (value.startsWith('job:')) return 'Automatic';
  if (value === 'public') return 'Online registration';
  return value || '';
};

// A real instant (ISO timestamp), not a yyyy-MM-dd class date, so a Date is fine.
const formatInstant = (iso) => {
  if (!iso) return '';
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? '' : date.toLocaleString();
};

const SKELETON_ROWS = [0, 1, 2];

// "History" for an enrollment, an invoice or a whole class. Filter is exactly
// one of { enrollmentId } | { invoiceId } | { classId }.
const AuditHistoryDrawer = ({ isOpen, onClose, user, title = 'History', filter }) => {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const requestKey = `${JSON.stringify(filter || {})}:${attempt}`;

  useEffect(() => {
    if (!isOpen || !filter) return undefined;
    let cancelled = false;
    listClassAuditEvents(filter, user)
      .then((events) => { if (!cancelled) setResult({ key: requestKey, events }); })
      .catch((err) => {
        if (!cancelled) setResult({ key: requestKey, error: getCallableErrorInfo(err).message });
      });
    return () => { cancelled = true; };
    // `filter` is an object literal at call sites; requestKey is its stable identity.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, requestKey, user]);

  const current = result && result.key === requestKey ? result : null;

  return (
    <Modal isOpen={isOpen} onClose={onClose} title={title} size="lg" zIndex={60}>
      {!current && (
        <div aria-busy="true" aria-label="Loading history" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {SKELETON_ROWS.map((row) => (
            <div key={row} style={{ height: '56px', borderRadius: '8px', backgroundColor: '#f3f4f6' }} />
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
            const when = formatInstant(event.at);
            return (
              <li
                key={event.id}
                style={{
                  listStyle: 'none',
                  padding: '10px 14px',
                  backgroundColor: '#f9fafb',
                  border: '1px solid #e5e7eb',
                  borderRadius: '8px'
                }}
              >
                <div style={{ fontWeight: 600, color: '#111827' }}>{eventLabel(event.type)}</div>
                <div style={{ fontSize: '13px', color: '#6b7280', marginTop: '2px' }}>
                  {[actor, when].filter(Boolean).join(' · ')}
                </div>
                {event.reason && (
                  <div style={{ fontSize: '14px', color: '#374151', marginTop: '4px', overflowWrap: 'anywhere' }}>
                    Reason: {event.reason}
                  </div>
                )}
                {event.quickbooksInvoiceId && (
                  <div style={{ fontSize: '13px', color: '#6b7280', marginTop: '4px' }}>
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
