import kairosLogo from '../assets/kairos-logo.png';

const KairosLogo = ({ size = 'md', variant = 'full', className = '' }) => {
  // For full logo display (wide format)
  const fullSizes = {
    xs: { height: '24px' },
    sm: { height: '40px' },
    md: { height: '56px' },
    lg: { height: '80px' },
    xl: { height: '112px' }
  };

  // For icon-only display (just the tree, cropped)
  const iconSizes = {
    xs: { width: '24px', height: '24px' },
    sm: { width: '40px', height: '40px' },
    md: { width: '56px', height: '56px' },
    lg: { width: '80px', height: '80px' },
    xl: { width: '112px', height: '112px' }
  };

  if (variant === 'icon') {
    // Crop to show just the tree portion of the logo
    return (
      <div
        style={{
          ...iconSizes[size],
          overflow: 'hidden',
          position: 'relative'
        }}
      >
        <img
          src={kairosLogo}
          alt="Kairos"
          style={{
            position: 'absolute',
            left: '0',
            top: '50%',
            transform: 'translateY(-50%)',
            height: '200%',
            width: 'auto',
            maxWidth: 'none'
          }}
          className={className}
        />
      </div>
    );
  }

  return (
    <img
      src={kairosLogo}
      alt="Kairos Learning Solutions"
      style={{ ...fullSizes[size], width: 'auto' }}
      className={className}
    />
  );
};

export default KairosLogo;
