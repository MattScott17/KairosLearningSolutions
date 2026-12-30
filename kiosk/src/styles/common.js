import { textSize, radius, shadow } from './scale';
import { colors } from '@shared/colors.mjs';

// The look of every card, label, box and table, once. Screens import from
// here instead of writing their own.

export const cardStyle = {
  backgroundColor: 'white',
  borderRadius: radius.card,
  padding: '20px',
  boxShadow: shadow.card
};

export const cardHeaderTitleStyle = { fontSize: textSize.input, fontWeight: 600, margin: 0 };

// ---- Forms (ui/Field and ui/MoneyInput draw these) ----

export const labelStyle = {
  display: 'block',
  fontSize: textSize.note,
  fontWeight: 600,
  color: colors.textBody,
  marginBottom: '6px'
};

// 16px or larger, always: anything smaller makes an iPhone or iPad zoom in
// when the box is tapped.
export const inputStyle = {
  width: '100%',
  padding: '12px 14px',
  border: `1px solid ${colors.border}`,
  borderRadius: radius.box,
  backgroundColor: 'white',
  color: colors.text,
  fontFamily: 'inherit',
  fontSize: textSize.input,
  boxSizing: 'border-box'
};

// For rows with several boxes side by side.
export const smallInputStyle = { ...inputStyle, padding: '8px 10px' };

export const inputErrorStyle = { border: `1px solid ${colors.danger}` };
export const helpTextStyle = { fontSize: textSize.note, color: colors.textSoft, margin: '6px 0 0' };
export const errorTextStyle = { fontSize: textSize.note, color: colors.danger, fontWeight: 600, margin: '6px 0 0' };

// "Step 1 of 3" on the parent forms.
export const stepLabelStyle = {
  fontSize: textSize.small,
  fontWeight: 700,
  color: colors.brand,
  textTransform: 'uppercase',
  letterSpacing: '0.05em',
  margin: '0 0 4px'
};

// Fits as many columns as there is room for.
export const autoFitGrid = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  gap: '12px'
};

// ---- Tables ----

export const tableStyle = { width: '100%', borderCollapse: 'collapse' };
export const tableHeadCellStyle = {
  padding: '10px 16px',
  textAlign: 'left',
  fontSize: textSize.small,
  fontWeight: 600,
  color: colors.textSoft,
  textTransform: 'uppercase',
  backgroundColor: colors.panel,
  borderBottom: `1px solid ${colors.line}`
};
export const tableCellStyle = { padding: '12px 16px', fontSize: textSize.body, color: colors.textBody };
