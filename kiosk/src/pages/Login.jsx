import { useEffect, useState } from 'react';
import KairosLogo from '../components/KairosLogo';
import { keepLoginWarm, loginWithPin } from '../services/authService';
import FloorPlan from '../components/rooms/FloorPlan';
import { getTodayInTimezone, subscribeToRoomData } from '../services/roomsService';
import useBusinessZone from '../hooks/useBusinessZone';
import { clockText } from '@shared/format.mjs';
import { PIN_LENGTH } from '@shared/lists.mjs';
import { colors } from '@shared/colors.mjs';
import useBreakpoint from '../hooks/useBreakpoint';
import Button from '../components/ui/Button';
import PinKeys, { PinDots } from '../components/ui/PinKeys';
import { errorText } from '../services/callableErrors';


const Login = ({ onLoginSuccess, onCreateAccount, sessionNotice = '' }) => {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(new Date());
  const [pin, setPin] = useState('');
  const [rightPanel, setRightPanel] = useState('pin');
  const [roomBookings, setRoomBookings] = useState([]);
  const [roomBlocks, setRoomBlocks] = useState([]);
  const roomTimezone = useBusinessZone();

  const { isMobile, isWide, isUprightTablet, isShortTablet, height } = useBreakpoint();

  // Dynamic sizing based on viewport height for tablets
  // This ensures the PIN pad fits on smaller tablets like iPad Mini

  // Calculate dynamic button size based on available height
  // Target: fit logo + title + dots + 4 rows of buttons + create account link
  const getButtonSize = () => {
    if (isMobile) return 64;
    if (isShortTablet) return Math.min(80, Math.floor((height - 350) / 5));
    return 100;
  };
  const buttonSize = getButtonSize();

  // Detect portrait orientation on tablet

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

    return subscribeToRoomData(todayKey, ({ bookings, blocks }) => {
      setRoomBookings(bookings);
      setRoomBlocks(blocks);
    });
  }, [rightPanel, todayKey]);

  const handleNumberClick = (num) => {
    // Without this guard, a fast double-tap on the 4th digit (common on a
    // kiosk touchscreen) can both read the pre-update `pin` from the same
    // stale render before React re-renders the disabled buttons below,
    // firing handlePinEntry (and loginWithPin) twice for what the user
    // experienced as one tap — burning two rate-limited attempts for a
    // single login. Mirrors CreateAccount.jsx's equivalent guard.
    if (loading) return;
    if (pin.length < PIN_LENGTH) {
      const newPin = pin + num;
      setPin(newPin);
      if (newPin.length === PIN_LENGTH) {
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
      setError(errorText(err, 'Invalid PIN'));
      setPin('');
      setTimeout(() => setError(''), 3000);
    } finally {
      setLoading(false);
    }
  };

  const clock = clockText(now, roomTimezone);

  // Show rotation prompt on tablet in portrait mode
  if (isUprightTablet) {
    return (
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
        <div style={{
          display: 'flex',
          flexDirection: isMobile ? 'row' : 'column',
          justifyContent: isMobile ? 'space-between' : 'flex-start',
          alignItems: isMobile ? 'center' : 'flex-start',
          flex: isMobile ? 'none' : 1
        }}>
          <div>
            <div style={{ fontSize: isMobile ? '16px' : isWide ? '20px' : '18px', opacity: 0.9 }}>
              {clock.day}
            </div>
            <div style={{ marginTop: '8px', display: 'flex', alignItems: 'baseline' }}>
              <span style={{ fontSize: isMobile ? '56px' : isWide ? '96px' : '80px', fontWeight: 300, letterSpacing: '-2px' }}>
                {clock.time}
              </span>
              <span style={{ fontSize: isMobile ? '22px' : isWide ? '36px' : '28px', marginLeft: '8px', opacity: 0.9 }}>
                {clock.ampm}
              </span>
            </div>
          </div>
        </div>

        {!isMobile && (
          <div style={{ marginTop: '24px', paddingTop: '24px', borderTop: '1px solid rgba(255,255,255,0.2)' }}>
            <Button variant="onBrand" fullWidth onClick={() => setRightPanel('floorplan')} style={{ marginBottom: '20px' }}>
              Room Availability
            </Button>
            <KairosLogo size="sm" className="brightness-0 invert" />
            <p style={{ fontSize: '12px', marginTop: '8px', opacity: 0.9 }}>Time Tracker Kiosk</p>
          </div>
        )}

        {isMobile && (
          <Button variant="onBrand" onClick={() => setRightPanel('floorplan')} style={{ marginTop: '16px' }}>
            Room Availability
          </Button>
        )}
      </div>

      {/* Right Panel - PIN Entry */}
      <div style={{
        flex: 1,
        backgroundColor: colors.panel,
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
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: isMobile ? '16px' : isShortTablet ? '16px' : '32px' }}>
            <div style={{
              width: isMobile ? '64px' : isShortTablet ? '72px' : '120px',
              height: isMobile ? '64px' : isShortTablet ? '72px' : '120px',
              borderRadius: '50%',
              backgroundColor: colors.brandTint,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden'
            }}>
              <KairosLogo size={isMobile ? 'sm' : isShortTablet ? 'md' : 'lg'} variant="icon" />
            </div>
          </div>

          {/* Title */}
          <h1 style={{
            textAlign: 'center',
            fontSize: isMobile ? '22px' : isShortTablet ? '28px' : '40px',
            fontWeight: 600,
            color: colors.text,
            marginBottom: isMobile ? '24px' : isShortTablet ? '24px' : '48px'
          }}>
            Enter your PIN
          </h1>

          {/* Error / Notice */}
          {(error || sessionNotice) && (
            <div role={error ? 'alert' : 'status'} style={{
              marginBottom: isMobile ? '24px' : isShortTablet ? '20px' : '40px',
              padding: isMobile ? '12px' : isShortTablet ? '12px' : '20px',
              backgroundColor: error ? colors.dangerTint : colors.warningTint,
              border: error ? `1px solid ${colors.dangerBorder}` : `1px solid ${colors.warningBorder}`,
              borderRadius: '16px',
              color: error ? colors.danger : colors.warning,
              textAlign: 'center',
              fontSize: isMobile ? '14px' : isShortTablet ? '16px' : '18px'
            }}>
              {error || sessionNotice}
            </div>
          )}

          <div style={{ marginBottom: isMobile || isShortTablet ? '24px' : '48px' }}>
            <PinDots count={pin.length} size={isMobile ? 16 : isShortTablet ? 20 : 28} gap={isMobile ? 16 : isShortTablet ? 20 : 32} />
          </div>
          <PinKeys
            onDigit={handleNumberClick}
            onDelete={handleBackspace}
            disabled={loading}
            size={buttonSize}
            gap={isMobile || isShortTablet ? 12 : 24}
          />

          {loading && (
            <div style={{ marginTop: isMobile ? '24px' : isShortTablet ? '16px' : '40px', textAlign: 'center', color: colors.textSoft, fontSize: isMobile ? '14px' : isShortTablet ? '16px' : '18px' }}>
              Logging in...
            </div>
          )}

          {/* Create Account */}
          <div style={{ marginTop: isMobile ? '24px' : isShortTablet ? '20px' : '48px', textAlign: 'center' }}>
            <Button variant="outline" onClick={onCreateAccount}>
              Create New Account
            </Button>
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

    </div>
  );
};

export default Login;
