import { useEffect, useState } from 'react';
import KairosLogo from '../components/KairosLogo';
import { loginWithPin } from '../services/authService';

const Login = ({ onLoginSuccess, onCreateAccount }) => {
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const [now, setNow] = useState(new Date());
  const [pin, setPin] = useState('');

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const handleNumberClick = (num) => {
    if (pin.length < 4) {
      const newPin = pin + num;
      setPin(newPin);
      if (newPin.length === 4) {
        handlePinEntry(newPin);
      }
    }
  };

  const handleBackspace = () => {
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

  return (
    <div style={{ display: 'flex', minHeight: '100vh' }}>
      {/* Left Panel - Time & Branding */}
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
            {now.toLocaleDateString('en-US', {
              weekday: 'short',
              month: 'short',
              day: 'numeric'
            })}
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

      {/* Right Panel - PIN Entry */}
      <div style={{
        flex: 1,
        backgroundColor: 'white',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '40px'
      }}>
        <div style={{ width: '100%', maxWidth: '320px' }}>
          {/* Logo Circle */}
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '24px' }}>
            <div style={{
              width: '80px',
              height: '80px',
              borderRadius: '50%',
              backgroundColor: '#f0f5e8',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              overflow: 'hidden'
            }}>
              <KairosLogo size="md" variant="icon" />
            </div>
          </div>

          {/* Title */}
          <h1 style={{
            textAlign: 'center',
            fontSize: '24px',
            fontWeight: 600,
            color: '#1f2937',
            marginBottom: '32px'
          }}>
            Enter your PIN
          </h1>

          {/* Error */}
          {error && (
            <div style={{
              marginBottom: '24px',
              padding: '12px',
              backgroundColor: '#fef2f2',
              border: '1px solid #fecaca',
              borderRadius: '8px',
              color: '#dc2626',
              textAlign: 'center',
              fontSize: '14px'
            }}>
              {error}
            </div>
          )}

          {/* PIN Dots */}
          <div style={{ display: 'flex', justifyContent: 'center', gap: '16px', marginBottom: '32px' }}>
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                style={{
                  width: '16px',
                  height: '16px',
                  borderRadius: '50%',
                  border: '2px solid',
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
              gap: '16px'
            }}>
              {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
                <button
                  key={num}
                  onClick={() => handleNumberClick(num.toString())}
                  disabled={loading}
                  style={{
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
                  }}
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
                style={{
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
                }}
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
                  fontSize: '20px',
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
            <div style={{ marginTop: '24px', textAlign: 'center', color: '#6b7280' }}>
              Logging in...
            </div>
          )}

          {/* Create Account */}
          <div style={{ marginTop: '48px', textAlign: 'center' }}>
            <button
              onClick={onCreateAccount}
              style={{
                background: 'none',
                border: 'none',
                color: '#4e6b35',
                fontWeight: 500,
                cursor: 'pointer',
                fontSize: '16px'
              }}
            >
              Create New Account
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default Login;
