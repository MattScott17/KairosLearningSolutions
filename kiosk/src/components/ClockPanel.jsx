import { textSize, clockSize } from '../styles/scale';
import KairosLogo from './KairosLogo';
import useBreakpoint from '../hooks/useBreakpoint';
import { clockText } from '@shared/format.mjs';
import { colors } from '@shared/colors.mjs';

// The green side of the sign in, sign up and clock in screens: the day, the
// business's time, whatever that screen adds, and the logo. On a phone it is
// the bar across the top, and `beside` sits next to the time.
const ClockPanel = ({ now, timezone, beside, children }) => {
  const { isMobile, isWide } = useBreakpoint();
  const clock = clockText(now, timezone);
  return (
    <div style={{
      width: isMobile ? '100%' : isWide ? '400px' : '300px',
      height: isMobile ? 'auto' : '100vh',
      backgroundColor: colors.brand,
      color: 'white',
      padding: isMobile ? '20px' : isWide ? '32px' : '24px',
      display: 'flex',
      flexDirection: 'column',
      flexShrink: 0,
      overflow: 'hidden',
      boxSizing: 'border-box'
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ fontSize: isMobile ? textSize.input : isWide ? textSize.title : textSize.heading, opacity: 0.9 }}>{clock.day}</div>
          <div style={{ marginTop: '8px', display: 'flex', alignItems: 'baseline' }}>
            <span style={{ fontSize: isMobile ? clockSize.phone : isWide ? clockSize.wide : clockSize.tablet, fontWeight: 300, letterSpacing: '-2px' }}>
              {clock.time}
            </span>
            <span style={{ fontSize: isMobile ? textSize.pageTitle : isWide ? textSize.bigger : textSize.big, marginLeft: '8px', opacity: 0.9 }}>
              {clock.ampm}
            </span>
          </div>
        </div>
        {isMobile && beside}
      </div>

      {children}

      {!isMobile && (
        <div style={{ marginTop: children ? '24px' : 'auto', paddingTop: '24px', borderTop: '1px solid rgba(255,255,255,0.2)' }}>
          <KairosLogo size="sm" className="brightness-0 invert" />
          <p style={{ fontSize: textSize.small, marginTop: '8px', opacity: 0.9 }}>Time Tracker Kiosk</p>
        </div>
      )}
    </div>
  );
};

export default ClockPanel;
