import useAdminLayout from './useAdminLayout';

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
              backgroundColor: selected ? '#4e6b35' : '#f3f4f6',
              // #4b5563 on #f3f4f6 is 7.5:1 (the previous #6b7280 was 4.4:1,
              // just under the WCAG AA 4.5:1 minimum for 13px text).
              color: selected ? 'white' : '#4b5563'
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
