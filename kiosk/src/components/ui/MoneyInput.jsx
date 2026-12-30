import { inputStyle, inputErrorStyle } from '../../styles/common';
import { colors } from '@shared/colors.mjs';

// A dollar box. What is typed is handed on as text; the shared money rules
// turn it into cents when it is saved.
const MoneyInput = ({ invalid = false, width = '100%', style, ...rest }) => (
  <span style={{ position: 'relative', display: 'inline-block', width }}>
    <span
      aria-hidden="true"
      style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: colors.textSoft, pointerEvents: 'none' }}
    >
      $
    </span>
    <input
      type="text"
      inputMode="decimal"
      style={{
        ...inputStyle,
        padding: '10px 10px 10px 26px',
        minHeight: '44px',
        fontVariantNumeric: 'tabular-nums',
        ...(invalid ? inputErrorStyle : null),
        ...style
      }}
      {...rest}
    />
  </span>
);

export default MoneyInput;
