import Modal from '../Modal';

const SessionNotesModal = ({ isOpen, onClose, activeEntry, notes, setNotes, clockInType, loading, onSkip, onSubmit }) => (
  <Modal
    isOpen={isOpen}
    onClose={onClose}
    title="Session Notes"
    size="md"
  >
    {activeEntry && (
      <p style={{ fontSize: '14px', color: '#6b7280', marginBottom: '16px' }}>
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
      style={{ width: '100%', padding: '12px 16px', border: '1px solid #d1d5db', borderRadius: '12px', fontSize: '16px', marginBottom: '24px', resize: 'none', boxSizing: 'border-box' }}
    />
    <div style={{ display: 'flex', gap: '12px' }}>
      <button
        disabled={loading}
        onClick={onSkip}
        style={{ flex: 1, padding: '12px', border: '1px solid #d1d5db', borderRadius: '12px', background: 'white', cursor: 'pointer' }}
      >
        Skip
      </button>
      <button
        disabled={loading}
        onClick={onSubmit}
        style={{
          flex: 1,
          padding: '12px',
          border: 'none',
          borderRadius: '12px',
          backgroundColor: clockInType?.startsWith('switchTo') ? (
            clockInType === 'switchToTutoring' ? '#4e6b35' : clockInType === 'switchToAdmin' ? '#4b5563' : '#6b8e23'
          ) : '#dc2626',
          color: 'white',
          cursor: 'pointer'
        }}
      >
        {clockInType?.startsWith('switchTo')
          ? `Switch to ${clockInType.replace('switchTo', '').replace(/^./, c => c.toUpperCase()).replace(/([a-z])([A-Z])/g, '$1 $2')}`
          : 'Clock Out'}
      </button>
    </div>
  </Modal>
);

export default SessionNotesModal;
