import Modal from '../Modal';
import { colors } from '@shared/colors.mjs';
import Button from '../ui/Button';

const ClockOutConfirmModal = ({ isOpen, onClose, onConfirm, activeEntry, elapsed }) => (
  <Modal isOpen={isOpen} onClose={() => onClose()} title="Clock Out" size="sm">
    <p style={{ color: colors.textSoft, marginBottom: '24px', textAlign: 'center' }}>
      Are you sure you want to clock out?
    </p>
    {activeEntry && (
      <div style={{
        marginBottom: '24px',
        padding: '16px',
        backgroundColor: colors.panel,
        borderRadius: '12px',
        textAlign: 'center'
      }}>
        <div style={{ fontSize: '24px', fontWeight: 600, fontFamily: 'monospace', color: colors.text }}>
          {elapsed}
        </div>
        <div style={{ fontSize: '14px', color: colors.textSoft, marginTop: '4px', textTransform: 'capitalize' }}>
          {activeEntry.type}{activeEntry.studentName && ` with ${activeEntry.studentName}`}
        </div>
      </div>
    )}
    <div style={{ display: 'flex', gap: '12px' }}>
      <Button variant="secondary" onClick={() => onClose()} style={{ flex: 1 }}>
        Cancel
      </Button>
      <Button variant="danger" onClick={onConfirm} style={{ flex: 1 }}>
        Clock Out
      </Button>
    </div>
  </Modal>
);

export default ClockOutConfirmModal;
