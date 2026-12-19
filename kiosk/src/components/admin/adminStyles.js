// Button style objects AdminRoomsTab (not part of this refactor) still takes
// as props. Everything under components/admin uses the shared Button instead.
const buttonStyle = {
  padding: '12px 24px',
  borderRadius: '8px',
  border: 'none',
  fontSize: '14px',
  fontWeight: 600,
  cursor: 'pointer',
  transition: 'background-color 0.15s'
};

export const primaryButtonStyle = {
  ...buttonStyle,
  backgroundColor: '#4e6b35',
  color: 'white'
};

export const secondaryButtonStyle = {
  ...buttonStyle,
  backgroundColor: '#f3f4f6',
  color: '#374151',
  border: '1px solid #d1d5db'
};

export const fieldLabelStyle = {
  display: 'block',
  fontSize: '14px',
  fontWeight: 600,
  marginBottom: '8px'
};

export const helpTextStyle = { fontSize: '12px', color: '#6b7280', marginTop: '4px' };

// Form grids collapse on their own instead of branching on isMobile.
export const autoFitGrid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  gap: '12px'
};
