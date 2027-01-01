import { textSize } from '../../styles/scale';
import { WORK_TYPES } from '@shared/lists.mjs';
import { colors } from '@shared/colors.mjs';
import Button from '../ui/Button';

const ClockInMenu = ({ loading, onClockIn }) => (
<>
  <h2 style={{
    textAlign: 'center',
    fontSize: textSize.bigger,
    fontWeight: 700,
    color: colors.text,
    marginBottom: '32px'
  }}>
    Clock In
  </h2>
  <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
    {WORK_TYPES.map((work) => (
      <Button size="xl" fullWidth key={work.type} onClick={() => onClockIn(work.type)} disabled={loading}>
        {loading ? 'Clocking In…' : work.clockLabel || work.label}
      </Button>
    ))}
  </div>
</>
);

export default ClockInMenu;
