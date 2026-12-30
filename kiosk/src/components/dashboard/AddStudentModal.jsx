import Modal from '../Modal';
import Notice from '../ui/Notice';
import { colors } from '@shared/colors.mjs';

const AddStudentModal = ({ isOpen, onClose, onSubmit, firstName, setFirstName, lastName, setLastName, adding, error }) => (
  <Modal isOpen={isOpen} onClose={onClose} title="Add New Student" size="sm">
    <form onSubmit={onSubmit}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '24px' }}>
        <div>
          <label htmlFor="new-student-first-name" style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: colors.textBody, marginBottom: '4px' }}>First Name *</label>
          <input
            id="new-student-first-name"
            type="text"
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            placeholder="First name"
            autoFocus
            style={{ width: '100%', padding: '12px 16px', border: `1px solid ${colors.border}`, borderRadius: '12px', fontSize: '16px', boxSizing: 'border-box' }}
          />
        </div>
        <div>
          <label htmlFor="new-student-last-name" style={{ display: 'block', fontSize: '13px', fontWeight: 600, color: colors.textBody, marginBottom: '4px' }}>Last Name *</label>
          <input
            id="new-student-last-name"
            type="text"
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            placeholder="Last name"
            style={{ width: '100%', padding: '12px 16px', border: `1px solid ${colors.border}`, borderRadius: '12px', fontSize: '16px', boxSizing: 'border-box' }}
          />
        </div>
      </div>
      {error && (
        <Notice tone="error" style={{ margin: '-12px 0 16px' }}>{error}</Notice>
      )}
      <div style={{ display: 'flex', gap: '12px' }}>
        <button type="button" disabled={adding} onClick={onClose} style={{ flex: 1, padding: '12px', border: `1px solid ${colors.border}`, borderRadius: '12px', background: 'white', cursor: adding ? 'default' : 'pointer', opacity: adding ? 0.6 : 1 }}>Cancel</button>
        <button type="submit" disabled={adding || !firstName.trim() || !lastName.trim()} style={{ flex: 1, padding: '12px', border: 'none', borderRadius: '12px', backgroundColor: colors.brand, color: 'white', cursor: adding ? 'default' : 'pointer', opacity: (adding || !firstName.trim() || !lastName.trim()) ? 0.5 : 1 }}>{adding ? 'Adding…' : 'Add'}</button>
      </div>
    </form>
  </Modal>
);

export default AddStudentModal;
