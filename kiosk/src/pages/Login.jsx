import { textSize, radius } from '../styles/scale';
import { useEffect, useState } from 'react';
import KairosLogo from '../components/KairosLogo';
import { keepLoginWarm, loginWithPin } from '../services/authService';
import FloorPlan from '../components/rooms/FloorPlan';
import { getTodayInTimezone, subscribeToRoomData } from '../services/roomsService';
import useBusinessZone from '../hooks/useBusinessZone';
import { PIN_LENGTH } from '@shared/lists.mjs';
import { colors } from '@shared/colors.mjs';
import useBreakpoint from '../hooks/useBreakpoint';
import Button from '../components/ui/Button';
import PinKeys, { PinDots } from '../components/ui/PinKeys';
import { errorText } from '../services/callableErrors';
import ClockPanel from '../components/ClockPanel';
import RotateScreen from '../components/RotateScreen';


const Login = ({ onLoginSuccess, onCreateAccount, sessionNotice = '' }) => {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(new Date());
  const [pin, setPin] = useState('');
  const [rightPanel, setRightPanel] = useState('pin');
  const [roomBookings, setRoomBookings] = useState([]);
  const [roomBlocks, setRoomBlocks] = useState([]);
  const roomTimezone = useBusinessZone();

  const { isMobile, isUprightTablet, isShortScreen, height } = useBreakpoint();

  // Dynamic sizing based on viewport height for tablets
  // This ensures the PIN pad fits on smaller tablets like iPad Mini

  // Calculate dynamic button size based on available height
  // Target: fit logo + title + dots + 4 rows of buttons + create account link
  const getButtonSize = () => {
    if (isMobile) return 64;
    if (isShortScreen) return Math.min(80, Math.floor((height - 350) / 5));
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


  // Show rotation prompt on tablet in portrait mode
  if (isUprightTablet) return <RotateScreen />;

  return (
    <div style={{
      display: 'flex',
      flexDirection: isMobile ? 'column' : 'row',
      height: '100vh',
      overflow: 'hidden'
    }}>
      <ClockPanel now={now} timezone={roomTimezone}>
        <Button
          variant="onBrand"
          fullWidth={!isMobile}
          onClick={() => setRightPanel('floorplan')}
          style={{ marginTop: isMobile ? '16px' : 'auto' }}
        >
          Room Availability
        </Button>
      </ClockPanel>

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
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: isMobile ? '16px' : isShortScreen ? '16px' : '32px' }}>
            <div style={{
              width: isMobile ? '64px' : isShortScreen ? '72px' : '120px',
              height: isMobile ? '64px' : isShortScreen ? '72px' : '120px',
              borderRadius: radius.round,
              backgroundColor: colors.brandTint,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden'
            }}>
              <KairosLogo size={isMobile ? 'sm' : isShortScreen ? 'md' : 'lg'} variant="icon" />
            </div>
          </div>

          {/* Title */}
          <h1 style={{
            textAlign: 'center',
            fontSize: isMobile ? textSize.pageTitle : isShortScreen ? textSize.big : textSize.biggest,
            fontWeight: 600,
            color: colors.text,
            marginBottom: isMobile ? '24px' : isShortScreen ? '24px' : '48px'
          }}>
            Enter your PIN
          </h1>

          {/* Error / Notice */}
          {(error || sessionNotice) && (
            <div role={error ? 'alert' : 'status'} style={{
              marginBottom: isMobile ? '24px' : isShortScreen ? '20px' : '40px',
              padding: isMobile ? '12px' : isShortScreen ? '12px' : '20px',
              backgroundColor: error ? colors.dangerTint : colors.warningTint,
              border: error ? `1px solid ${colors.dangerBorder}` : `1px solid ${colors.warningBorder}`,
              borderRadius: radius.dialog,
              color: error ? colors.danger : colors.warning,
              textAlign: 'center',
              fontSize: isMobile ? textSize.body : isShortScreen ? textSize.input : textSize.heading
            }}>
              {error || sessionNotice}
            </div>
          )}

          <div style={{ marginBottom: isMobile || isShortScreen ? '24px' : '48px' }}>
            <PinDots count={pin.length} size={isMobile ? 16 : isShortScreen ? 20 : 28} gap={isMobile ? 16 : isShortScreen ? 20 : 32} />
          </div>
          <PinKeys
            onDigit={handleNumberClick}
            onDelete={handleBackspace}
            disabled={loading}
            size={buttonSize}
            gap={isMobile || isShortScreen ? 12 : 24}
          />

          {loading && (
            <div style={{ marginTop: isMobile ? '24px' : isShortScreen ? '16px' : '40px', textAlign: 'center', color: colors.textSoft, fontSize: isMobile ? textSize.body : isShortScreen ? textSize.input : textSize.heading }}>
              Logging in...
            </div>
          )}

          {/* Create Account */}
          <div style={{ marginTop: isMobile ? '24px' : isShortScreen ? '20px' : '48px', textAlign: 'center' }}>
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
