import { textSize, radius } from '../../styles/scale';
import { colors } from '@shared/colors.mjs';

// One number with its name. The number comes in already worked out and
// formatted by the shared files; a tile never does its own sums.
const StatTile = ({ label, value, color = colors.text, style }) => (
  <div style={{
    backgroundColor: 'white',
    borderRadius: radius.card,
    padding: '16px 20px',
    border: `1px solid ${colors.line}`,
    boxSizing: 'border-box',
    ...style
  }}>
    <div style={{ fontSize: textSize.small, color: colors.textSoft, marginBottom: '4px' }}>{label}</div>
    <div style={{ fontSize: textSize.big, fontWeight: 700, color }}>{value}</div>
  </div>
);

export default StatTile;
