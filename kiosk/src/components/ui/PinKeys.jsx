import { radius } from '../../styles/scale';
import { PIN_LENGTH } from '@shared/lists.mjs';
import { colors } from '@shared/colors.mjs';
import VisuallyHidden from './VisuallyHidden';

export const PinDots = ({ count, size = 16, gap = 16 }) => (
  <>
    <VisuallyHidden role="status" aria-live="polite">{count} of {PIN_LENGTH} digits entered</VisuallyHidden>
    <div aria-hidden="true" style={{ display: 'flex', justifyContent: 'center', gap: `${gap}px` }}>
      {Array.from({ length: PIN_LENGTH }, (_, i) => (
        <div
          key={i}
          style={{
            width: `${size}px`,
            height: `${size}px`,
            boxSizing: 'border-box',
            borderRadius: radius.round,
            border: `2px solid ${i < count ? colors.brand : colors.border}`,
            backgroundColor: i < count ? colors.brand : 'transparent',
            transition: 'all 0.15s'
          }}
        />
      ))}
    </div>
  </>
);

const DELETE_ICON = 'M12 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2M3 12l6.414-6.414a2 2 0 011.414-.586H19a2 2 0 012 2v10a2 2 0 01-2 2h-8.172a2 2 0 01-1.414-.586L3 12z';

// The number pad on the sign-in screen, Create Account and every PIN popup.
const PinKeys = ({ onDigit, onDelete, disabled = false, size = 64, gap = 16 }) => {
  const icon = Math.round(size * 0.4);
  const keyProps = {
    type: 'button',
    disabled,
    className: 'pin-button',
    style: { width: `${size}px`, height: `${size}px`, fontSize: `${icon}px` }
  };
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, auto)', justifyContent: 'center', gap: `${gap}px` }}>
      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((digit) => (
        <button key={digit} {...keyProps} onClick={() => onDigit(String(digit))}>{digit}</button>
      ))}
      <span />
      <button {...keyProps} onClick={() => onDigit('0')}>0</button>
      <button {...keyProps} onClick={onDelete} aria-label="Delete last digit">
        <svg width={icon} height={icon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d={DELETE_ICON} />
        </svg>
      </button>
    </div>
  );
};

export default PinKeys;
