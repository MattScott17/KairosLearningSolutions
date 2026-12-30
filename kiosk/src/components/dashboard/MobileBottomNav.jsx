import { isAdmin } from '../../services/authService';
import { colors } from '@shared/colors.mjs';

const MobileBottomNav = ({ user, currentView, setCurrentView, onViewSchedule, onViewAdmin, onViewClientIntake }) => (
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
    zIndex: 50
  }}>
    <button
      onClick={() => setCurrentView('clockIn')}
      style={{
        flex: 1,
        background: 'none',
        border: 'none',
        padding: '8px 2px', minWidth: 0,
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '2px',
        color: currentView === 'clockIn' || currentView === 'studentSelect' ? colors.brand : colors.textSoft
      }}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <circle cx="12" cy="12" r="10" />
        <polyline points="12 6 12 12 16 14" />
      </svg>
      <span style={{ fontSize: '12px', fontWeight: 500, whiteSpace: 'nowrap' }}>Clock</span>
    </button>
    <button
      onClick={() => setCurrentView('payPeriod')}
      style={{
        flex: 1,
        background: 'none',
        border: 'none',
        padding: '8px 2px', minWidth: 0,
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '2px',
        color: currentView === 'payPeriod' ? colors.brand : colors.textSoft
      }}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
        <line x1="16" y1="2" x2="16" y2="6" />
        <line x1="8" y1="2" x2="8" y2="6" />
        <line x1="3" y1="10" x2="21" y2="10" />
      </svg>
      <span style={{ fontSize: '12px', fontWeight: 500, whiteSpace: 'nowrap' }}>Pay</span>
    </button>
    <button
      onClick={() => setCurrentView('calendar')}
      style={{
        flex: 1,
        background: 'none',
        border: 'none',
        padding: '8px 2px', minWidth: 0,
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '2px',
        color: currentView === 'calendar' ? colors.brand : colors.textSoft
      }}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
        <line x1="3" y1="10" x2="21" y2="10" />
        <line x1="10" y1="4" x2="10" y2="22" />
      </svg>
      <span style={{ fontSize: '12px', fontWeight: 500, whiteSpace: 'nowrap' }}>Calendar</span>
    </button>
    <button
      onClick={() => setCurrentView('floorplan')}
      style={{
        flex: 1,
        background: 'none',
        border: 'none',
        padding: '8px 2px', minWidth: 0,
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '2px',
        color: currentView === 'floorplan' ? colors.brand : colors.textSoft
      }}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M3 7h18" />
        <path d="M6 3h12" />
        <path d="M6 11h12" />
        <path d="M10 15h8" />
        <path d="M10 19h8" />
        <path d="M6 15v4" />
      </svg>
      <span style={{ fontSize: '12px', fontWeight: 500, whiteSpace: 'nowrap' }}>Rooms</span>
    </button>
    <button
      onClick={onViewSchedule}
      style={{
        flex: 1,
        background: 'none',
        border: 'none',
        padding: '8px 2px', minWidth: 0,
        cursor: 'pointer',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '2px',
        color: colors.textSoft
      }}
    >
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
        <line x1="3" y1="10" x2="21" y2="10" />
        <circle cx="8" cy="15" r="1.5" />
        <circle cx="16" cy="15" r="1.5" />
      </svg>
      <span style={{ fontSize: '12px', fontWeight: 500, whiteSpace: 'nowrap' }}>Schedule</span>
    </button>
    {user.isTutor && (
      <button
        onClick={() => setCurrentView('availability')}
        style={{
          flex: 1,
          background: 'none',
          border: 'none',
          padding: '8px 2px', minWidth: 0,
          cursor: 'pointer',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '2px',
          color: currentView === 'availability' ? colors.brand : colors.textSoft
        }}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
          <line x1="3" y1="10" x2="21" y2="10" />
          <line x1="8" y1="14" x2="8" y2="14" strokeLinecap="round" />
          <line x1="12" y1="14" x2="12" y2="14" strokeLinecap="round" />
          <line x1="16" y1="14" x2="16" y2="14" strokeLinecap="round" />
        </svg>
        <span style={{ fontSize: '12px', fontWeight: 500, whiteSpace: 'nowrap' }}>Avail.</span>
      </button>
    )}
    {isAdmin(user) && (
      <button
        onClick={onViewAdmin}
        style={{
          flex: 1,
          background: 'none',
          border: 'none',
          padding: '8px 2px', minWidth: 0,
          cursor: 'pointer',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '2px',
          color: colors.textSoft
        }}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
        <span style={{ fontSize: '12px', fontWeight: 500, whiteSpace: 'nowrap' }}>Admin</span>
      </button>
    )}
    {isAdmin(user) && (
      <button
        onClick={onViewClientIntake}
        style={{
          flex: 1,
          background: 'none',
          border: 'none',
          padding: '8px 2px', minWidth: 0,
          cursor: 'pointer',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '2px',
          color: colors.textSoft
        }}
      >
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.127.96.361 1.903.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.907.339 1.85.573 2.81.7A2 2 0 0 1 22 16.92z" />
        </svg>
        <span style={{ fontSize: '12px', fontWeight: 500, whiteSpace: 'nowrap' }}>Intake</span>
      </button>
    )}
  </div>
);

export default MobileBottomNav;
