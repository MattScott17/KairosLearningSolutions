import { textSize, radius } from '../../styles/scale';
import { colors } from '@shared/colors.mjs';

const TONES = {
  neutral: { backgroundColor: colors.page, color: colors.textBody },
  success: { backgroundColor: colors.successTint, color: colors.success },
  warning: { backgroundColor: colors.warningTint, color: colors.warning },
  danger: { backgroundColor: colors.dangerTint, color: colors.danger },
  info: { backgroundColor: colors.infoTint, color: colors.info },
  brand: { backgroundColor: colors.brandTint, color: colors.brandDark }
};

// Non-interactive status pill. Use this instead of a button-looking element
// that does nothing (e.g. the "Tutor ✓" pill).
const Badge = ({ tone = 'neutral', style, children, ...rest }) => (
  <span
    style={{
      display: 'inline-block',
      padding: '2px 10px',
      borderRadius: radius.pill,
      fontSize: textSize.small,
      fontWeight: 600,
      ...TONES[tone],
      ...style
    }}
    {...rest}
  >
    {children}
  </span>
);

export default Badge;
