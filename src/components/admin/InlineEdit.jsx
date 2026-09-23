import Button from '../ui/Button';
import { inputStyle } from '../../styles/common';
import useAdminLayout from './useAdminLayout';

// Inline rename/email editor used in Students and Accounts rows.
// Enter saves, Escape cancels.
const InlineEdit = ({ value, onChange, onSave, onCancel, saving = false, type = 'text', placeholder, ariaLabel }) => {
  const { btnSize } = useAdminLayout();
  return (
    <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '4px' }}>
      <input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); onSave(); }
          if (e.key === 'Escape') { e.stopPropagation(); onCancel(); }
        }}
        placeholder={placeholder}
        aria-label={ariaLabel}
        autoFocus
        disabled={saving}
        style={{ ...inputStyle, width: 'auto', flex: '1 1 180px', minWidth: 0, padding: '6px 10px' }}
      />
      <Button size={btnSize} onClick={onSave} disabled={saving}>{saving ? 'Saving…' : 'Save'}</Button>
      <Button size={btnSize} variant="secondary" onClick={onCancel} disabled={saving}>Cancel</Button>
    </div>
  );
};

export default InlineEdit;
