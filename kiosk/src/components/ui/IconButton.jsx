import { textSize, radius } from '../../styles/scale';
import { colors } from '@shared/colors.mjs';

// A button that is only a symbol, such as × or an arrow. `label` is what a
// screen reader says.
const IconButton = ({ label, size = 44, round = false, outlined = false, color = colors.textMuted, disabled = false, style, children, ...rest }) => (
  <button
    type="button"
    aria-label={label}
    disabled={disabled}
    className="ui-btn"
    style={{
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      flexShrink: 0,
      minWidth: `${size}px`,
      minHeight: `${size}px`,
      padding: 0,
      border: outlined ? `1px solid ${colors.border}` : 'none',
      borderRadius: round ? radius.round : radius.box,
      backgroundColor: round ? colors.page : 'transparent',
      color,
      fontFamily: 'inherit',
      fontSize: textSize.number,
      fontWeight: 700,
      lineHeight: 1,
      cursor: disabled ? 'not-allowed' : 'pointer',
      opacity: disabled ? 0.5 : 1,
      ...style
    }}
    {...rest}
  >
    <span aria-hidden="true">{children}</span>
  </button>
);

export default IconButton;
