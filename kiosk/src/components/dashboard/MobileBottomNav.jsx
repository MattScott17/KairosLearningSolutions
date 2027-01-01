import { textSize } from '../../styles/scale';
import { navItemsFor } from './navItems';
import { colors } from '@shared/colors.mjs';

const MobileBottomNav = ({ user, ...nav }) => (
  <div style={{
    position: 'fixed',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'white',
    borderTop: `1px solid ${colors.line}`,
    display: 'flex',
    justifyContent: 'space-around',
    padding: '8px 0',
    paddingBottom: 'max(8px, env(safe-area-inset-bottom))',
    // Under popups (50), whose buttons sit at the bottom of the phone too.
    zIndex: 40
  }}>
    {navItemsFor(user, { ...nav, phone: true }).map((item) => (
      <button
        key={item.key}
        type="button"
        onClick={item.onClick}
        aria-current={item.current ? 'page' : undefined}
        style={{
          flex: 1,
          background: 'none',
          border: 'none',
          padding: '8px 2px',
          minWidth: 0,
          cursor: 'pointer',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '2px',
          color: item.current ? colors.brand : colors.textSoft
        }}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
          {item.icon}
        </svg>
        <span style={{ fontSize: textSize.small, fontWeight: 500, whiteSpace: 'nowrap' }}>{item.label}</span>
      </button>
    ))}
  </div>
);

export default MobileBottomNav;
