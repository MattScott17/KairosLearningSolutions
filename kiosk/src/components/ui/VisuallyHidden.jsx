import { createElement } from 'react';

const hidden = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap'
};

// Words for screen readers only.
const VisuallyHidden = ({ as = 'span', children, ...rest }) => createElement(as, { style: hidden, ...rest }, children);

export default VisuallyHidden;
