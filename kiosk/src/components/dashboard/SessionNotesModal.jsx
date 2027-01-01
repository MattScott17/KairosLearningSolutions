import { textSize, radius } from '../../styles/scale';
import { workTypeLabel } from '@shared/lists.mjs';
import Modal from '../Modal';
import { colors } from '@shared/colors.mjs';
import Button from '../ui/Button';

// The one step between tapping Clock Out (or a switch button) and it
// happening. It used to be two popups in a row, and someone who walked away
// after the first was still on the clock.
const SessionNotesModal = ({ isOpen, onClose, activeEntry, elapsed, notes, setNotes, switchTo, loading, onSubmit }) => {
  const nextStudent = switchTo === 'tutoring' && activeEntry?.type === 'tutoring';
  const action = !switchTo ? 'Clock Out' : nextStudent ? 'Next Student' : `Switch to ${workTypeLabel(switchTo)}`;
  return (
    <Modal isOpen={isOpen} onClose={onClose} title={action} size="md">
      {activeEntry && (
        <div style={{ marginBottom: '20px', padding: '16px', backgroundColor: colors.panel, borderRadius: radius.card, textAlign: 'center' }}>
          <div style={{ fontSize: textSize.number, fontWeight: 600, fontFamily: 'monospace', color: colors.text }}>{elapsed}</div>
          <div style={{ fontSize: textSize.body, color: colors.textSoft, marginTop: '4px' }}>
            {workTypeLabel(activeEntry.type)}{activeEntry.studentName && ` with ${activeEntry.studentName}`}
          </div>
        </div>
      )}
      <textarea
        value={notes}
        onChange={(e) => setNotes(e.target.value)}
        aria-label="Session notes (optional)"
        placeholder="What did you work on today? (optional)"
        rows="4"
        style={{ width: '100%', padding: '12px 16px', border: `1px solid ${colors.border}`, borderRadius: radius.card, fontSize: textSize.input, fontFamily: 'inherit', marginBottom: '24px', resize: 'none', boxSizing: 'border-box' }}
      />
      <div style={{ display: 'flex', gap: '12px' }}>
        <Button variant="secondary" size="lg" disabled={loading} onClick={onClose} style={{ flex: 1 }}>
          Cancel
        </Button>
        <Button variant={switchTo ? 'primary' : 'danger'} size="lg" disabled={loading} onClick={onSubmit} style={{ flex: 1 }}>
          {action}
        </Button>
      </div>
    </Modal>
  );
};

export default SessionNotesModal;
