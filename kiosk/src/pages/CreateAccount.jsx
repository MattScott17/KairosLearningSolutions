import { useCallback, useEffect, useRef, useState } from 'react';
import { clockText } from '@shared/format.mjs';
import useBusinessZone from '../hooks/useBusinessZone';
import KairosLogo from '../components/KairosLogo';
import { createAccount } from '../services/authService';
import { PIN_LENGTH } from '@shared/lists.mjs';
import { colors } from '@shared/colors.mjs';
import useBreakpoint from '../hooks/useBreakpoint';
import Button from '../components/ui/Button';
import PinKeys, { PinDots } from '../components/ui/PinKeys';
import { errorText } from '../services/callableErrors';

const CreateAccount = ({ onSuccess, onCancel }) => {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [step, setStep] = useState(1);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(new Date());
  const submittingRef = useRef(false);
  const pendingAdvanceTimeoutRef = useRef(null);

  const { isMobile, isWide, isUprightTablet, isShortTablet, height } = useBreakpoint();


  // Calculate dynamic button size based on available height
  const getButtonSize = () => {
    if (isMobile) return 64;
    if (isShortTablet) return Math.min(80, Math.floor((height - 350) / 5));
    return 100;
  };
  const buttonSize = getButtonSize();

  // Detect portrait orientation on tablet
  const timezone = useBusinessZone();

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // If the user cancels (or otherwise unmounts this screen) within the 150ms
  // auto-advance window, this must not fire — otherwise handleSubmit can
  // still create the account (and call onSuccess on an unmounted screen)
  // after the user believed they'd backed out.
  useEffect(() => {
    return () => clearTimeout(pendingAdvanceTimeoutRef.current);
  }, []);

  const clearErrorSoon = () => {
    setTimeout(() => setError(''), 3000);
  };

  const handleNumberClick = (num) => {
    if (loading) return;
    if (step === 2 && pin.length < PIN_LENGTH) {
      const newPin = pin + num;
      setPin(newPin);
      if (newPin.length === PIN_LENGTH) {
        pendingAdvanceTimeoutRef.current = setTimeout(() => setStep(3), 150);
      }
    } else if (step === 3 && confirmPin.length < PIN_LENGTH) {
      const newConfirm = confirmPin + num;
      setConfirmPin(newConfirm);
      if (newConfirm.length === PIN_LENGTH) {
        pendingAdvanceTimeoutRef.current = setTimeout(() => handleSubmit(newConfirm), 150);
      }
    }
  };

  const handleBackspace = () => {
    if (loading) return;
    // A backspace here means the 4th digit that armed the pending
    // auto-advance/auto-submit timeout (150ms) is about to be undone — if
    // that timeout isn't also cancelled, it still fires 150ms later with
    // the stale (already-corrected-away) PIN, moving to the wrong step or
    // submitting a PIN the user just tried to fix.
    clearTimeout(pendingAdvanceTimeoutRef.current);
    if (step === 3 && confirmPin.length > 0) {
      setConfirmPin(confirmPin.slice(0, -1));
    } else if (step === 3 && confirmPin.length === 0) {
      setStep(2);
      setPin(pin.slice(0, -1));
    } else if (step === 2) {
      setPin(pin.slice(0, -1));
    }
  };

  const handleSubmit = useCallback(async (finalConfirmPin) => {
    const confirmPinToUse = finalConfirmPin || confirmPin;
    if (loading || submittingRef.current) return;

    if (pin !== confirmPinToUse) {
      setError('PINs do not match');
      setConfirmPin('');
      setStep(2);
      setPin('');
      clearErrorSoon();
      return;
    }

    setLoading(true);
    submittingRef.current = true;
    try {
      const user = await createAccount(name.trim(), pin, email.trim());
      onSuccess(user);
    } catch (err) {
      const message = errorText(err, 'Failed to create account');
      setError(message);
      setPin('');
      setConfirmPin('');
      // A server rejection about the name or email (e.g. "A user with this
      // name already exists.") can't be fixed by re-entering a PIN — send
      // the user back to step 1, where those fields actually live, instead
      // of stranding them on the PIN screen with no way to correct it short
      // of hitting Back and restarting the whole flow.
      setStep(/name|email/i.test(message) ? 1 : 2);
      clearErrorSoon();
    } finally {
      setLoading(false);
      submittingRef.current = false;
    }
  }, [confirmPin, loading, name, email, onSuccess, pin]);

  const handleNameSubmit = (e) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setError('Please enter your name');
      clearErrorSoon();
      return;
    }
    setStep(2);
  };

  const currentPin = step === 2 ? pin : confirmPin;
  const clock = clockText(now, timezone);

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
        <p style={{ fontSize: '16px', opacity: 0.8 }}>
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
      {/* Left Panel - Time & Branding (matches Login) */}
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
            <div style={{ fontSize: isMobile ? '16px' : isWide ? '20px' : '18px', opacity: 0.8 }}>
              {clock.day}
            </div>
            <div style={{ marginTop: '8px', display: 'flex', alignItems: 'baseline' }}>
              <span style={{ fontSize: isMobile ? '56px' : isWide ? '96px' : '80px', fontWeight: 300, letterSpacing: '-2px' }}>
                {clock.time}
              </span>
              <span style={{ fontSize: isMobile ? '22px' : isWide ? '36px' : '28px', marginLeft: '8px', opacity: 0.8 }}>
                {clock.ampm}
              </span>
            </div>
          </div>
        </div>

        {!isMobile && (
          <div style={{ marginTop: '24px', paddingTop: '24px', borderTop: '1px solid rgba(255,255,255,0.2)' }}>
            <KairosLogo size="sm" className="brightness-0 invert" />
            <p style={{ fontSize: '12px', marginTop: '8px', opacity: 0.7 }}>Time Tracker Kiosk</p>
          </div>
        )}
      </div>

      {/* Right Panel */}
      <div style={{
        flex: 1,
        backgroundColor: colors.panel,
        display: 'flex',
        flexDirection: 'column',
        minHeight: isMobile ? 'calc(100vh - 120px)' : 'auto',
        overflow: 'hidden',
        position: 'relative'
      }}>
        {/* Header - Absolute positioned to not affect centering */}
        <div style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          padding: isMobile ? '12px 16px' : isShortTablet ? '14px 24px' : '20px 32px',
          display: 'flex',
          alignItems: 'center',
          zIndex: 10
        }}>
          <Button variant="ghost" onClick={onCancel}>
            <svg width={isMobile ? 20 : isShortTablet ? 24 : 28} height={isMobile ? 20 : isShortTablet ? 24 : 28} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </Button>
        </div>

        {/* Error - Absolute positioned below header */}
        {error && (
          <div style={{
            position: 'absolute',
            top: isMobile ? '50px' : isShortTablet ? '55px' : '70px',
            left: isMobile ? '16px' : isShortTablet ? '24px' : '32px',
            right: isMobile ? '16px' : isShortTablet ? '24px' : '32px',
            padding: isMobile ? '12px' : isShortTablet ? '14px 16px' : '16px 20px',
            backgroundColor: colors.dangerTint,
            border: `1px solid ${colors.dangerBorder}`,
            borderRadius: '12px',
            color: colors.danger,
            fontSize: isMobile ? '14px' : isShortTablet ? '16px' : '18px',
            textAlign: 'center',
            zIndex: 10
          }}>
            {error}
          </div>
        )}

        {/* Content - Centered on full panel */}
        <div style={{
          flex: 1,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: isMobile ? '16px' : isShortTablet ? '20px' : '32px',
          overflow: 'hidden',
          height: '100%'
        }}>
          <div style={{ width: '100%', maxWidth: isMobile ? '320px' : isShortTablet ? '400px' : '520px' }}>
            {step === 1 && (
              <div>
                <h1 style={{
                  fontSize: isMobile ? '22px' : isShortTablet ? '32px' : '40px',
                  fontWeight: 600,
                  color: colors.text,
                  textAlign: 'center',
                  marginBottom: isMobile ? '8px' : '12px'
                }}>
                  Create Account
                </h1>
                <p style={{
                  color: colors.textSoft,
                  textAlign: 'center',
                  marginBottom: isMobile ? '24px' : isShortTablet ? '28px' : '40px',
                  fontSize: isMobile ? '14px' : isShortTablet ? '18px' : '20px'
                }}>
                  Enter your name to get started
                </p>
                <form onSubmit={handleNameSubmit}>
                  <input
                    type="text"
                    value={name}
                    maxLength={60}
                    onChange={(e) => {
                      // Auto-capitalize first letter of each word
                      const value = e.target.value;
                      const capitalized = value.replace(/\b\w/g, (char) => char.toUpperCase());
                      setName(capitalized);
                    }}
                    placeholder="First and Last Name"
                    autoFocus
                    style={{
                      width: '100%',
                      padding: isMobile ? '14px' : isShortTablet ? '16px' : '20px',
                      fontSize: isMobile ? '18px' : isShortTablet ? '22px' : '24px',
                      border: `2px solid ${colors.border}`,
                      borderRadius: '16px',
                      marginBottom: isMobile ? '12px' : isShortTablet ? '16px' : '20px',
                      textAlign: 'center',
                      boxSizing: 'border-box'
                    }}
                  />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Email (optional — needed for tutors)"
                    style={{
                      width: '100%',
                      padding: isMobile ? '14px' : isShortTablet ? '16px' : '20px',
                      fontSize: isMobile ? '16px' : isShortTablet ? '18px' : '20px',
                      border: `2px solid ${colors.border}`,
                      borderRadius: '16px',
                      marginBottom: isMobile ? '20px' : isShortTablet ? '24px' : '32px',
                      textAlign: 'center',
                      boxSizing: 'border-box'
                    }}
                  />
                  <Button size="lg" fullWidth type="submit">
                    Continue
                  </Button>
                </form>
              </div>
            )}

            {(step === 2 || step === 3) && (
              <div>
                <h1 style={{
                  fontSize: isMobile ? '22px' : isShortTablet ? '32px' : '40px',
                  fontWeight: 600,
                  color: colors.text,
                  textAlign: 'center',
                  marginBottom: isMobile ? '8px' : '12px'
                }}>
                  {step === 2 ? 'Create a PIN' : 'Confirm your PIN'}
                </h1>
                <p style={{
                  color: colors.textSoft,
                  textAlign: 'center',
                  marginBottom: isMobile ? '24px' : isShortTablet ? '24px' : '40px',
                  fontSize: isMobile ? '14px' : isShortTablet ? '18px' : '20px'
                }}>
                  {step === 2 ? `Hi ${name.split(' ')[0]}, choose a ${PIN_LENGTH}-digit PIN` : 'Enter your PIN again'}
                </p>

                <div style={{ marginBottom: isMobile || isShortTablet ? '24px' : '48px' }}>
                  <PinDots count={currentPin.length} size={isMobile ? 16 : isShortTablet ? 20 : 28} gap={isMobile ? 16 : isShortTablet ? 20 : 32} />
                </div>
                <PinKeys
                  onDigit={handleNumberClick}
                  onDelete={handleBackspace}
                  disabled={loading}
                  size={buttonSize}
                  gap={isMobile || isShortTablet ? 12 : 24}
                />

                {loading && (
                  <div style={{
                    marginTop: isMobile ? '24px' : isShortTablet ? '16px' : '40px',
                    textAlign: 'center',
                    color: colors.textSoft,
                    fontSize: isMobile ? '14px' : isShortTablet ? '16px' : '18px'
                  }}>
                    Creating account...
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default CreateAccount;
