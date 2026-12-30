import { textSize, radius } from '../../styles/scale';
import { colors } from '@shared/colors.mjs';

// Shared button. Replaces the ~9 hand-rolled inline button recipes; keep new
// buttons on this so size, color and touch-target behavior stay consistent.
const VARIANTS = {
  primary: { backgroundColor: colors.brand, color: 'white', border: `1px solid ${colors.brand}` },
  secondary: { backgroundColor: 'white', color: colors.textBody, border: `1px solid ${colors.border}` },
  danger: { backgroundColor: colors.danger, color: 'white', border: `1px solid ${colors.danger}` },
  dangerSoft: { backgroundColor: colors.dangerTint, color: colors.danger, border: `1px solid ${colors.dangerBorder}` },
  ghost: { backgroundColor: 'transparent', color: colors.textBody, border: '1px solid transparent' },
  outline: { backgroundColor: 'white', color: colors.brand, border: `1px solid ${colors.brand}` },
  // On the green bars.
  onBrand: { backgroundColor: 'rgba(255,255,255,0.15)', color: 'white', border: '1px solid rgba(255,255,255,0.3)' }
};

const SIZES = {
  sm: { padding: '6px 12px', fontSize: textSize.note, minHeight: '36px', borderRadius: radius.box },
  md: { padding: '10px 18px', fontSize: textSize.roomy, minHeight: '44px', borderRadius: radius.box },
  lg: { padding: '16px 24px', fontSize: textSize.heading, minHeight: '56px', borderRadius: radius.card },
  // The big clock in and clock out buttons.
  xl: { padding: '28px 24px', fontSize: textSize.big, minHeight: '88px', borderRadius: radius.dialog }
};

const Button = ({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  type = 'button',
  disabled = false,
  className,
  style,
  children,
  ...rest
}) => {
  const disabledStyle = disabled && variant === 'onBrand'
    ? { opacity: 0.5, cursor: 'not-allowed' }
    : disabled
    ? { backgroundColor: colors.line, color: colors.textSoft, border: `1px solid ${colors.line}`, cursor: 'not-allowed' }
    : { cursor: 'pointer' };

  return (
    <button
      type={type}
      disabled={disabled}
      className={className ? `ui-btn ${className}` : 'ui-btn'}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: '8px',
        fontWeight: 600,
        fontFamily: 'inherit',
        width: fullWidth ? '100%' : undefined,
        ...SIZES[size],
        ...VARIANTS[variant],
        ...disabledStyle,
        ...style
      }}
      {...rest}
    >
      {children}
    </button>
  );
};

export default Button;
