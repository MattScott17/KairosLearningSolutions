import useAdminLayout from './useAdminLayout';
import { colors } from '@shared/colors.mjs';

// Segmented filter (All / Active / Archived...). aria-pressed marks the
// current choice; chips are 44px tall on touch.
// `labels` ({ value: 'Display label' }) overrides the text; otherwise the
// value's first letter is capitalised ("needs attention" -> "Needs attention").
const defaultLabel = (option) => {
  const text = String(option);
  return text.charAt(0).toUpperCase() + text.slice(1);
};

const FilterChips = ({ options, value, onChange, label, labels }) => {
  const { touch } = useAdminLayout();
  return (
    <div role="group" aria-label={label} style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
      {options.map((option) => {
        const selected = value === option;
        return (
          <button
            key={option}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(option)}
            style={{
              padding: '6px 14px',
              minHeight: touch ? '44px' : '36px',
              borderRadius: '8px',
              border: 'none',
              fontSize: '13px',
              fontWeight: 500,
              cursor: 'pointer',
              backgroundColor: selected ? colors.brand : colors.page,
              color: selected ? 'white' : colors.textMuted
            }}
          >
            {(labels && labels[option]) || defaultLabel(option)}
          </button>
        );
      })}
    </div>
  );
};

export default FilterChips;
