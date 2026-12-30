import { colors } from '@shared/colors.mjs';

// Shared inline style helpers for the tutor/kiosk dashboard.
export const navItemStyle = (active) => ({
  width: '100%',
  minHeight: '48px',
  padding: '12px 16px',
  boxSizing: 'border-box',
  backgroundColor: active ? 'white' : 'rgba(255,255,255,0.1)',
  color: active ? colors.brand : 'white',
  border: 'none',
  borderLeft: `4px solid ${active ? colors.brandLight : 'transparent'}`,
  borderRadius: '10px',
  textAlign: 'left',
  cursor: 'pointer',
  fontSize: '15px',
  fontWeight: active ? 700 : 500,
  transition: 'background-color 0.15s'
});

export const buttonStyle = {
  width: '100%',
  padding: '28px 24px',
  borderRadius: '16px',
  border: 'none',
  fontSize: '28px',
  fontWeight: 600,
  cursor: 'pointer',
  transition: 'background-color 0.15s',
  WebkitTapHighlightColor: 'transparent'
};
