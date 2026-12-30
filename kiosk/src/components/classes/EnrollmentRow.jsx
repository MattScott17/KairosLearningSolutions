import { textSize, radius } from '../../styles/scale';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import MoreMenu from '../admin/MoreMenu';
import { ENROLLMENT_STATUS } from './statusLabels';
import { colors } from '@shared/colors.mjs';

// Explanation codes that mean something is actually wrong (worth amber).
// Everything else — e.g. being on the waitlist — is just information.
const PROBLEM_CODES = ['fee_void', 'quickbooks_disconnected'];

// One student's row on the class roster. Actions are status-specific and the
// roster implements them (see ClassRosterModal's handleAction); this component
// only decides which to offer.
const EnrollmentRow = ({ enrollment, busy, busyLabel, isMobile, btnSize = 'sm', promoteBlockedReason, onAction }) => {
  const status = ENROLLMENT_STATUS[enrollment.status] || { label: 'Status unknown', tone: 'neutral' };
  const name = enrollment.studentName;
  const explanation = enrollment.explanation;
  const fire = (key) => () => onAction(key, enrollment);

  const dropItem = { label: 'Drop…', danger: true, disabled: busy, onClick: fire('drop') };
  const historyItem = { label: 'History', disabled: busy, onClick: fire('history') };
  const menu = (items) => (
    <MoreMenu size={btnSize} ariaLabel={`More actions for ${name}`} items={items} />
  );
  const historyButton = (
    <Button variant="secondary" size={btnSize} disabled={busy} onClick={fire('history')} aria-label={`History for ${name}`}>
      History
    </Button>
  );

  const feeVoided = Boolean(explanation && explanation.code === 'fee_void');
  // Only an invoice that really exists in QuickBooks can be re-sent.
  const canResend = enrollment.feeInvoiceStatus === 'created' || enrollment.feeInvoiceStatus === 'sent';
  // The buttons below show the busy label themselves; otherwise it gets its own status.
  let buttonShowsBusy = false;

  let actions = null;
  if (enrollment.status === 'pending_payment') {
    buttonShowsBusy = feeVoided
      ? busyLabel === 'Re-issuing…'
      : canResend && busyLabel === 'Resending…';
    actions = (
      <>
        {feeVoided && (
          <Button
            variant="secondary"
            size={btnSize}
            disabled={busy}
            aria-label={`Re-issue fee invoice for ${name}`}
            onClick={fire('reissue')}
          >
            {busy && busyLabel === 'Re-issuing…' ? busyLabel : 'Re-issue fee invoice'}
          </Button>
        )}
        {!feeVoided && canResend && (
          <Button
            variant="secondary"
            size={btnSize}
            disabled={busy}
            aria-label={`${enrollment.feeInvoiceStatus === 'created' ? 'Send' : 'Resend'} invoice to ${name}`}
            onClick={fire('resend')}
          >
            {busy && busyLabel === 'Resending…' ? busyLabel : (enrollment.feeInvoiceStatus === 'created' ? 'Send invoice' : 'Resend invoice')}
          </Button>
        )}
        {menu([
          { label: 'Waive registration fee…', disabled: busy, onClick: fire('waive') },
          { label: 'Activate without payment…', disabled: busy, onClick: fire('activate') },
          dropItem,
          historyItem
        ])}
      </>
    );
  } else if (enrollment.status === 'waitlisted') {
    actions = (
      <>
        <Button
          variant="secondary"
          size={btnSize}
          disabled={busy || Boolean(promoteBlockedReason)}
          aria-label={`Promote ${name} from the waitlist`}
          aria-describedby={promoteBlockedReason ? `promote-reason-${enrollment.id}` : undefined}
          onClick={fire('promote')}
        >
          Promote
        </Button>
        {menu([dropItem, historyItem])}
      </>
    );
  } else if (enrollment.status === 'active') {
    actions = menu([
      dropItem,
      enrollment.billingEnabled
        ? { label: 'Turn billing off', disabled: busy, onClick: fire('billing_off') }
        : { label: 'Turn billing on', disabled: busy, onClick: fire('billing_on') },
      historyItem
    ]);
  } else if (enrollment.status === 'dropped') {
    actions = (
      <>
        <Button
          variant="secondary"
          size={btnSize}
          disabled={busy}
          aria-label={`Re-enroll ${name}`}
          onClick={fire('reinstate')}
        >
          Re-enroll
        </Button>
        {historyButton}
      </>
    );
  }

  const blockedReason = enrollment.status === 'waitlisted' ? promoteBlockedReason : null;

  return (
    <li
      style={{
        listStyle: 'none',
        display: 'flex',
        flexDirection: isMobile ? 'column' : 'row',
        alignItems: isMobile ? 'stretch' : 'center',
        justifyContent: 'space-between',
        gap: '12px',
        padding: '12px 14px',
        backgroundColor: colors.panel,
        border: `1px solid ${colors.line}`,
        borderRadius: radius.box,
        opacity: busy ? 0.7 : 1
      }}
    >
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <span style={{ fontWeight: 600, color: colors.text, overflowWrap: 'anywhere' }}>{name}</span>
          <Badge tone={status.tone}>{status.label}</Badge>
          {enrollment.source === 'public' && <Badge tone="info">Registered online</Badge>}
        </div>
        <div style={{ fontSize: textSize.note, color: colors.textSoft, marginTop: '2px', overflowWrap: 'anywhere' }}>
          {enrollment.familyEmail}
        </div>
        {blockedReason ? (
          // The one helper for a waitlisted row that cannot be promoted yet.
          <div id={`promote-reason-${enrollment.id}`} style={{ fontSize: textSize.note, color: colors.textMuted, marginTop: '4px' }}>
            {blockedReason}
          </div>
        ) : (
          explanation && explanation.message && (
            <div
              style={{
                fontSize: textSize.note,
                color: explanation.blocked && PROBLEM_CODES.includes(explanation.code) ? colors.warning : colors.textSoft,
                marginTop: '4px'
              }}
            >
              {explanation.message}
            </div>
          )
        )}
      </div>
      {actions && (
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center', flexShrink: 0 }}>
          {busy && busyLabel && !buttonShowsBusy && (
            <span role="status" style={{ fontSize: textSize.note, color: colors.textMuted }}>{busyLabel}</span>
          )}
          {actions}
        </div>
      )}
    </li>
  );
};

export default EnrollmentRow;
