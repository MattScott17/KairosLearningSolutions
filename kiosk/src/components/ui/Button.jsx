// Shared button. Replaces the ~9 hand-rolled inline button recipes; keep new
// buttons on this so size, color and touch-target behavior stay consistent.
const VARIANTS = {
  primary: { backgroundColor: '#4e6b35', color: 'white', border: '1px solid #4e6b35' },
  secondary: { backgroundColor: 'white', color: '#374151', border: '1px solid #d1d5db' },
  danger: { backgroundColor: '#b91c1c', color: 'white', border: '1px solid #b91c1c' },
  dangerSoft: { backgroundColor: '#fef2f2', color: '#b91c1c', border: '1px solid #fecaca' },
  ghost: { backgroundColor: 'transparent', color: '#374151', border: '1px solid transparent' }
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
    ? { backgroundColor: '#e5e7eb', color: '#6b7280', border: '1px solid #e5e7eb', cursor: 'not-allowed' }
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
