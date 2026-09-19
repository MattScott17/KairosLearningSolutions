import KairosLogo from '../KairosLogo';
import { isAdmin } from '../../services/authService';
import { navItemStyle } from './styles';

const Sidebar = ({ user, now, activeEntry, elapsed, isMobile, isDesktop, currentView, setCurrentView, onViewSchedule, onViewAdmin, onViewClientIntake }) => {
  const hour = now.getHours();
  const minute = now.getMinutes().toString().padStart(2, '0');
  const isPM = hour >= 12;
  const displayHour = hour % 12 || 12;

  return (

  <div style={{
    width: isMobile ? '100%' : isDesktop ? '400px' : '300px',
    height: isMobile ? 'auto' : '100vh',
    backgroundColor: '#4e6b35',
    color: 'white',
    padding: isMobile ? '20px' : isDesktop ? '32px' : '24px',
    display: 'flex',
    flexDirection: 'column',
    flexShrink: 0,
    overflow: 'hidden',
    boxSizing: 'border-box'
  }}>
    <div style={{
      display: 'flex',
      flexDirection: isMobile ? 'row' : 'column',
      justifyContent: isMobile ? 'space-between' : 'flex-start',
      alignItems: isMobile ? 'center' : 'flex-start'
    }}>
      <div>
        <div style={{ fontSize: isMobile ? '16px' : isDesktop ? '20px' : '18px', opacity: 0.8 }}>
          {now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
        </div>
        <div style={{ marginTop: '8px', display: 'flex', alignItems: 'baseline' }}>
          <span style={{ fontSize: isMobile ? '56px' : isDesktop ? '96px' : '80px', fontWeight: 300, letterSpacing: '-2px' }}>
            {displayHour}:{minute}
          </span>
          <span style={{ fontSize: isMobile ? '22px' : isDesktop ? '36px' : '28px', marginLeft: '8px', opacity: 0.8 }}>
            {isPM ? 'pm' : 'am'}
          </span>
        </div>
      </div>

      {/* Clock In Status - inline on mobile */}
      {activeEntry && isMobile && (
        <div style={{
          padding: '12px 16px',
          backgroundColor: 'rgba(255,255,255,0.1)',
          borderRadius: '12px',
          textAlign: 'right'
        }}>
          <div style={{ fontSize: '10px', textTransform: 'uppercase', letterSpacing: '1px', color: '#8fbc3f' }}>
            Clocked In
          </div>
          <div style={{ fontSize: '24px', fontWeight: 300, fontFamily: 'monospace', marginTop: '4px' }}>
            {elapsed}
          </div>
        </div>
      )}
    </div>

    {/* Clock In Status - block on tablet/desktop */}
    {activeEntry && !isMobile && (
      <div style={{
        marginTop: '24px',
        padding: '18px',
        backgroundColor: 'rgba(255,255,255,0.1)',
        borderRadius: '12px'
      }}>
        <div style={{ fontSize: '12px', textTransform: 'uppercase', letterSpacing: '1px', color: '#8fbc3f' }}>
          Clocked In
        </div>
        <div style={{ fontSize: isDesktop ? '36px' : '32px', fontWeight: 300, fontFamily: 'monospace', marginTop: '8px' }}>
          {elapsed}
        </div>
        <div style={{ fontSize: '14px', opacity: 0.8, marginTop: '8px', textTransform: 'capitalize' }}>
          {activeEntry.type}{activeEntry.studentName && ` • ${activeEntry.studentName}`}
        </div>
      </div>
    )}

    {/* Quick Actions */}
    {!isMobile && (
      <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: '10px' }}>
        <button
          onClick={() => setCurrentView('floorplan')} aria-current={currentView === 'floorplan' ? 'page' : undefined}
          style={navItemStyle(currentView === 'floorplan')}
        >
          Room Availability
        </button>
        <button
          onClick={() => setCurrentView('payPeriod')} aria-current={currentView === 'payPeriod' ? 'page' : undefined}
          style={navItemStyle(currentView === 'payPeriod')}
        >
          View Pay Period
        </button>
        <button
          onClick={() => setCurrentView('calendar')} aria-current={currentView === 'calendar' ? 'page' : undefined}
          style={navItemStyle(currentView === 'calendar')}
        >
          View Calendar
        </button>
        <button
          onClick={onViewSchedule}
          style={navItemStyle(false)}
        >
          Company Schedule
        </button>
        {user.isTutor && (
          <button
          onClick={() => setCurrentView('availability')} aria-current={currentView === 'availability' ? 'page' : undefined}
          style={navItemStyle(currentView === 'availability')}
        >
            My Availability
          </button>
        )}
        {isAdmin(user) && (
          <button
          onClick={onViewAdmin}
          style={navItemStyle(false)}
        >
            Admin Panel
          </button>
        )}
        {isAdmin(user) && (
          <button
          onClick={onViewClientIntake}
          style={navItemStyle(false)}
        >
            Client Intake
          </button>
        )}
      </div>
    )}

    {!isMobile && (
      <div style={{ marginTop: '24px', paddingTop: '24px', borderTop: '1px solid rgba(255,255,255,0.2)' }}>
        <KairosLogo size="sm" className="brightness-0 invert" />
        <p style={{ fontSize: '12px', marginTop: '8px', opacity: 0.9 }}>Time Tracker Kiosk</p>
      </div>
    )}
  </div>
  );
};

export default Sidebar;
