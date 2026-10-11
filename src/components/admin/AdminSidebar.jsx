import { useEffect, useState } from 'react';
import { format, addDays } from 'date-fns';
import KairosLogo from '../KairosLogo';
import { isAdmin } from '../../services/authService';
import { ADMIN_SECTIONS } from './adminSections';

const NAV_CSS = `
.admin-nav-item { transition: background-color 0.15s; }
.admin-nav-item:not([aria-current="page"]):hover { background-color: rgba(255,255,255,0.14) !important; }
.admin-nav-item:focus-visible, .admin-side-btn:focus-visible { outline: 2px solid #ffffff; outline-offset: -2px; }
.admin-side-btn:hover { background-color: rgba(255,255,255,0.2) !important; }
@media (max-height: 820px) {
  .admin-clock-time { font-size: 32px !important; letter-spacing: -1px !important; }
  .admin-clock-ampm { font-size: 18px !important; }
  .admin-clock-period { margin-top: 4px !important; padding-top: 4px !important; }
  .admin-nav { gap: 2px !important; margin: 8px 0 !important; padding: 8px 0 !important; }
  .admin-nav-item { min-height: 38px !important; padding-top: 4px !important; padding-bottom: 4px !important; }
  .admin-side-btn { min-height: 40px !important; padding: 6px 16px !important; margin-bottom: 6px !important; }
}
`;

const srOnlyStyle = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap'
};

const sideButtonStyle = {
  width: '100%',
  minHeight: '44px',
  padding: '10px 16px',
  backgroundColor: 'rgba(255,255,255,0.1)',
  color: 'white',
  border: 'none',
  borderRadius: '10px',
  fontSize: '15px',
  fontWeight: 500,
  fontFamily: 'inherit',
  cursor: 'pointer',
  marginBottom: '8px',
  display: 'flex',
  alignItems: 'center',
  justifyContent: 'center',
  gap: '8px'
};

// Desktop navigation: clock + pay period on top, ALL admin sections in the
// middle (solid fill + left bar + aria-current on the active one), and
// Client Intake / Back at the bottom. The clock ticks here so the rest of the
// admin panel doesn't re-render every second.
const AdminSidebar = ({ user, activeTab, onNavigate, payPeriod, onBack, onViewClientIntake, badges = {} }) => {
  const [now, setNow] = useState(new Date());

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const hour = now.getHours();
  const minute = now.getMinutes().toString().padStart(2, '0');

  return (
    <div style={{
      width: '300px',
      height: '100vh',
      backgroundColor: '#4e6b35',
      color: 'white',
      padding: '16px 20px',
      display: 'flex',
      flexDirection: 'column',
      flexShrink: 0,
      overflow: 'hidden',
      boxSizing: 'border-box'
    }}>
      <style>{NAV_CSS}</style>
      <div style={{ flexShrink: 0, padding: '0 4px' }}>
        <div style={{ fontSize: '16px', opacity: 0.8 }}>
          {now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
        </div>
        <div style={{ marginTop: '4px', display: 'flex', alignItems: 'baseline' }}>
          <span className="admin-clock-time" style={{ fontSize: '48px', fontWeight: 300, letterSpacing: '-2px' }}>
            {hour % 12 || 12}:{minute}
          </span>
          <span className="admin-clock-ampm" style={{ fontSize: '24px', marginLeft: '8px', opacity: 0.8 }}>
            {hour >= 12 ? 'pm' : 'am'}
          </span>
        </div>
        <div className="admin-clock-period" style={{ marginTop: '8px', paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.2)' }}>
          <div style={{ fontSize: '12px', opacity: 0.7, marginBottom: '4px' }}>Pay Period</div>
          <div style={{ fontSize: '16px', fontWeight: 500 }}>
            {format(payPeriod.start, 'MMM d')} - {format(addDays(payPeriod.end, -1), 'MMM d')}
          </div>
        </div>
      </div>

      <nav
        className="admin-nav"
        aria-label="Admin sections"
        style={{
          flex: 1, minHeight: 0, overflowY: 'auto', margin: '12px 0',
          padding: '12px 0', borderTop: '1px solid rgba(255,255,255,0.2)', borderBottom: '1px solid rgba(255,255,255,0.2)',
          display: 'flex', flexDirection: 'column', gap: '4px'
        }}
      >
        {ADMIN_SECTIONS.map((section) => {
          const active = activeTab === section.id;
          return (
            <button
              key={section.id}
              type="button"
              className="admin-nav-item"
              aria-current={active ? 'page' : undefined}
              onClick={() => onNavigate(section.id)}
              style={{
                width: '100%',
                minHeight: '42px',
                padding: '8px 16px',
                textAlign: 'left',
                fontSize: '15px',
                fontWeight: active ? 700 : 500,
                fontFamily: 'inherit',
                cursor: 'pointer',
                border: 'none',
                borderLeft: `4px solid ${active ? '#a8c47f' : 'transparent'}`,
                borderRadius: '8px',
                backgroundColor: active ? 'white' : 'transparent',
                color: active ? '#3d5429' : 'white',
                flexShrink: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px'
              }}
            >
              {section.label}
              {badges[section.id] > 0 && (
                <>
                  <span
                    aria-hidden="true"
                    style={{
                      fontSize: '12px',
                      fontWeight: 700,
                      padding: '1px 8px',
                      borderRadius: '999px',
                      backgroundColor: active ? '#4e6b35' : 'white',
                      color: active ? 'white' : '#3d5429'
                    }}
                  >
                    {badges[section.id]}
                  </span>
                  <span style={srOnlyStyle}>{` ${badges[section.id]} waiting`}</span>
                </>
              )}
            </button>
          );
        })}
      </nav>

      <div style={{ flexShrink: 0 }}>
        {isAdmin(user) && onViewClientIntake && (
          <button type="button" className="admin-side-btn" onClick={onViewClientIntake} style={sideButtonStyle}>
            Client Intake
          </button>
        )}
        <button type="button" className="admin-side-btn" onClick={onBack} style={sideButtonStyle}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M15 19l-7-7 7-7" />
          </svg>
          Back to Dashboard
        </button>
        <div style={{ paddingTop: '10px' }}>
          <KairosLogo size="sm" className="brightness-0 invert" />
          <p style={{ fontSize: '12px', marginTop: '6px', marginBottom: 0, opacity: 0.7 }}>Admin Panel</p>
        </div>
      </div>
    </div>
  );
};

export default AdminSidebar;
