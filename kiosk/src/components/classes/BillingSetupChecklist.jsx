import { textSize, radius } from '../../styles/scale';
import Button from '../ui/Button';
import useAdminLayout from '../admin/useAdminLayout';
import { cardStyle, cardHeaderTitleStyle } from '../../styles/common';
import { colors } from '@shared/colors.mjs';

const Step = ({ number, done, title, detail, action }) => (
  <li
    style={{
      display: 'flex',
      alignItems: 'center',
      gap: '12px',
      flexWrap: 'wrap',
      padding: '10px 12px',
      backgroundColor: colors.panel,
      border: `1px solid ${colors.line}`,
      borderRadius: radius.box
    }}
  >
    <span
      aria-hidden="true"
      style={{
        width: '28px',
        height: '28px',
        borderRadius: radius.round,
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        fontSize: textSize.body,
        fontWeight: 700,
        flexShrink: 0,
        backgroundColor: done ? colors.successTint : colors.page,
        color: done ? colors.success : colors.textBody
      }}
    >
      {done ? '✓' : number}
    </span>
    <div style={{ flex: 1, minWidth: '160px' }}>
      <div style={{ fontSize: textSize.body, fontWeight: 600, color: colors.text }}>
        {title}
        <span style={{ fontWeight: 500, color: done ? colors.success : colors.textMuted }}>
          {' '}— {done ? 'done' : 'not done yet'}
        </span>
      </div>
      {detail && <div style={{ fontSize: textSize.note, color: colors.textMuted, overflowWrap: 'anywhere' }}>{detail}</div>}
    </div>
    {action}
  </li>
);

// Onboarding card shown while invoicing is off. State comes straight from
// the billing config; the actual switch lives in Settings.
const BillingSetupChecklist = ({ config, onOpenSettings, onPreview, previewDone, previewing = false }) => {
  const { btnSize } = useAdminLayout();
  const tiers = config?.tiers || [];
  const tiersText = tiers.map((tier) => `${tier.label} ${tier.amount?.display || ''}`.trim()).join(' · ');
  const tiersDone = Boolean(config?.tiersConfigured);

  return (
    <div style={cardStyle}>
      <h2 style={{ ...cardHeaderTitleStyle, marginBottom: '12px' }}>Set up invoicing</h2>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <Step
          number={1}
          done={Boolean(config?.quickbooksConnected)}
          title="QuickBooks connected"
          action={!config?.quickbooksConnected && (
            <Button variant="secondary" size={btnSize} onClick={onOpenSettings}>Open Settings</Button>
          )}
        />
        <Step
          number={2}
          done={tiersDone}
          title="Registration fee levels set"
          detail={tiersDone
            ? tiersText
            : `Fee levels not saved yet${tiersText ? ` — suggested: ${tiersText}` : '. Add at least one fee level in Settings.'}`}
          action={!tiersDone && (
            <Button variant="secondary" size={btnSize} onClick={onOpenSettings}>Open Settings</Button>
          )}
        />
        <Step
          number={3}
          done={Boolean(previewDone)}
          title="Preview a billing run"
          detail="See which invoices would be created. Nothing is sent."
          action={(
            <Button variant="secondary" size={btnSize} onClick={onPreview} disabled={previewing}>
              {previewing ? 'Checking…' : (previewDone ? 'Preview again' : 'Preview now')}
            </Button>
          )}
        />
        <Step
          number={4}
          done={Boolean(config?.classBillingEnabled)}
          title="Turn on invoicing"
          detail="The switch is in Settings, under Classes & invoicing."
          action={!config?.classBillingEnabled && (
            <Button variant="secondary" size={btnSize} onClick={onOpenSettings}>Open Settings</Button>
          )}
        />
      </ol>
    </div>
  );
};

export default BillingSetupChecklist;
