import { hoursText, timeText } from '@shared/format.mjs';
import Modal from '../Modal';
import { colors } from '@shared/colors.mjs';

const VerifyEntryModal = ({ isOpen, onClose, activeEntry, timezone, message, comment, setComment, onSubmit, submitting }) => (
  <Modal isOpen={isOpen} onClose={onClose} title="Verify Time Entry" size="md">
    <div style={{ marginBottom: '24px', padding: '16px', backgroundColor: colors.warningTint, border: `1px solid ${colors.warningBorder}`, borderRadius: '12px' }}>
      <p style={{ color: colors.warning, fontWeight: 500 }}>
        {message}
      </p>
    </div>
    <p style={{ marginBottom: '16px', fontSize: '13px', color: colors.textSoft }}>
      No admin available right now? You can sign out and verify this the next time you log in.
    </p>
    {activeEntry && (
      <div style={{ marginBottom: '24px', fontSize: '14px' }}>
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
          <span style={{ fontWeight: 500 }}>{timeText(activeEntry.clockOut, timezone)}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0' }}>
          <span style={{ color: colors.textSoft }}>Total Hours</span>
          <span style={{ fontWeight: 500 }}>{hoursText(activeEntry.totalHours)} hours</span>
        </div>
      </div>
    )}
    <form onSubmit={onSubmit}>
      <textarea
        value={comment}
        onChange={(e) => setComment(e.target.value)}
        placeholder="Add a comment (required)"
        rows="3"
        required
        style={{ width: '100%', padding: '12px 16px', border: `1px solid ${colors.border}`, borderRadius: '12px', fontSize: '16px', marginBottom: '16px', resize: 'none', boxSizing: 'border-box' }}
      />
      <button type="submit" disabled={submitting} style={{ width: '100%', padding: '12px', border: 'none', borderRadius: '12px', backgroundColor: colors.brand, color: 'white', cursor: submitting ? 'default' : 'pointer', fontWeight: 500, opacity: submitting ? 0.6 : 1 }}>{submitting ? 'Saving…' : 'Confirm Time Entry'}</button>
    </form>
    <button
      type="button"
      onClick={onClose}
      style={{ width: '100%', marginTop: '12px', padding: '12px', border: 'none', background: 'none', color: colors.textSoft, cursor: 'pointer', fontWeight: 500 }}
    >
      Sign Out
    </button>
  </Modal>
);

export default VerifyEntryModal;
