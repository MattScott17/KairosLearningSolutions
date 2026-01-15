const Keypad = ({
  onNumber,
  onClear,
  onBackspace,
  disabled = false,
  variant = 'default'
}) => {
  const isIos = variant === 'ios';
  const gridClass = isIos
    ? 'grid grid-cols-3 gap-5 w-[15rem] justify-items-center'
    : 'grid grid-cols-3 gap-4';
  const numberClass = isIos
    ? 'h-16 w-16 text-2xl font-semibold bg-slate-100 border border-slate-200 rounded-full text-slate-900 shadow-sm active:scale-95 transition'
    : 'h-16 text-2xl font-semibold bg-white border-2 border-gray-300 rounded-lg hover:bg-kairos-light/20 hover:border-kairos active:bg-kairos-light/30 transition-colors';
  const clearClass = isIos
    ? 'h-12 text-sm font-semibold text-slate-500 bg-transparent rounded-full active:scale-95 transition'
    : 'h-16 text-base font-semibold bg-red-50 border-2 border-red-300 rounded-lg hover:bg-red-100 active:bg-red-200 transition-colors';
  const backspaceClass = isIos
    ? 'h-12 text-sm font-semibold text-slate-500 bg-transparent rounded-full active:scale-95 transition'
    : 'h-16 text-base font-semibold bg-gray-100 border-2 border-gray-300 rounded-lg hover:bg-gray-200 active:bg-gray-300 transition-colors';
  const disabledClass = disabled ? 'opacity-60 pointer-events-none' : '';

  return (
    <div className={`${gridClass} ${disabledClass}`}>
      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((num) => (
        <button
          key={num}
          onClick={() => onNumber(num.toString())}
          disabled={disabled}
          className={numberClass}
        >
          {num}
        </button>
      ))}
      <button
        onClick={onClear}
        disabled={disabled}
        className={clearClass}
      >
        {isIos ? 'Clear' : 'Clear'}
      </button>
      <button
        onClick={() => onNumber('0')}
        disabled={disabled}
        className={numberClass}
      >
        0
      </button>
      <button
        onClick={onBackspace}
        disabled={disabled}
        className={backspaceClass}
      >
        {isIos ? 'Delete' : '←'}
      </button>
    </div>
  );
};

export default Keypad;
