import { colors } from '@shared/colors.mjs';

// Shared button. Replaces the ~9 hand-rolled inline button recipes; keep new
// buttons on this so size, color and touch-target behavior stay consistent.
const VARIANTS = {
  primary: { backgroundColor: colors.brand, color: 'white', border: `1px solid ${colors.brand}` },
  secondary: { backgroundColor: 'white', color: colors.textBody, border: `1px solid ${colors.border}` },
  danger: { backgroundColor: colors.danger, color: 'white', border: `1px solid ${colors.danger}` },
  dangerSoft: { backgroundColor: colors.dangerTint, color: colors.danger, border: `1px solid ${colors.dangerBorder}` },
  ghost: { backgroundColor: 'transparent', color: colors.textBody, border: '1px solid transparent' }
};

const SIZES = {
  sm: { padding: '6px 12px', fontSize: '13px', minHeight: '36px', borderRadius: '8px' },
  md: { padding: '10px 18px', fontSize: '15px', minHeight: '44px', borderRadius: '10px' },
  lg: { padding: '16px 24px', fontSize: '18px', minHeight: '56px', borderRadius: '12px' }
};

const Button = ({
  variant = 'primary',
  size = 'md',
  fullWidth = false,
  type = 'button',
  disabled = false,
  style,
  children,
  ...rest
}) => {
  const disabledStyle = disabled
    ? { backgroundColor: colors.line, color: colors.textSoft, border: `1px solid ${colors.line}`, cursor: 'not-allowed' }
    : { cursor: 'pointer' };

  return (
    <button
      type={type}
      disabled={disabled}
      className="ui-btn"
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
