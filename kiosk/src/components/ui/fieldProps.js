import { inputStyle, inputErrorStyle } from '../../styles/common';

// What every box in a form needs: its look, red when wrong, and its help and
// error read out with it.
export const fieldProps = ({ id, error, hint, style }) => ({
  id,
  style: { ...inputStyle, ...style, ...(error ? inputErrorStyle : null) },
  'aria-invalid': error ? 'true' : undefined,
  'aria-describedby': [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(' ') || undefined
});
