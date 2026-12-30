import { textSize } from '../styles/scale';
import { colors } from '@shared/colors.mjs';

// The kiosk is laid out for an iPad on its side. Held upright, it asks to be
// turned. `isUprightTablet` (hooks/useBreakpoint) says when.
const RotateScreen = () => (
  <div style={{
    height: '100vh',
    backgroundColor: colors.brand,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'white',
    padding: '40px',
    textAlign: 'center'
  }}>
    <div style={{ width: '80px', height: '80px', marginBottom: '24px', animation: 'rotate-phone 2s ease-in-out infinite' }}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ width: '100%', height: '100%' }} aria-hidden="true">
        <rect x="5" y="2" width="14" height="20" rx="2" />
        <line x1="12" y1="18" x2="12" y2="18" strokeWidth="2" strokeLinecap="round" />
      </svg>
    </div>
    <h2 style={{ fontSize: textSize.number, fontWeight: 600, marginBottom: '12px' }}>Please Rotate Your Device</h2>
    <p style={{ fontSize: textSize.input, opacity: 0.9 }}>This app works best in landscape mode</p>
    <style>{'@keyframes rotate-phone { 0%, 100% { transform: rotate(0deg); } 50% { transform: rotate(90deg); } }'}</style>
  </div>
);

export default RotateScreen;
