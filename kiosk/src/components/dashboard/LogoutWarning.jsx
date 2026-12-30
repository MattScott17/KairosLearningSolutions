import { textSize, radius, shadow } from '../../styles/scale';
import { colors } from '@shared/colors.mjs';
import Button from '../ui/Button';
import VisuallyHidden from '../ui/VisuallyHidden';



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
      borderRadius: radius.dialog,
      padding: '32px',
      textAlign: 'center',
      maxWidth: '320px',
      width: '90%',
      boxShadow: shadow.dialog
    }}>
      <div style={{
        width: '80px',
        height: '80px',
        margin: '0 auto 20px',
        borderRadius: radius.round,
        backgroundColor: colors.warningTint,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center'
      }}>
        <span aria-hidden="true" style={{ fontSize: textSize.bigger, fontWeight: 700, color: colors.warning }}>
          {secondsLeft}
        </span>
      </div>
      <h3 id="logout-warning-title" style={{
        fontSize: textSize.title,
        fontWeight: 600,
        color: colors.text,
        marginBottom: '8px'
      }}>
        Returning To Login Soon
      </h3>
      <p id="logout-warning-desc" style={{
        fontSize: textSize.body,
        color: colors.textMuted,
        marginBottom: '24px'
      }}>
        This screen will return to the PIN page in {secondsLeft} second{secondsLeft !== 1 ? 's' : ''}. Your time entry will stay active until you clock out.
      </p>
      {/* Announce only at 10s, 5s and 0-1s rather than every tick */}
      <VisuallyHidden aria-live="polite">
        {[10, 5, 1, 0].includes(secondsLeft) ? `${secondsLeft} second${secondsLeft !== 1 ? 's' : ''} until this screen returns to the PIN page` : ''}
      </VisuallyHidden>
      <Button fullWidth onClick={onStay} autoFocus>
        Stay Signed In
      </Button>
    </div>
  </div>
);

export default LogoutWarning;
