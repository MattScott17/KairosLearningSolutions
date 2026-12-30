import Modal from '../Modal';
import { colors } from '@shared/colors.mjs';
import Button from '../ui/Button';

const SessionNotesModal = ({ isOpen, onClose, activeEntry, notes, setNotes, clockInType, loading, onSkip, onSubmit }) => (
  <Modal
    isOpen={isOpen}
    onClose={onClose}
    title="Session Notes"
    size="md"
  >
    {activeEntry && (
      <p style={{ fontSize: '14px', color: colors.textSoft, marginBottom: '16px' }}>
        {activeEntry.type === 'tutoring'
          ? `Add notes about your tutoring session with ${activeEntry.studentName}`
          : `Add notes about your ${activeEntry.type} session`}
      </p>
    )}
    <textarea
      value={notes}
      onChange={(e) => setNotes(e.target.value)}
      placeholder="What did you work on today? (optional)"
      rows="4"
      style={{ width: '100%', padding: '12px 16px', border: `1px solid ${colors.border}`, borderRadius: '12px', fontSize: '16px', marginBottom: '24px', resize: 'none', boxSizing: 'border-box' }}
    />
    <div style={{ display: 'flex', gap: '12px' }}>
      <Button variant="secondary" disabled={loading} onClick={onSkip} style={{ flex: 1 }}>
        Skip
      </Button>
      <Button
        variant={clockInType?.startsWith('switchTo') ? 'primary' : 'danger'}
        disabled={loading}
        onClick={onSubmit}
        style={{ flex: 1 }}
      >
        {clockInType?.startsWith('switchTo')
          ? `Switch to ${clockInType.replace('switchTo', '').replace(/^./, c => c.toUpperCase()).replace(/([a-z])([A-Z])/g, '$1 $2')}`
          : 'Clock Out'}
      </Button>
    </div>
  </Modal>
);

export default SessionNotesModal;
