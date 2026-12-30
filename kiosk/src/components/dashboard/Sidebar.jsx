import { textSize, radius } from '../../styles/scale';
import ClockPanel from '../ClockPanel';
import useBreakpoint from '../../hooks/useBreakpoint';
import { navItemsFor } from './navItems';
import { navItemStyle } from './styles';
import { colors } from '@shared/colors.mjs';

const ClockedIn = ({ elapsed, size, style, children }) => (
  <div style={{ backgroundColor: 'rgba(255,255,255,0.1)', borderRadius: radius.card, ...style }}>
    <div style={{ fontSize: textSize.small, textTransform: 'uppercase', letterSpacing: '1px', color: colors.brandLight }}>
      Clocked In
    </div>
    <div style={{ fontSize: size, fontWeight: 300, fontFamily: 'monospace', marginTop: '4px' }}>{elapsed}</div>
    {children}
  </div>
);

const Sidebar = ({ user, now, timezone, activeEntry, elapsed, ...nav }) => {
  const { isMobile, isWide } = useBreakpoint();
  return (
    <ClockPanel
      now={now}
      timezone={timezone}
      beside={activeEntry && <ClockedIn elapsed={elapsed} size="24px" style={{ padding: '12px 16px', textAlign: 'right' }} />}
    >
      {!isMobile && (
        <>
          {activeEntry && (
            <ClockedIn elapsed={elapsed} size={isWide ? '36px' : '32px'} style={{ marginTop: '24px', padding: '18px' }}>
              <div style={{ fontSize: textSize.body, opacity: 0.8, marginTop: '8px', textTransform: 'capitalize' }}>
                {activeEntry.type}{activeEntry.studentName && ` • ${activeEntry.studentName}`}
              </div>
            </ClockedIn>
          )}
          <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '10px' }}>
            {navItemsFor(user, nav).map((item) => (
              <button
                key={item.key}
                type="button"
                onClick={item.onClick}
                aria-current={item.current ? 'page' : undefined}
                style={navItemStyle(item.current)}
              >
                {item.label}
              </button>
            ))}
          </div>
        </>
      )}
    </ClockPanel>
  );
};

export default Sidebar;
