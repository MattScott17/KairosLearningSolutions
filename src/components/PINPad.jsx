import { useState } from 'react';

const PINPad = ({ onComplete, title = "Enter PIN", maxLength = 4 }) => {
  const [pin, setPin] = useState('');

  const handleNumberClick = (num) => {
    if (pin.length < maxLength) {
      const newPin = pin + num;
      setPin(newPin);

      if (newPin.length === maxLength) {
        setTimeout(() => {
          onComplete(newPin);
          setPin('');
        }, 100);
      }
    }
  };

  const handleClear = () => {
    setPin('');
  };

  const handleBackspace = () => {
    setPin(pin.slice(0, -1));
  };

  return (
    <div className="w-full max-w-md mx-auto">
      <h2 className="text-2xl font-bold text-center mb-6">{title}</h2>

      {/* PIN Display */}
      <div className="mb-8 flex justify-center gap-3">
        {[...Array(maxLength)].map((_, index) => (
          <div
            key={index}
            className={`w-16 h-16 rounded-lg border-2 flex items-center justify-center text-3xl font-bold ${
              index < pin.length
                ? 'border-blue-600 bg-blue-50'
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
            className="h-20 text-2xl font-semibold bg-white border-2 border-gray-300 rounded-lg hover:bg-blue-50 hover:border-blue-500 active:bg-blue-100 transition-colors"
          >
            {num}
          </button>
        ))}
        <button
          onClick={handleClear}
          className="h-20 text-lg font-semibold bg-red-50 border-2 border-red-300 rounded-lg hover:bg-red-100 active:bg-red-200 transition-colors"
        >
          Clear
        </button>
        <button
          onClick={() => handleNumberClick('0')}
          className="h-20 text-2xl font-semibold bg-white border-2 border-gray-300 rounded-lg hover:bg-blue-50 hover:border-blue-500 active:bg-blue-100 transition-colors"
        >
          0
        </button>
        <button
          onClick={handleBackspace}
          className="h-20 text-lg font-semibold bg-gray-100 border-2 border-gray-300 rounded-lg hover:bg-gray-200 active:bg-gray-300 transition-colors"
        >
          ←
        </button>
      </div>
    </div>
  );
};

export default PINPad;
