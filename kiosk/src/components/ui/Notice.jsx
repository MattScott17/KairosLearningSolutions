import { useEffect, useRef } from 'react';
import Button from './Button';
import { colors } from '@shared/colors.mjs';

const TONES = {
  error: { bg: colors.dangerTint, border: colors.dangerBorder, color: colors.danger, icon: '⚠' },
  success: { bg: colors.successTint, border: colors.successBorder, color: colors.success, icon: '✓' },
  warning: { bg: colors.warningTint, border: colors.warningBorder, color: colors.warning, icon: '⚠' },
  info: { bg: colors.infoTint, border: colors.infoBorder, color: colors.info, icon: 'ℹ' }
};

// Inline banner: icon + message, optional Retry and dismiss. Errors use
// role="alert" (announced immediately); other tones use role="status".
const Notice = ({ tone = 'error', onRetry, onDismiss, style, scrollIntoView = true, children }) => {
  const t = TONES[tone];
  const ref = useRef(null);

  // An error that appears below the fold (inside a long modal or roster) must
  // not go unseen: bring it into view when it shows up.
  useEffect(() => {
    if (scrollIntoView && tone === 'error' && ref.current && typeof ref.current.scrollIntoView === 'function') {
      ref.current.scrollIntoView({ block: 'nearest' });
    }
    // Once per appearance, not on every re-render of the same message.
  }, [tone, scrollIntoView]);

  return (
    <div
      ref={ref}
      role={tone === 'error' ? 'alert' : 'status'}
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: '10px',
        padding: '12px 14px',
        borderRadius: '10px',
        border: `1px solid ${t.border}`,
        backgroundColor: t.bg,
        color: t.color,
        fontSize: '14px',
        lineHeight: 1.4,
        ...style
      }}
    >
      <span aria-hidden="true" style={{ fontWeight: 700 }}>{t.icon}</span>
      <div style={{ flex: 1 }}>{children}</div>
      {onRetry && (
        <Button size="sm" variant="secondary" onClick={onRetry}>Retry</Button>
      )}
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss"
          style={{
            background: 'none',
            border: 'none',
            color: 'inherit',
            fontSize: '20px',
            lineHeight: 1,
            cursor: 'pointer',
            minWidth: '36px',
            minHeight: '36px'
          }}
        >
          ×
        </button>
      )}
    </div>
  );
};

export default Notice;
