import { useState, useEffect, useRef } from 'react';
import { PIN_LENGTH } from '@shared/lists.mjs';

const PINPad = ({
  onComplete,
  title = "Enter PIN",
  maxLength = PIN_LENGTH,
  variant = 'default',
  disabled = false
}) => {
  const [pin, setPin] = useState('');
  const isKiosk = variant === 'kiosk';
  const isIos = variant === 'ios';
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
    if (pin.length < maxLength) {
      const newPin = pin + num;
      setPin(newPin);

      if (newPin.length === maxLength) {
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

  const handleClear = () => {
    cancelPendingSubmit();
    setPin('');
  };

  if (isKiosk) {
    return (
      <div className="w-full">
        <span className="sr-only" role="status" aria-live="polite">{pin.length} of {maxLength} digits entered</span>
        {/* PIN Dots */}
        <div className="flex justify-center gap-4 mb-8">
          {[...Array(maxLength)].map((_, index) => (
            <div
              key={index}
              className={`w-4 h-4 rounded-full border-2 transition-all duration-150 ${
                index < pin.length
                  ? 'bg-kairos-dark border-kairos-dark'
                  : 'border-gray-300 bg-white'
              }`}
            />
          ))}
        </div>

        {/* Number Pad - Gusto Style */}
        <div className="flex justify-center">
          <div className="grid grid-cols-3 gap-4">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
              <button
                key={num}
                onClick={() => handleNumberClick(num.toString())}
                disabled={disabled}
                className="w-16 h-16 rounded-full bg-gray-100 hover:bg-gray-200 active:bg-gray-300 text-2xl font-medium text-gray-800 transition-colors"
              >
                {num}
              </button>
            ))}
            <div className="w-16 h-16" /> {/* Empty space */}
            <button
              onClick={() => handleNumberClick('0')}
              disabled={disabled}
              className="w-16 h-16 rounded-full bg-gray-100 hover:bg-gray-200 active:bg-gray-300 text-2xl font-medium text-gray-800 transition-colors"
            >
              0
            </button>
            <button
              onClick={handleBackspace}
              disabled={disabled}
              aria-label="Delete last digit"
              className="w-16 h-16 rounded-full bg-gray-100 hover:bg-gray-200 active:bg-gray-300 text-gray-600 transition-colors flex items-center justify-center"
            >
              <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2M3 12l6.414-6.414a2 2 0 011.414-.586H19a2 2 0 012 2v10a2 2 0 01-2 2h-8.172a2 2 0 01-1.414-.586L3 12z" />
              </svg>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (isIos) {
    return (
      <div className="w-full max-w-sm mx-auto">
        {title && (
          <h2 className="text-xl font-semibold text-center mb-6 text-slate-900">
            {title}
          </h2>
        )}

        <span className="sr-only" role="status" aria-live="polite">{pin.length} of {maxLength} digits entered</span>
        {/* PIN Display - iOS dots */}
        <div className="mb-8 flex justify-center gap-4">
          {[...Array(maxLength)].map((_, index) => (
            <div
              key={index}
              className={`w-4 h-4 rounded-full border transition-all duration-150 ${
                index < pin.length
                  ? 'bg-slate-900 border-slate-900'
                  : 'border-slate-400'
              }`}
            />
          ))}
        </div>

        {/* Number Pad - iOS style */}
        <div className="flex justify-center">
          <div className="grid grid-cols-3 gap-5">
            {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
              <button
                key={num}
                onClick={() => handleNumberClick(num.toString())}
                disabled={disabled}
                className="h-16 w-16 text-2xl font-semibold bg-slate-100 border border-slate-200 rounded-full text-slate-900 shadow-sm active:scale-95 transition"
              >
                {num}
              </button>
            ))}
            <button
              onClick={handleClear}
              disabled={disabled}
              className="h-12 text-sm font-semibold text-slate-600 bg-transparent rounded-full active:scale-95 transition"
            >
              Clear
            </button>
            <button
              onClick={() => handleNumberClick('0')}
              disabled={disabled}
              className="h-16 w-16 text-2xl font-semibold bg-slate-100 border border-slate-200 rounded-full text-slate-900 shadow-sm active:scale-95 transition"
            >
              0
            </button>
            <button
              onClick={handleBackspace}
              disabled={disabled}
              aria-label="Delete last digit"
              className="h-12 text-sm font-semibold text-slate-600 bg-transparent rounded-full active:scale-95 transition"
            >
              Delete
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Default variant
  return (
    <div className="w-full max-w-md mx-auto">
      {title && (
        <h2 className="text-2xl font-bold text-center mb-6">{title}</h2>
      )}

      <span className="sr-only" role="status" aria-live="polite">{pin.length} of {maxLength} digits entered</span>
        {/* PIN Display */}
      <div className="mb-8 flex justify-center gap-3">
        {[...Array(maxLength)].map((_, index) => (
          <div
            key={index}
            className={`w-16 h-16 rounded-lg border-2 flex items-center justify-center text-3xl font-bold ${
              index < pin.length
                ? 'border-kairos bg-kairos-light/20'
                : 'border-gray-300 bg-white'
            }`}
          >
            {index < pin.length ? '•' : ''}
          </div>
        ))}
      </div>

      {/* Number Pad */}
      <div className="grid grid-cols-3 gap-4 mb-4">
        {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
          <button
            key={num}
            onClick={() => handleNumberClick(num.toString())}
            disabled={disabled}
            className="h-16 text-2xl font-semibold bg-white border-2 border-gray-300 rounded-lg hover:bg-kairos-light/20 hover:border-kairos active:bg-kairos-light/30 transition-colors"
          >
            {num}
          </button>
        ))}
        <button
          onClick={handleClear}
          disabled={disabled}
          className="h-16 text-base font-semibold bg-red-50 border-2 border-red-300 rounded-lg hover:bg-red-100 active:bg-red-200 transition-colors"
        >
          Clear
        </button>
        <button
          onClick={() => handleNumberClick('0')}
          disabled={disabled}
          className="h-16 text-2xl font-semibold bg-white border-2 border-gray-300 rounded-lg hover:bg-kairos-light/20 hover:border-kairos active:bg-kairos-light/30 transition-colors"
        >
          0
        </button>
        <button
          onClick={handleBackspace}
          disabled={disabled}
          aria-label="Delete last digit"
          className="h-16 text-base font-semibold bg-gray-100 border-2 border-gray-300 rounded-lg hover:bg-gray-200 active:bg-gray-300 transition-colors"
        >
          ←
        </button>
      </div>
    </div>
  );
};

export default PINPad;
