import { useState } from 'react';
import { textSize } from '../../styles/scale';
import { cardStyle } from '../../styles/common';
import { colors } from '@shared/colors.mjs';

// A card that shows only its title until it is opened. `children` is a
// function, so nothing inside is drawn (or loaded) while it is closed.
const CollapsibleCard = ({ title, children }) => {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ ...cardStyle, marginBottom: '24px', padding: 0, overflow: 'hidden' }}>
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        style={{
          width: '100%', minHeight: '56px', padding: '16px 24px', backgroundColor: 'white', border: 'none',
          cursor: 'pointer', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          fontSize: textSize.input, fontWeight: 600, color: colors.text, fontFamily: 'inherit'
        }}
      >
        <span>{title}</span>
        <svg
          width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
          style={{ transform: open ? 'rotate(180deg)' : 'rotate(0deg)', transition: 'transform 0.2s' }}
        >
          <path d="M6 9l6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div style={{ borderTop: `1px solid ${colors.line}`, padding: '16px 24px' }}>{children()}</div>
      )}
    </div>
  );
};

export default CollapsibleCard;
