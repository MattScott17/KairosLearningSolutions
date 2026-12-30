import useAdminLayout from './useAdminLayout';
import ToggleButton from '../ui/ToggleButton';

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
          <ToggleButton small={!touch} key={option} selected={selected} onClick={() => onChange(option)}>
            {(labels && labels[option]) || defaultLabel(option)}
          </ToggleButton>
        );
      })}
    </div>
  );
};

export default FilterChips;
