import Modal from '../Modal';

const ClockOutConfirmModal = ({ isOpen, onClose, onConfirm, activeEntry, elapsed }) => (
  <Modal isOpen={isOpen} onClose={() => onClose()} title="Clock Out" size="sm">
    <p style={{ color: '#6b7280', marginBottom: '24px', textAlign: 'center' }}>
      Are you sure you want to clock out?
    </p>
    {activeEntry && (
      <div style={{
        marginBottom: '24px',
        padding: '16px',
        backgroundColor: '#f9fafb',
        borderRadius: '12px',
        textAlign: 'center'
      }}>
        <div style={{ fontSize: '24px', fontWeight: 600, fontFamily: 'monospace', color: '#111827' }}>
          {elapsed}
        </div>
        <div style={{ fontSize: '14px', color: '#6b7280', marginTop: '4px', textTransform: 'capitalize' }}>
          {activeEntry.type}{activeEntry.studentName && ` with ${activeEntry.studentName}`}
        </div>
      </div>
    )}
    <div style={{ display: 'flex', gap: '12px' }}>
      <button
        onClick={() => onClose()}
        style={{
          flex: 1,
          padding: '14px',
          border: '1px solid #d1d5db',
          borderRadius: '12px',
          background: 'white',
          cursor: 'pointer',
          fontSize: '16px',
          fontWeight: 500
        }}
      >
        Cancel
      </button>
      <button
        onClick={onConfirm}
        style={{
          flex: 1,
          padding: '14px',
          border: 'none',
          borderRadius: '12px',
          backgroundColor: '#dc2626',
          color: 'white',
          cursor: 'pointer',
          fontSize: '16px',
          fontWeight: 600
        }}
      >
        Clock Out
      </button>
    </div>
  </Modal>
);

export default ClockOutConfirmModal;
