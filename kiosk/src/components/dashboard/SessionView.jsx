import { textSize, radius } from '../../styles/scale';
import { timeText } from '@shared/format.mjs';
import { WORK_TYPES } from '@shared/lists.mjs';
import { colors } from '@shared/colors.mjs';
import Button from '../ui/Button';

const SessionView = ({ activeEntry, timezone, loading, onClockOut, onSwitch }) => (
  <div style={{ textAlign: 'center' }}>
    <div style={{
      width: '64px',
      height: '64px',
      margin: '0 auto 16px',
      borderRadius: radius.round,
      backgroundColor: 'rgba(143, 188, 63, 0.2)',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center'
    }}>
      <div style={{
        width: '16px',
        height: '16px',
        borderRadius: radius.round,
        backgroundColor: colors.brand,
        animation: 'pulse 2s infinite'
      }} />
    </div>
    <h2 style={{ fontSize: textSize.number, fontWeight: 600, color: colors.text, marginBottom: '8px' }}>
      Session in Progress
    </h2>
    <p style={{ color: colors.textSoft, textTransform: 'capitalize', marginBottom: '4px' }}>
      {activeEntry.type}{activeEntry.studentName && ` with ${activeEntry.studentName}`}
    </p>
    <p style={{ color: colors.textSoft, fontSize: textSize.body, marginBottom: '32px' }}>
      Started at {timeText(activeEntry.clockIn, timezone)}
    </p>
    <Button variant="danger" size="xl" fullWidth onClick={() => onClockOut()} disabled={loading}>
      {loading ? 'Please Wait…' : 'Clock Out'}
    </Button>

    <div style={{ marginTop: '24px', paddingTop: '24px', borderTop: `1px solid ${colors.line}` }}>
      <p style={{ color: colors.textSoft, fontSize: textSize.body, marginBottom: '12px' }}>
        or switch to
      </p>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {/* Tutors often go straight from one student to the next. */}
        {WORK_TYPES.filter(t => t.type !== activeEntry.type || t.type === 'tutoring').map(t => (
          <Button size="lg" variant="outline" fullWidth key={t.type} onClick={() => onSwitch(t.type)} disabled={loading}>
            {loading ? 'Please Wait…' : t.type === activeEntry.type ? 'Next Student' : t.clockLabel || t.label}
          </Button>
        ))}
      </div>
    </div>
  </div>
);

export default SessionView;
