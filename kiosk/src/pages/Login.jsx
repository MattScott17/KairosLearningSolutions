import { useEffect, useState } from 'react';
import KairosLogo from '../components/KairosLogo';
import { keepLoginWarm, loginWithPin } from '../services/authService';
import FloorPlan from '../components/rooms/FloorPlan';
import { getSettings } from '../services/settingsService';
import { getTodayInTimezone, normalizeTimezone, subscribeToRoomData } from '../services/roomsService';

const localTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/Los_Angeles';

const Login = ({ onLoginSuccess, onCreateAccount, sessionNotice = '' }) => {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(new Date());
  const [pin, setPin] = useState('');
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const [windowHeight, setWindowHeight] = useState(window.innerHeight);
  const [rightPanel, setRightPanel] = useState('pin');
  const [roomBookings, setRoomBookings] = useState([]);
  const [roomBlocks, setRoomBlocks] = useState([]);
  const [roomTimezone, setRoomTimezone] = useState(localTimezone);

  // Responsive breakpoints - match Dashboard
  const isDesktop = windowWidth > 1200;
  const isMobile = windowWidth <= 600;
  const isTablet = !isMobile && !isDesktop;

  // Dynamic sizing based on viewport height for tablets
  // This ensures the PIN pad fits on smaller tablets like iPad Mini
  const isSmallTablet = isTablet && windowHeight < 800;

  // Calculate dynamic button size based on available height
  // Target: fit logo + title + dots + 4 rows of buttons + create account link
  const getButtonSize = () => {
    if (isMobile) return 64;
    if (isSmallTablet) return Math.min(80, Math.floor((windowHeight - 350) / 5));
    return 100;
  };
  const buttonSize = getButtonSize();

  // Detect portrait orientation on tablet
  const [isPortrait, setIsPortrait] = useState(window.innerHeight > window.innerWidth);

  useEffect(() => {
    const handleOrientationChange = () => {
      setIsPortrait(window.innerHeight > window.innerWidth);
    };
    window.addEventListener('resize', handleOrientationChange);
    window.addEventListener('orientationchange', handleOrientationChange);
    if (window.screen?.orientation) {
      window.screen.orientation.addEventListener('change', handleOrientationChange);
    }
    return () => {
      window.removeEventListener('resize', handleOrientationChange);
      window.removeEventListener('orientationchange', handleOrientationChange);
      if (window.screen?.orientation) {
        window.screen.orientation.removeEventListener('change', handleOrientationChange);
      }
    };
  }, []);

  useEffect(() => {
    const handleResize = () => {
      setWindowWidth(window.innerWidth);
      setWindowHeight(window.innerHeight);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // Keeps the loginWithPin Cloud Function warm while this screen is up so the
  // first PIN of the day isn't slowed by a cold start.
  useEffect(() => keepLoginWarm(), []);

  // Business-timezone date, re-derived on every `now` tick. Used as an effect
  // dependency so the floor-plan subscription is recreated at midnight rather
  // than staying pinned to the previous day's bookings/blocks.
  const todayKey = getTodayInTimezone(roomTimezone);

  useEffect(() => {
    if (rightPanel !== 'floorplan') return undefined;

    let cancelled = false;
    let unsubscribe = () => {};

    const loadRoomData = async () => {
      try {
        const settings = await getSettings();
        if (cancelled) return;

        const timezone = normalizeTimezone(settings?.timezone || localTimezone);
        const today = getTodayInTimezone(timezone);
        setRoomTimezone(timezone);

        unsubscribe = subscribeToRoomData(today, ({ bookings, blocks }) => {
          if (cancelled) return;
          setRoomBookings(bookings);
          setRoomBlocks(blocks);
        });
      } catch (error) {
        console.error('Failed to load room availability:', error);
      }
    };

    loadRoomData();

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [rightPanel, todayKey]);

  const handleNumberClick = (num) => {
    // Without this guard, a fast double-tap on the 4th digit (common on a
    // kiosk touchscreen) can both read the pre-update `pin` from the same
    // stale render before React re-renders the disabled buttons below,
    // firing handlePinEntry (and loginWithPin) twice for what the user
    // experienced as one tap — burning two rate-limited attempts for a
    // single login. Mirrors CreateAccount.jsx's equivalent guard.
    if (loading) return;
    if (pin.length < 4) {
      const newPin = pin + num;
      setPin(newPin);
      if (newPin.length === 4) {
        handlePinEntry(newPin);
      }
    }
  };

  const handleBackspace = () => {
    if (loading) return;
    setPin(pin.slice(0, -1));
  };

  const handlePinEntry = async (enteredPin) => {
    setLoading(true);
    setError('');

    try {
      const user = await loginWithPin(enteredPin);
      onLoginSuccess(user);
    } catch (err) {
      setError(err.message || 'Invalid PIN');
      setPin('');
      setTimeout(() => setError(''), 3000);
    } finally {
      setLoading(false);
    }
  };

  const hour = now.getHours();
  const minute = now.getMinutes().toString().padStart(2, '0');
  const isPM = hour >= 12;
  const displayHour = hour % 12 || 12;

  // Show rotation prompt on tablet in portrait mode
  if (isTablet && isPortrait) {
    return (
      <div style={{
        height: '100vh',
        backgroundColor: '#4e6b35',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        color: 'white',
        padding: '40px',
        textAlign: 'center'
      }}>
        <div style={{
          width: '80px',
          height: '80px',
          marginBottom: '24px',
          animation: 'rotate-phone 2s ease-in-out infinite'
        }}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ width: '100%', height: '100%' }}>
            <rect x="5" y="2" width="14" height="20" rx="2" />
            <line x1="12" y1="18" x2="12" y2="18" strokeWidth="2" strokeLinecap="round" />
          </svg>
        </div>
        <h2 style={{ fontSize: '24px', fontWeight: 600, marginBottom: '12px' }}>
          Please Rotate Your Device
        </h2>
        <p style={{ fontSize: '16px', opacity: 0.9 }}>
          This app works best in landscape mode
        </p>
        <style>{`
          @keyframes rotate-phone {
            0%, 100% { transform: rotate(0deg); }
            50% { transform: rotate(90deg); }
          }
        `}</style>
      </div>
    );
  }

  return (
    <div style={{
      display: 'flex',
      flexDirection: isMobile ? 'column' : 'row',
      height: '100vh',
      overflow: 'hidden'
    }}>
      {/* Left Panel - Time & Branding (matches Dashboard) */}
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
          alignItems: isMobile ? 'center' : 'flex-start',
          flex: isMobile ? 'none' : 1
        }}>
          <div>
            <div style={{ fontSize: isMobile ? '16px' : isDesktop ? '20px' : '18px', opacity: 0.9 }}>
              {now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
            </div>
            <div style={{ marginTop: '8px', display: 'flex', alignItems: 'baseline' }}>
              <span style={{ fontSize: isMobile ? '56px' : isDesktop ? '96px' : '80px', fontWeight: 300, letterSpacing: '-2px' }}>
                {displayHour}:{minute}
              </span>
              <span style={{ fontSize: isMobile ? '22px' : isDesktop ? '36px' : '28px', marginLeft: '8px', opacity: 0.9 }}>
                {isPM ? 'pm' : 'am'}
              </span>
            </div>
          </div>
        </div>

        {!isMobile && (
          <div style={{ marginTop: '24px', paddingTop: '24px', borderTop: '1px solid rgba(255,255,255,0.2)' }}>
            <button
              onClick={() => setRightPanel('floorplan')}
              style={{
                width: '100%',
                marginBottom: '20px',
                padding: '14px 16px',
                backgroundColor: 'rgba(255,255,255,0.15)',
                color: 'white',
                border: '1px solid rgba(255,255,255,0.3)',
                borderRadius: '12px',
                fontSize: '15px',
                fontWeight: 600,
                cursor: 'pointer'
              }}
            >
              Room Availability
            </button>
            <KairosLogo size="sm" className="brightness-0 invert" />
            <p style={{ fontSize: '12px', marginTop: '8px', opacity: 0.9 }}>Time Tracker Kiosk</p>
          </div>
        )}

        {isMobile && (
          <button
            onClick={() => setRightPanel('floorplan')}
            style={{
              marginTop: '16px',
              padding: '12px 14px',
              backgroundColor: 'rgba(255,255,255,0.15)',
              color: 'white',
              border: '1px solid rgba(255,255,255,0.3)',
              borderRadius: '12px',
              fontSize: '14px',
              fontWeight: 600,
              cursor: 'pointer'
            }}
          >
            Room Availability
          </button>
        )}
      </div>

      {/* Right Panel - PIN Entry */}
      <div style={{
        flex: 1,
        backgroundColor: '#f9fafb',
        display: 'flex',
        flexDirection: 'column',
        minHeight: isMobile ? 'calc(100vh - 120px)' : 'auto',
        overflow: 'auto'
      }}>
        <div style={{
          flex: 1,
          display: 'flex',
          alignItems: rightPanel === 'pin' ? 'center' : 'stretch',
          justifyContent: 'center',
          padding: isMobile ? '24px 16px' : '32px'
        }}>
        {rightPanel === 'pin' ? (
        <div style={{ width: '100%', maxWidth: isMobile ? '320px' : '520px' }}>
          {/* Logo Circle */}
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: isMobile ? '16px' : isSmallTablet ? '16px' : '32px' }}>
            <div style={{
              width: isMobile ? '64px' : isSmallTablet ? '72px' : '120px',
              height: isMobile ? '64px' : isSmallTablet ? '72px' : '120px',
              borderRadius: '50%',
              backgroundColor: '#f0f5e8',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden'
            }}>
              <KairosLogo size={isMobile ? 'sm' : isSmallTablet ? 'md' : 'lg'} variant="icon" />
            </div>
          </div>

          {/* Title */}
          <h1 style={{
            textAlign: 'center',
            fontSize: isMobile ? '22px' : isSmallTablet ? '28px' : '40px',
            fontWeight: 600,
            color: '#1f2937',
            marginBottom: isMobile ? '24px' : isSmallTablet ? '24px' : '48px'
          }}>
            Enter your PIN
          </h1>

          {/* Error / Notice */}
          {(error || sessionNotice) && (
            <div role={error ? 'alert' : 'status'} style={{
              marginBottom: isMobile ? '24px' : isSmallTablet ? '20px' : '40px',
              padding: isMobile ? '12px' : isSmallTablet ? '12px' : '20px',
              backgroundColor: error ? '#fef2f2' : '#fffbeb',
              border: error ? '1px solid #fecaca' : '1px solid #fde68a',
              borderRadius: '16px',
              color: error ? '#dc2626' : '#92400e',
              textAlign: 'center',
              fontSize: isMobile ? '14px' : isSmallTablet ? '16px' : '18px'
            }}>
              {error || sessionNotice}
            </div>
          )}

          {/* PIN Dots */}
          <span
            role="status"
            aria-live="polite"
            style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}
          >
            {pin.length} of 4 digits entered
          </span>
          <div aria-hidden="true" style={{ display: 'flex', justifyContent: 'center', gap: isMobile ? '16px' : isSmallTablet ? '20px' : '32px', marginBottom: isMobile ? '24px' : isSmallTablet ? '24px' : '48px' }}>
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                style={{
                  width: isMobile ? '16px' : isSmallTablet ? '20px' : '28px',
                  height: isMobile ? '16px' : isSmallTablet ? '20px' : '28px',
                  borderRadius: '50%',
                  borderWidth: isMobile ? '2px' : '3px',
                  borderStyle: 'solid',
                  borderColor: i < pin.length ? '#4e6b35' : '#d1d5db',
                  backgroundColor: i < pin.length ? '#4e6b35' : 'white',
                  transition: 'all 0.15s'
                }}
              />
            ))}
          </div>

          {/* Number Pad */}
          <div style={{ display: 'flex', justifyContent: 'center' }}>
            <div style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(3, 1fr)',
              gap: isMobile ? '12px' : isSmallTablet ? '12px' : '24px'
            }}>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
                <button
                  key={num}
                  onClick={() => handleNumberClick(num.toString())}
                  disabled={loading}
                  className="pin-button"
                  style={{
                    width: `${buttonSize}px`,
                    height: `${buttonSize}px`,
                    borderRadius: '50%',
                    backgroundColor: '#f3f4f6',
                    border: 'none',
                    fontSize: `${Math.round(buttonSize * 0.4)}px`,
                    fontWeight: 500,
                    color: '#374151',
                    cursor: 'pointer',
                    transition: 'background-color 0.15s',
                    WebkitTapHighlightColor: 'transparent'
                  }}
                >
                  {num}
                </button>
              ))}
              <div style={{ width: `${buttonSize}px`, height: `${buttonSize}px` }} />
              <button
                onClick={() => handleNumberClick('0')}
                disabled={loading}
                className="pin-button"
                style={{
                  width: `${buttonSize}px`,
                  height: `${buttonSize}px`,
                  borderRadius: '50%',
                  backgroundColor: '#f3f4f6',
                  border: 'none',
                  fontSize: `${Math.round(buttonSize * 0.4)}px`,
                  fontWeight: 500,
                  color: '#374151',
                  cursor: 'pointer',
                  transition: 'background-color 0.15s',
                  WebkitTapHighlightColor: 'transparent'
                }}
              >
                0
              </button>
              <button
                onClick={handleBackspace}
                disabled={loading}
                className="pin-button"
                aria-label="Delete last digit"
                style={{
                  width: `${buttonSize}px`,
                  height: `${buttonSize}px`,
                  borderRadius: '50%',
                  backgroundColor: '#f3f4f6',
                  border: 'none',
                  fontSize: '20px',
                  color: '#4b5563',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  WebkitTapHighlightColor: 'transparent'
                }}
              >
                <svg width={Math.round(buttonSize * 0.4)} height={Math.round(buttonSize * 0.4)} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                  <path d="M12 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2M3 12l6.414-6.414a2 2 0 011.414-.586H19a2 2 0 012 2v10a2 2 0 01-2 2h-8.172a2 2 0 01-1.414-.586L3 12z" />
                </svg>
              </button>
            </div>
          </div>

          {loading && (
            <div style={{ marginTop: isMobile ? '24px' : isSmallTablet ? '16px' : '40px', textAlign: 'center', color: '#6b7280', fontSize: isMobile ? '14px' : isSmallTablet ? '16px' : '18px' }}>
              Logging in...
            </div>
          )}

          {/* Create Account */}
          <div style={{ marginTop: isMobile ? '24px' : isSmallTablet ? '20px' : '48px', textAlign: 'center' }}>
            <button
              onClick={onCreateAccount}
              style={{
                background: 'white',
                border: '2px solid #4e6b35',
                borderRadius: '12px',
                color: '#4e6b35',
                fontWeight: 600,
                cursor: 'pointer',
                minHeight: '48px',
                padding: '0 24px',
                fontSize: isMobile ? '15px' : isSmallTablet ? '16px' : '20px'
              }}
            >
              Create New Account
            </button>
          </div>
        </div>
        ) : (
          <FloorPlan
            bookings={roomBookings}
            blocks={roomBlocks}
            todayDate={todayKey}
            timezone={roomTimezone}
            onBack={() => setRightPanel('pin')}
            backLabel="Back to PIN Login"
          />
        )}
        </div>
      </div>

      <style>{`
        .pin-button:hover {
          background-color: #e5e7eb !important;
        }
        .pin-button:active {
          background-color: #d1d5db !important;
          transform: scale(0.95);
        }
      `}</style>
    </div>
  );
};

export default Login;
