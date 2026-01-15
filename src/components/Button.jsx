const Button = ({
  children,
  onClick,
  variant = 'primary',
  size = 'lg',
  disabled = false,
  fullWidth = false,
  type = 'button'
}) => {
  const baseClasses = 'font-semibold rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-offset-2';

  const variantClasses = {
    primary: 'bg-kairos-dark text-white hover:bg-kairos-darker focus:ring-kairos-dark disabled:bg-kairos-dark/50',
    secondary: 'bg-kairos text-white hover:bg-kairos-dark focus:ring-kairos disabled:bg-kairos/50',
    success: 'bg-kairos-light text-kairos-darker hover:bg-kairos focus:ring-kairos-light hover:text-white disabled:bg-kairos-light/50',
    danger: 'bg-red-600 text-white hover:bg-red-700 focus:ring-red-500 disabled:bg-red-300',
    warning: 'bg-yellow-500 text-white hover:bg-yellow-600 focus:ring-yellow-500 disabled:bg-yellow-300',
    outline: 'bg-white border-2 border-kairos-dark text-kairos-dark hover:bg-kairos-light/20 focus:ring-kairos-dark disabled:border-kairos/50 disabled:text-kairos/50',
    light: 'bg-white/90 text-kairos-dark hover:bg-white focus:ring-white disabled:bg-white/50'
  };

  const sizeClasses = {
    sm: 'px-4 py-2 text-sm',
    md: 'px-6 py-3 text-base',
    lg: 'px-8 py-4 text-lg',
    xl: 'px-10 py-5 text-xl'
  };

  const widthClass = fullWidth ? 'w-full' : '';

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`${baseClasses} ${variantClasses[variant]} ${sizeClasses[size]} ${widthClass}`}
    >
      {children}
    </button>
  );
};

export default Button;
