import Badge from './Badge';
import { colors } from '@shared/colors.mjs';

// The little number on a tab or menu line. `selected` is for a green one.
const CountPill = ({ selected = false, children, ...rest }) => (
  <Badge
    style={{
      padding: '1px 8px',
      fontWeight: 700,
      backgroundColor: selected ? 'rgba(255,255,255,0.25)' : colors.line,
      color: selected ? 'white' : colors.textBody
    }}
    {...rest}
  >
    {children}
  </Badge>
);

export default CountPill;
