import { colors } from '@shared/colors.mjs';



const LogoutWarning = ({ secondsLeft, onStay }) => (
  <div role="alertdialog" aria-modal="true" aria-labelledby="logout-warning-title" aria-describedby="logout-warning-desc" style={{
    position: 'fixed',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1000
  }}>
    <div style={{
      backgroundColor: 'white',
      borderRadius: '20px',
      padding: '32px',
      textAlign: 'center',
      maxWidth: '320px',
      width: '90%',
      boxShadow: '0 20px 40px rgba(0,0,0,0.2)'
    }}>
      <div style={{
        width: '80px',
        height: '80px',
        margin: '0 auto 20px',
        borderRadius: '50%',
        backgroundColor: colors.warningTint,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}>
        <span aria-hidden="true" style={{ fontSize: '36px', fontWeight: 700, color: colors.warning }}>
          {secondsLeft}
        </span>
      </div>
      <h3 id="logout-warning-title" style={{
        fontSize: '20px',
        fontWeight: 600,
        color: colors.text,
        marginBottom: '8px'
      }}>
        Returning To Login Soon
      </h3>
      <p id="logout-warning-desc" style={{
        fontSize: '14px',
        color: colors.textMuted,
        marginBottom: '24px'
      }}>
        This screen will return to the PIN page in {secondsLeft} second{secondsLeft !== 1 ? 's' : ''}. Your time entry will stay active until you clock out.
      </p>
      {/* Announce only at 10s, 5s and 0-1s rather than every tick */}
      <span
        aria-live="polite"
        style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}
      >
        {[10, 5, 1, 0].includes(secondsLeft) ? `${secondsLeft} second${secondsLeft !== 1 ? 's' : ''} until this screen returns to the PIN page` : ''}
      </span>
      <button
        onClick={onStay}
        autoFocus
        style={{
          width: '100%',
          padding: '14px 24px',
          backgroundColor: colors.brand,
          color: 'white',
          border: 'none',
          borderRadius: '12px',
          fontSize: '16px',
          fontWeight: 600,
          cursor: 'pointer'
        }}
      >
        Stay Signed In
      </button>
    </div>
  </div>
);

export default LogoutWarning;
