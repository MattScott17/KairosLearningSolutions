import { textSize, radius } from '../../styles/scale';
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
  borderRadius: radius.box,
  textAlign: 'left',
  cursor: 'pointer',
  fontSize: textSize.roomy,
  fontWeight: active ? 700 : 500,
  transition: 'background-color 0.15s'
});

