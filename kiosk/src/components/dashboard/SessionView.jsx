import { timeText } from '@shared/format.mjs';
import { buttonStyle } from './styles';
import { WORK_TYPES } from '@shared/lists.mjs';

const SessionView = ({ activeEntry, timezone, loading, onClockOut, onSwitch }) => (
  <div style={{ textAlign: 'center' }}>
    <div style={{
      width: '96px',
      height: '96px',
      margin: '0 auto 24px',
      borderRadius: '50%',
      backgroundColor: 'rgba(143, 188, 63, 0.2)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center'
    }}>
      <div style={{
        width: '16px',
        height: '16px',
        borderRadius: '50%',
        backgroundColor: '#6b8e23',
        animation: 'pulse 2s infinite'
      }} />
    </div>
    <h2 style={{ fontSize: '24px', fontWeight: 600, color: '#111827', marginBottom: '8px' }}>
      Session in Progress
    </h2>
    <p style={{ color: '#6b7280', textTransform: 'capitalize', marginBottom: '4px' }}>
      {activeEntry.type}{activeEntry.studentName && ` with ${activeEntry.studentName}`}
    </p>
    <p style={{ color: '#6b7280', fontSize: '14px', marginBottom: '32px' }}>
      Started at {timeText(activeEntry.clockIn, timezone)}
    </p>
    <button
      onClick={() => onClockOut()}
      disabled={loading}
      style={{
        ...buttonStyle,
        backgroundColor: '#dc2626',
        color: 'white',
        opacity: loading ? 0.7 : 1
      }}
    >
      {loading ? 'Please Wait…' : 'Clock Out'}
    </button>

    <div style={{ marginTop: '24px', paddingTop: '24px', borderTop: '1px solid #e5e7eb' }}>
      <p style={{ color: '#6b7280', fontSize: '14px', marginBottom: '12px' }}>
        or switch to
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {WORK_TYPES.filter(t => t.type !== activeEntry.type).map(t => (
          <button
            key={t.type}
            onClick={() => onSwitch(t.type)}
            disabled={loading}
            style={{
              ...buttonStyle,
              backgroundColor: '#4e6b35',
              color: 'white',
              opacity: loading ? 0.7 : 1
            }}
          >
            {loading ? 'Please Wait…' : t.label}
          </button>
        ))}
      </div>
    </div>
  </div>
);

export default SessionView;
