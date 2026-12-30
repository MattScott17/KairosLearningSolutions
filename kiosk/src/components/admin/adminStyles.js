import { colors } from '@shared/colors.mjs';

// Button style objects AdminRoomsTab (not part of this refactor) still takes
// as props. Everything under components/admin uses the shared Button instead.
export const fieldLabelStyle = {
  display: 'block',
  fontSize: '14px',
  fontWeight: 600,
  marginBottom: '8px'
};

export const helpTextStyle = { fontSize: '12px', color: colors.textSoft, marginTop: '4px' };

// Form grids collapse on their own instead of branching on isMobile.
export const autoFitGrid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  gap: '12px'
};
