import { textSize, radius } from '../../styles/scale';
import { workTypeLabel } from '@shared/lists.mjs';
import { dayText, hoursText, timeText } from '@shared/format.mjs';
import Modal from '../Modal';
import { colors } from '@shared/colors.mjs';
import Button from '../ui/Button';
import { entryHours, leftAt } from '@shared/hours.mjs';
import { inputStyle, labelStyle, helpTextStyle } from '../../styles/common';

const VerifyEntryModal = ({ isOpen, onClose, activeEntry, timezone, message, leftTime, setLeftTime, comment, setComment, onSubmit, submitting }) => {
  // The hours shown follow the time typed below, so whoever enters the PIN
  // sees what will be paid.
  const clockOut = activeEntry && (leftAt(activeEntry, leftTime, timezone) || activeEntry.clockOut);
  return (
  <Modal isOpen={isOpen} onClose={onClose} title="Forgot to Clock Out?" size="md">
    <div style={{ marginBottom: '16px', padding: '12px 16px', backgroundColor: colors.warningTint, border: `1px solid ${colors.warningBorder}`, borderRadius: radius.card }}>
      <p style={{ color: colors.warning, fontWeight: 500, margin: 0 }}>
        {message}
      </p>
    </div>
    <p style={{ marginBottom: '16px', fontSize: textSize.note, color: colors.textSoft }}>
      No owner here right now? Tap Do This Later and clock in like normal. We'll ask again next time.
    </p>
    {activeEntry && (
      <p style={{ marginBottom: '16px', fontWeight: 600 }}>
        {workTypeLabel(activeEntry.type)}{activeEntry.studentName && ` with ${activeEntry.studentName}`}, {dayText(activeEntry.clockIn, timezone)}, {timeText(activeEntry.clockIn, timezone)} to {timeText(clockOut, timezone)}: {hoursText(clockOut === activeEntry.clockOut ? activeEntry.totalHours : entryHours(activeEntry.clockIn, clockOut, activeEntry.type).totalHours)} hours
      </p>
    )}
    <form onSubmit={onSubmit}>
      <label htmlFor="verify-left" style={labelStyle}>What time did you leave?</label>
      <input
        id="verify-left"
        type="time"
        value={leftTime}
        onChange={(e) => setLeftTime(e.target.value)}
        required
        style={inputStyle}
      />
      <p style={{ ...helpTextStyle, marginBottom: '16px' }}>Your hours will be changed to match. An owner has to enter their PIN.</p>
      <textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder="Add a comment (required)"
        rows="2"
        required
        style={{ width: '100%', padding: '12px 16px', border: `1px solid ${colors.border}`, borderRadius: radius.card, fontSize: textSize.input, marginBottom: '16px', resize: 'none', boxSizing: 'border-box' }}
      />
      <div style={{ display: 'flex', gap: '12px' }}>
        <Button variant="secondary" onClick={onClose} style={{ flex: 1 }}>
          Do This Later
        </Button>
        <Button type="submit" disabled={submitting} style={{ flex: 1 }}>{submitting ? 'Saving…' : 'Confirm Time Entry'}</Button>
      </div>
    </form>
  </Modal>
  );
};

export default VerifyEntryModal;
