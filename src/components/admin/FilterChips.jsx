import useAdminLayout from './useAdminLayout';

// Segmented filter (All / Active / Archived...). aria-pressed marks the
// current choice; chips are 44px tall on touch.
const FilterChips = ({ options, value, onChange, label }) => {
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
              color: selected ? 'white' : '#6b7280',
              textTransform: 'capitalize'
            }}
          >
            {option}
          </button>
        );
      })}
    </div>
  );
};

export default FilterChips;
