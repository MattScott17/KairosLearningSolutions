import { useCallback, useEffect, useRef, useState } from 'react';
import { clockText } from '@shared/format.mjs';
import useBusinessZone from '../hooks/useBusinessZone';
import KairosLogo from '../components/KairosLogo';
import { createAccount } from '../services/authService';
import { PIN_LENGTH } from '@shared/lists.mjs';
import { colors } from '@shared/colors.mjs';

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
  const [windowWidth, setWindowWidth] = useState(window.innerWidth);
  const [windowHeight, setWindowHeight] = useState(window.innerHeight);

  // Responsive breakpoints - match Login/Dashboard
  const isDesktop = windowWidth > 1200;
  const isMobile = windowWidth <= 600;
  const isTablet = !isMobile && !isDesktop;

  // Dynamic sizing based on viewport height for tablets
  const isSmallTablet = isTablet && windowHeight < 800;

  // Calculate dynamic button size based on available height
  const getButtonSize = () => {
    if (isMobile) return 64;
    if (isSmallTablet) return Math.min(80, Math.floor((windowHeight - 350) / 5));
    return 100;
  };
  const buttonSize = getButtonSize();

  // Detect portrait orientation on tablet
  const timezone = useBusinessZone();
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
      const message = err.message || 'Failed to create account';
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
  if (isTablet && isPortrait) {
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
        width: isMobile ? '100%' : isDesktop ? '400px' : '300px',
        height: isMobile ? 'auto' : '100vh',
        backgroundColor: colors.brand,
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
            <div style={{ fontSize: isMobile ? '16px' : isDesktop ? '20px' : '18px', opacity: 0.8 }}>
              {clock.day}
            </div>
            <div style={{ marginTop: '8px', display: 'flex', alignItems: 'baseline' }}>
              <span style={{ fontSize: isMobile ? '56px' : isDesktop ? '96px' : '80px', fontWeight: 300, letterSpacing: '-2px' }}>
                {clock.time}
              </span>
              <span style={{ fontSize: isMobile ? '22px' : isDesktop ? '36px' : '28px', marginLeft: '8px', opacity: 0.8 }}>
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
          padding: isMobile ? '12px 16px' : isSmallTablet ? '14px 24px' : '20px 32px',
          display: 'flex',
          alignItems: 'center',
          zIndex: 10
        }}>
          <button
            onClick={onCancel}
            style={{
              background: 'none',
              border: 'none',
              color: colors.textSoft,
              fontWeight: 500,
              cursor: 'pointer',
              fontSize: isMobile ? '14px' : isSmallTablet ? '18px' : '20px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}
          >
            <svg width={isMobile ? 20 : isSmallTablet ? 24 : 28} height={isMobile ? 20 : isSmallTablet ? 24 : 28} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </button>
        </div>

        {/* Error - Absolute positioned below header */}
        {error && (
          <div style={{
            position: 'absolute',
            top: isMobile ? '50px' : isSmallTablet ? '55px' : '70px',
            left: isMobile ? '16px' : isSmallTablet ? '24px' : '32px',
            right: isMobile ? '16px' : isSmallTablet ? '24px' : '32px',
            padding: isMobile ? '12px' : isSmallTablet ? '14px 16px' : '16px 20px',
            backgroundColor: colors.dangerTint,
            border: `1px solid ${colors.dangerBorder}`,
            borderRadius: '12px',
            color: colors.danger,
            fontSize: isMobile ? '14px' : isSmallTablet ? '16px' : '18px',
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
          padding: isMobile ? '16px' : isSmallTablet ? '20px' : '32px',
          overflow: 'hidden',
          height: '100%'
        }}>
          <div style={{ width: '100%', maxWidth: isMobile ? '320px' : isSmallTablet ? '400px' : '520px' }}>
            {step === 1 && (
              <div>
                <h1 style={{
                  fontSize: isMobile ? '22px' : isSmallTablet ? '32px' : '40px',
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
                  marginBottom: isMobile ? '24px' : isSmallTablet ? '28px' : '40px',
                  fontSize: isMobile ? '14px' : isSmallTablet ? '18px' : '20px'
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
                      padding: isMobile ? '14px' : isSmallTablet ? '16px' : '20px',
                      fontSize: isMobile ? '18px' : isSmallTablet ? '22px' : '24px',
                      border: `2px solid ${colors.border}`,
                      borderRadius: '16px',
                      marginBottom: isMobile ? '12px' : isSmallTablet ? '16px' : '20px',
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
                      padding: isMobile ? '14px' : isSmallTablet ? '16px' : '20px',
                      fontSize: isMobile ? '16px' : isSmallTablet ? '18px' : '20px',
                      border: `2px solid ${colors.border}`,
                      borderRadius: '16px',
                      marginBottom: isMobile ? '20px' : isSmallTablet ? '24px' : '32px',
                      textAlign: 'center',
                      boxSizing: 'border-box'
                    }}
                  />
                  <button
                    type="submit"
                    style={{
                      width: '100%',
                      padding: isMobile ? '14px' : isSmallTablet ? '16px' : '20px',
                      backgroundColor: colors.brand,
                      color: 'white',
                      border: 'none',
                      borderRadius: '16px',
                      fontSize: isMobile ? '18px' : isSmallTablet ? '22px' : '24px',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    Continue
                  </button>
                </form>
              </div>
            )}

            {(step === 2 || step === 3) && (
              <div>
                <h1 style={{
                  fontSize: isMobile ? '22px' : isSmallTablet ? '32px' : '40px',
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
                  marginBottom: isMobile ? '24px' : isSmallTablet ? '24px' : '40px',
                  fontSize: isMobile ? '14px' : isSmallTablet ? '18px' : '20px'
                }}>
                  {step === 2 ? `Hi ${name.split(' ')[0]}, choose a ${PIN_LENGTH}-digit PIN` : 'Enter your PIN again'}
                </p>

                {/* PIN Dots */}
                <div style={{
                  display: 'flex',
                  justifyContent: 'center',
                  gap: isMobile ? '16px' : isSmallTablet ? '20px' : '32px',
                  marginBottom: isMobile ? '24px' : isSmallTablet ? '24px' : '48px'
                }}>
                  {Array.from({ length: PIN_LENGTH }, (_, i) => i).map((i) => (
                    <div
                      key={i}
                      style={{
                        width: isMobile ? '16px' : isSmallTablet ? '20px' : '28px',
                        height: isMobile ? '16px' : isSmallTablet ? '20px' : '28px',
                        borderRadius: '50%',
                        border: isMobile ? '2px solid' : '3px solid',
                        borderColor: i < currentPin.length ? colors.brand : colors.border,
                        backgroundColor: i < currentPin.length ? colors.brand : 'white',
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
                        style={{
                          width: `${buttonSize}px`,
                          height: `${buttonSize}px`,
                          borderRadius: '50%',
                          backgroundColor: colors.page,
                          border: 'none',
                          fontSize: `${Math.round(buttonSize * 0.4)}px`,
                          fontWeight: 500,
                          color: colors.textBody,
                          cursor: 'pointer',
                          transition: 'background-color 0.15s'
                        }}
                        onMouseOver={(e) => e.target.style.backgroundColor = colors.line}
                        onMouseOut={(e) => e.target.style.backgroundColor = colors.page}
                      >
                        {num}
                      </button>
                    ))}
                    <div style={{ width: `${buttonSize}px`, height: `${buttonSize}px` }} />
                    <button
                      onClick={() => handleNumberClick('0')}
                      disabled={loading}
                      style={{
                        width: `${buttonSize}px`,
                        height: `${buttonSize}px`,
                        borderRadius: '50%',
                        backgroundColor: colors.page,
                        border: 'none',
                        fontSize: `${Math.round(buttonSize * 0.4)}px`,
                        fontWeight: 500,
                        color: colors.textBody,
                        cursor: 'pointer',
                        transition: 'background-color 0.15s'
                      }}
                      onMouseOver={(e) => e.target.style.backgroundColor = colors.line}
                      onMouseOut={(e) => e.target.style.backgroundColor = colors.page}
                    >
                      0
                    </button>
                    <button
                      onClick={handleBackspace}
                      disabled={loading}
                      aria-label="Delete last digit"
                      style={{
                        width: `${buttonSize}px`,
                        height: `${buttonSize}px`,
                        borderRadius: '50%',
                        backgroundColor: 'transparent',
                        border: 'none',
                        color: colors.textSoft,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <svg width={Math.round(buttonSize * 0.4)} height={Math.round(buttonSize * 0.4)} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M12 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2M3 12l6.414-6.414a2 2 0 011.414-.586H19a2 2 0 012 2v10a2 2 0 01-2 2h-8.172a2 2 0 01-1.414-.586L3 12z" />
                      </svg>
                    </button>
                  </div>
                </div>

                {loading && (
                  <div style={{
                    marginTop: isMobile ? '24px' : isSmallTablet ? '16px' : '40px',
                    textAlign: 'center',
                    color: colors.textSoft,
                    fontSize: isMobile ? '14px' : isSmallTablet ? '16px' : '18px'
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
