import { buttonStyle } from './styles';
import { WORK_TYPES } from '@shared/lists.mjs';
import { colors } from '@shared/colors.mjs';

const ClockInMenu = ({ loading, onClockIn }) => (
<>
  <h2 style={{
    textAlign: 'center',
    fontSize: '32px',
    fontWeight: 700,
    color: colors.text,
    marginBottom: '32px'
  }}>
    Clock In
  </h2>
  <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
    {WORK_TYPES.map((work) => (
      <button
        key={work.type}
        onClick={() => onClockIn(work.type)}
        disabled={loading}
        style={{
          ...buttonStyle,
          backgroundColor: colors.brand,
          color: 'white',
          opacity: loading ? 0.7 : 1
        }}
      >
        {loading ? 'Clocking In…' : work.label}
      </button>
    ))}
  </div>
</>
);

export default ClockInMenu;
