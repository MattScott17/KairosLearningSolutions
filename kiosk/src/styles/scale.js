// Every text size, corner and shadow in the kiosk. Nothing else picks its own.

export const textSize = {
  tiny: '11px',
  small: '12px',
  note: '13px',
  body: '14px',
  roomy: '15px',
  input: '16px', // form boxes: anything smaller makes an iPhone zoom in
  heading: '18px',
  title: '20px',
  pageTitle: '22px',
  number: '24px',
  big: '28px',
  bigger: '32px',
  biggest: '40px',
  icon: '48px'
};

// The clock on the green side panel.
export const clockSize = { phone: '56px', tablet: '80px', wide: '96px' };

export const radius = {
  square: '0',
  small: '4px',
  box: '8px', // buttons, form boxes, notices
  card: '12px',
  dialog: '16px',
  pill: '999px',
  round: '50%'
};

export const shadow = {
  none: 'none',
  card: '0 1px 3px rgba(0,0,0,0.1)',
  raised: '0 2px 8px rgba(0,0,0,0.08)', // bars that stay put while the page scrolls
  menu: '0 8px 24px rgba(0,0,0,0.14)',
  dialog: '0 25px 50px -12px rgba(0,0,0,0.25)'
};
