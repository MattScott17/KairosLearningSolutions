import { buttonStyle } from './styles';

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
    <button
      onClick={() => onClockIn('tutoring')}
      disabled={loading}
      style={{
        ...buttonStyle,
        backgroundColor: '#4e6b35',
        color: 'white',
        opacity: loading ? 0.7 : 1
      }}
    >
      {loading ? 'Clocking In…' : 'Tutoring'}
    </button>
    <button
      onClick={() => onClockIn('teaching')}
      disabled={loading}
      style={{
        ...buttonStyle,
        backgroundColor: '#4e6b35',
        color: 'white',
        opacity: loading ? 0.7 : 1
      }}
    >
      {loading ? 'Clocking In…' : 'Teaching'}
    </button>
    <button
      onClick={() => onClockIn('admin')}
      disabled={loading}
      style={{
        ...buttonStyle,
        backgroundColor: '#4e6b35',
        color: 'white',
        opacity: loading ? 0.7 : 1
      }}
    >
      {loading ? 'Clocking In…' : 'Admin'}
    </button>
  </div>
</>
);

export default ClockInMenu;
