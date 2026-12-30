import { buttonStyle } from './styles';
import { WORK_TYPES } from '@shared/lists.mjs';

const ClockInMenu = ({ loading, onClockIn }) => (
<>
  <h2 style={{
    textAlign: 'center',
    fontSize: '32px',
    fontWeight: 700,
    color: '#111827',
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
          backgroundColor: '#4e6b35',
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
