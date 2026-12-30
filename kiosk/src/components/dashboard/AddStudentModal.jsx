import { textSize, radius } from '../../styles/scale';
import Modal from '../Modal';
import Notice from '../ui/Notice';
import { colors } from '@shared/colors.mjs';
import Button from '../ui/Button';

const AddStudentModal = ({ isOpen, onClose, onSubmit, firstName, setFirstName, lastName, setLastName, adding, error }) => (
  <Modal isOpen={isOpen} onClose={onClose} title="Add New Student" size="sm">
    <form onSubmit={onSubmit}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', marginBottom: '24px' }}>
        <div>
          <label htmlFor="new-student-first-name" style={{ display: 'block', fontSize: textSize.note, fontWeight: 600, color: colors.textBody, marginBottom: '4px' }}>First Name *</label>
          <input
            id="new-student-first-name"
            type="text"
            value={firstName}
            onChange={(e) => setFirstName(e.target.value)}
            placeholder="First name"
            autoFocus
            style={{ width: '100%', padding: '12px 16px', border: `1px solid ${colors.border}`, borderRadius: radius.card, fontSize: textSize.input, boxSizing: 'border-box' }}
          />
        </div>
        <div>
          <label htmlFor="new-student-last-name" style={{ display: 'block', fontSize: textSize.note, fontWeight: 600, color: colors.textBody, marginBottom: '4px' }}>Last Name *</label>
          <input
            id="new-student-last-name"
            type="text"
            value={lastName}
            onChange={(e) => setLastName(e.target.value)}
            placeholder="Last name"
            style={{ width: '100%', padding: '12px 16px', border: `1px solid ${colors.border}`, borderRadius: radius.card, fontSize: textSize.input, boxSizing: 'border-box' }}
          />
        </div>
      </div>
      {error && (
        <Notice tone="error" style={{ margin: '-12px 0 16px' }}>{error}</Notice>
      )}
      <div style={{ display: 'flex', gap: '12px' }}>
        <Button variant="secondary" disabled={adding} onClick={onClose} style={{ flex: 1 }}>Cancel</Button>
        <Button type="submit" disabled={adding || !firstName.trim() || !lastName.trim()} style={{ flex: 1 }}>{adding ? 'Adding…' : 'Add'}</Button>
      </div>
    </form>
  </Modal>
);

export default AddStudentModal;
