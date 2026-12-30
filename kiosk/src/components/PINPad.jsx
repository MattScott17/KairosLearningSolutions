import { useState, useEffect, useRef } from 'react';
import PinKeys, { PinDots } from './ui/PinKeys';
import { PIN_LENGTH } from '@shared/lists.mjs';

const PINPad = ({
  onComplete,
    disabled = false
}) => {
  const [pin, setPin] = useState('');
  // Handle for the 150ms auto-submit timeout armed once the last digit is
  // entered — must be cancellable, otherwise a Backspace/Clear tap within
  // that window (correcting a mistyped digit) doesn't stop the stale PIN
  // from still being submitted 150ms later. Same bug already fixed for
  // CreateAccount.jsx's own hand-rolled PIN entry; this shared component
  // (used by the admin-PIN and room-booking PIN modals) had no equivalent.
  const pendingSubmitTimeoutRef = useRef(null);

  useEffect(() => () => clearTimeout(pendingSubmitTimeoutRef.current), []);

  const cancelPendingSubmit = () => {
    clearTimeout(pendingSubmitTimeoutRef.current);
  };

  const handleNumberClick = (num) => {
    if (disabled) return;
    if (pin.length < PIN_LENGTH) {
      const newPin = pin + num;
      setPin(newPin);

      if (newPin.length === PIN_LENGTH) {
        pendingSubmitTimeoutRef.current = setTimeout(() => {
          onComplete(newPin);
          setPin('');
        }, 150);
      }
    }
  };

  const handleBackspace = () => {
    cancelPendingSubmit();
    setPin(pin.slice(0, -1));
  };

  return (
    <div>
      <div style={{ marginBottom: '32px' }}><PinDots count={pin.length} /></div>
      <PinKeys onDigit={handleNumberClick} onDelete={handleBackspace} disabled={disabled} />
    </div>
  );
};

export default PINPad;
