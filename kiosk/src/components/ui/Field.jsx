import { labelStyle, helpTextStyle, errorTextStyle } from '../../styles/common';
import { fieldProps } from './fieldProps';

// A label with its box, the help under it, and the error when there is one,
// tied together for screen readers. Pass `inputProps` for a plain text box, or
// a function as the child to draw another kind:
//   <Field id="x" label="Type">{(box) => <select {...box}>…</select>}</Field>
const Field = ({ id, label, error, hint, announce = false, inputProps, inputStyle, style, children }) => {
  const box = fieldProps({ id, error, hint, style: inputStyle });
  return (
    <div style={{ minWidth: 0, ...style }}>
      <label style={labelStyle} htmlFor={id}>{label}</label>
      {typeof children === 'function' ? children(box) : children || <input {...box} {...inputProps} />}
      {hint && <p id={`${id}-hint`} style={helpTextStyle}>{hint}</p>}
      {error && <p id={`${id}-error`} role={announce ? 'alert' : undefined} style={errorTextStyle}>{error}</p>}
    </div>
  );
};

export default Field;
