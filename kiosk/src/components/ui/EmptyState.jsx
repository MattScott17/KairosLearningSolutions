import { textSize } from '../../styles/scale';
import { colors } from '@shared/colors.mjs';

const EmptyState = ({ title, description, action, style }) => (
  <div
    style={{
      textAlign: 'center',
      padding: '32px 16px',
      color: colors.textMuted,
      ...style
    }}
  >
    <div style={{ fontSize: textSize.input, fontWeight: 600, color: colors.textBody, marginBottom: '4px' }}>{title}</div>
    {description && <div style={{ fontSize: textSize.body, marginBottom: action ? '16px' : 0 }}>{description}</div>}
    {action}
  </div>
);

export default EmptyState;
