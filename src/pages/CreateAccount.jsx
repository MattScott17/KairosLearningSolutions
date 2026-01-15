import { useCallback, useEffect, useRef, useState } from 'react';
import KairosLogo from '../components/KairosLogo';
import { createAccount } from '../services/authService';

const CreateAccount = ({ onSuccess, onCancel }) => {
  const [name, setName] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [step, setStep] = useState(1);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(new Date());
  const submittingRef = useRef(false);

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const clearErrorSoon = () => {
    setTimeout(() => setError(''), 3000);
  };

  const handleNumberClick = (num) => {
    if (loading) return;
    if (step === 2 && pin.length < 4) {
      const newPin = pin + num;
      setPin(newPin);
      if (newPin.length === 4) {
        setTimeout(() => setStep(3), 150);
      }
    } else if (step === 3 && confirmPin.length < 4) {
      const newConfirm = confirmPin + num;
      setConfirmPin(newConfirm);
      if (newConfirm.length === 4) {
        setTimeout(() => handleSubmit(newConfirm), 150);
      }
    }
  };

  const handleBackspace = () => {
    if (loading) return;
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
      const user = await createAccount(name, pin);
      onSuccess(user);
    } catch (err) {
      setError(err.message || 'Failed to create account');
      setPin('');
      setConfirmPin('');
      setStep(2);
      clearErrorSoon();
    } finally {
      setLoading(false);
      submittingRef.current = false;
    }
  }, [confirmPin, loading, name, onSuccess, pin]);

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
  const hour = now.getHours();
  const minute = now.getMinutes().toString().padStart(2, '0');
  const isPM = hour >= 12;
  const displayHour = hour % 12 || 12;

  const numButtonStyle = {
    width: '72px',
    height: '72px',
    borderRadius: '50%',
    backgroundColor: '#f3f4f6',
    border: 'none',
    fontSize: '28px',
    fontWeight: 500,
    color: '#374151',
    cursor: 'pointer',
    transition: 'background-color 0.15s'
  };

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      {/* Left Panel */}
      <div style={{
        width: '400px',
        minHeight: '100vh',
        backgroundColor: '#4e6b35',
        color: 'white',
        padding: '40px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between'
      }}>
        <div>
          <div style={{ fontSize: '14px', opacity: 0.8 }}>
            {now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })}
          </div>
          <div style={{ marginTop: '8px', display: 'flex', alignItems: 'baseline' }}>
            <span style={{ fontSize: '80px', fontWeight: 300, letterSpacing: '-2px' }}>
              {displayHour}:{minute}
            </span>
            <span style={{ fontSize: '28px', marginLeft: '8px', opacity: 0.8 }}>
              {isPM ? 'pm' : 'am'}
            </span>
          </div>
        </div>

        <div>
          <KairosLogo size="sm" className="brightness-0 invert" />
          <p style={{ fontSize: '12px', marginTop: '8px', opacity: 0.7 }}>Time Tracker Kiosk</p>
        </div>
      </div>

      {/* Right Panel */}
      <div style={{ flex: 1, backgroundColor: 'white', display: 'flex', flexDirection: 'column' }}>
        {/* Header */}
        <div style={{
          borderBottom: '1px solid #e5e7eb',
          padding: '16px 32px',
          display: 'flex',
          alignItems: 'center'
        }}>
          <button
            onClick={onCancel}
            style={{
              background: 'none',
              border: 'none',
              color: '#6b7280',
              fontWeight: 500,
              cursor: 'pointer',
              fontSize: '14px',
              display: 'flex',
              alignItems: 'center',
              gap: '8px'
            }}
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </button>
        </div>

        {/* Error */}
        {error && (
          <div style={{
            margin: '24px 32px 0',
            padding: '12px 16px',
            backgroundColor: '#fef2f2',
            border: '1px solid #fecaca',
            borderRadius: '8px',
            color: '#dc2626',
            fontSize: '14px',
            textAlign: 'center'
          }}>
            {error}
          </div>
        )}

        {/* Content */}
        <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '32px' }}>
          <div style={{ width: '100%', maxWidth: '320px' }}>
            {step === 1 && (
              <div>
                <h1 style={{ fontSize: '24px', fontWeight: 600, color: '#111827', textAlign: 'center', marginBottom: '8px' }}>
                  Create Account
                </h1>
                <p style={{ color: '#6b7280', textAlign: 'center', marginBottom: '32px' }}>
                  Enter your name to get started
                </p>
                <form onSubmit={handleNameSubmit}>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Your name"
                    autoFocus
                    style={{
                      width: '100%',
                      padding: '16px',
                      fontSize: '18px',
                      border: '1px solid #d1d5db',
                      borderRadius: '12px',
                      marginBottom: '24px',
                      textAlign: 'center',
                      boxSizing: 'border-box'
                    }}
                  />
                  <button
                    type="submit"
                    style={{
                      width: '100%',
                      padding: '16px',
                      backgroundColor: '#4e6b35',
                      color: 'white',
                      border: 'none',
                      borderRadius: '12px',
                      fontSize: '18px',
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
                <h1 style={{ fontSize: '24px', fontWeight: 600, color: '#111827', textAlign: 'center', marginBottom: '8px' }}>
                  {step === 2 ? 'Create a PIN' : 'Confirm your PIN'}
                </h1>
                <p style={{ color: '#6b7280', textAlign: 'center', marginBottom: '32px' }}>
                  {step === 2 ? `Hi ${name.split(' ')[0]}, choose a 4-digit PIN` : 'Enter your PIN again'}
                </p>

                {/* PIN Dots */}
                <div style={{ display: 'flex', justifyContent: 'center', gap: '16px', marginBottom: '40px' }}>
                  {[0, 1, 2, 3].map((i) => (
                    <div
                      key={i}
                      style={{
                        width: '16px',
                        height: '16px',
                        borderRadius: '50%',
                        border: '2px solid',
                        borderColor: i < currentPin.length ? '#4e6b35' : '#d1d5db',
                        backgroundColor: i < currentPin.length ? '#4e6b35' : 'white',
                        transition: 'all 0.15s'
                      }}
                    />
                  ))}
                </div>

                {/* Number Pad */}
                <div style={{ display: 'flex', justifyContent: 'center' }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px' }}>
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
                      <button
                        key={num}
                        onClick={() => handleNumberClick(num.toString())}
                        disabled={loading}
                        style={numButtonStyle}
                        onMouseOver={(e) => e.target.style.backgroundColor = '#e5e7eb'}
                        onMouseOut={(e) => e.target.style.backgroundColor = '#f3f4f6'}
                      >
                        {num}
                      </button>
                    ))}
                    <div style={{ width: '72px', height: '72px' }} />
                    <button
                      onClick={() => handleNumberClick('0')}
                      disabled={loading}
                      style={numButtonStyle}
                      onMouseOver={(e) => e.target.style.backgroundColor = '#e5e7eb'}
                      onMouseOut={(e) => e.target.style.backgroundColor = '#f3f4f6'}
                    >
                      0
                    </button>
                    <button
                      onClick={handleBackspace}
                      disabled={loading}
                      style={{
                        width: '72px',
                        height: '72px',
                        borderRadius: '50%',
                        backgroundColor: 'transparent',
                        border: 'none',
                        color: '#6b7280',
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}
                    >
                      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                        <path d="M12 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2M3 12l6.414-6.414a2 2 0 011.414-.586H19a2 2 0 012 2v10a2 2 0 01-2 2h-8.172a2 2 0 01-1.414-.586L3 12z" />
                      </svg>
                    </button>
                  </div>
                </div>

                {loading && (
                  <div style={{ marginTop: '32px', textAlign: 'center', color: '#6b7280' }}>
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
