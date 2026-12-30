import { colors } from '@shared/colors.mjs';

// Shared inline-style objects used across pages/components. This app has no
// CSS framework — these were previously hand-copied into each file (some
// byte-identical, some drifted into near-identical variants) and had to be
// kept in sync by hand. Import from here instead of redefining locally.

export const cardStyle = {
  backgroundColor: 'white',
  borderRadius: '12px',
  padding: '20px',
  boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
};

// The <h3> title inside a cardStyle panel's header row (AdminPanel's
// rates/students/accounts/settings tabs) — the wrapping header <div> varies
// per tab (some right-align a button, some don't), but this inner title
// style was byte-identical in all four before being pulled out here.
export const cardHeaderTitleStyle = {
  fontSize: '16px',
  fontWeight: 600,
  margin: 0
};

export const labelStyle = {
  display: 'block',
  fontSize: '13px',
  fontWeight: 600,
  color: colors.textBody,
  marginBottom: '6px'
};

// Canonical padding ('12px 14px') was the most common
// values across the ~6 near-identical local copies this was consolidated
// from (Schedule.jsx, SignWaiver.jsx, PaymentMethodFields.jsx). fontSize
// must stay 16px or larger — anything smaller triggers iOS Safari's
// auto-zoom-on-focus behavior.
export const inputStyle = {
  width: '100%',
  padding: '12px 14px',
  border: `1px solid ${colors.border}`,
  borderRadius: '8px',
  fontSize: '16px',
  boxSizing: 'border-box'
};
