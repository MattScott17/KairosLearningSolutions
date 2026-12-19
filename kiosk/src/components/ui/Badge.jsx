const TONES = {
  neutral: { backgroundColor: '#f3f4f6', color: '#374151' },
  success: { backgroundColor: '#f0fdf4', color: '#166534' },
  warning: { backgroundColor: '#fffbeb', color: '#92400e' },
  danger: { backgroundColor: '#fef2f2', color: '#b91c1c' },
  info: { backgroundColor: '#eff6ff', color: '#1d4ed8' },
  brand: { backgroundColor: '#f0f5e8', color: '#3d5429' }
};

// Non-interactive status pill. Use this instead of a button-looking element
// that does nothing (e.g. the "Tutor ✓" pill).
const Badge = ({ tone = 'neutral', style, children }) => (
  <span
    style={{
      display: 'inline-block',
      padding: '2px 10px',
      borderRadius: '999px',
      fontSize: '12px',
      fontWeight: 600,
      ...TONES[tone],
      ...style
    }}
  >
    {children}
  </span>
);

export default Badge;
