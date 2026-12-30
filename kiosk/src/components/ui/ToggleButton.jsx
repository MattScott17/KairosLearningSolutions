import { colors } from '@shared/colors.mjs';

// One choice in a row of choices: a filter, a day of the week. Green when on.
const ToggleButton = ({ selected, small = false, disabled = false, style, children, ...rest }) => (
  <button
    type="button"
    aria-pressed={selected}
    disabled={disabled}
    className="ui-btn"
    style={{
      flexShrink: 0,
      minHeight: small ? '36px' : '44px',
      padding: '6px 14px',
      border: `1px solid ${selected ? colors.brand : colors.border}`,
      borderRadius: '8px',
      backgroundColor: selected ? colors.brand : 'white',
      color: selected ? 'white' : colors.textBody,
      fontFamily: 'inherit',
      fontSize: '14px',
      fontWeight: 600,
      whiteSpace: 'nowrap',
      cursor: disabled ? 'not-allowed' : 'pointer',
      opacity: disabled && !selected ? 0.7 : 1,
      ...style
    }}
    {...rest}
  >
    {children}
  </button>
);

export default ToggleButton;
