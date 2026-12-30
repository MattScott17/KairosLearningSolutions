import { textSize, radius } from '../../styles/scale';
import { hoursText, timeText } from '@shared/format.mjs';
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
  <Modal isOpen={isOpen} onClose={onClose} title="Verify Time Entry" size="md">
    <div style={{ marginBottom: '24px', padding: '16px', backgroundColor: colors.warningTint, border: `1px solid ${colors.warningBorder}`, borderRadius: radius.card }}>
      <p style={{ color: colors.warning, fontWeight: 500 }}>
        {message}
      </p>
    </div>
    <p style={{ marginBottom: '16px', fontSize: textSize.note, color: colors.textSoft }}>
      No admin available right now? You can sign out and verify this the next time you log in.
    </p>
    {activeEntry && (
      <div style={{ marginBottom: '24px', fontSize: textSize.body }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: `1px solid ${colors.page}` }}>
          <span style={{ color: colors.textSoft }}>Type</span>
          <span style={{ fontWeight: 500, textTransform: 'capitalize' }}>{activeEntry.type}</span>
        </div>
        {activeEntry.studentName && (
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: `1px solid ${colors.page}` }}>
            <span style={{ color: colors.textSoft }}>Student</span>
            <span style={{ fontWeight: 500 }}>{activeEntry.studentName}</span>
          </div>
        )}
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: `1px solid ${colors.page}` }}>
          <span style={{ color: colors.textSoft }}>Clock In</span>
          <span style={{ fontWeight: 500 }}>{timeText(activeEntry.clockIn, timezone)}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: `1px solid ${colors.page}` }}>
          <span style={{ color: colors.textSoft }}>Clock Out</span>
          <span style={{ fontWeight: 500 }}>{timeText(clockOut, timezone)}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0' }}>
          <span style={{ color: colors.textSoft }}>Total Hours</span>
          <span style={{ fontWeight: 500 }}>{hoursText(clockOut === activeEntry.clockOut ? activeEntry.totalHours : entryHours(activeEntry.clockIn, clockOut, activeEntry.type).totalHours)} hours</span>
        </div>
      </div>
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
        rows="3"
        required
        style={{ width: '100%', padding: '12px 16px', border: `1px solid ${colors.border}`, borderRadius: radius.card, fontSize: textSize.input, marginBottom: '16px', resize: 'none', boxSizing: 'border-box' }}
      />
      <Button fullWidth type="submit" disabled={submitting}>{submitting ? 'Saving…' : 'Confirm Time Entry'}</Button>
    </form>
    <Button variant="ghost" fullWidth onClick={onClose} style={{ marginTop: '12px' }}>
      Sign Out
    </Button>
  </Modal>
  );
};

export default VerifyEntryModal;
