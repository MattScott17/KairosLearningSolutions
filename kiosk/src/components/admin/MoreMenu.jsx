import { textSize, radius, shadow } from '../../styles/scale';
import { useEffect, useRef, useState } from 'react';
import Button from '../ui/Button';
import { colors } from '@shared/colors.mjs';

// "⋯ More" overflow menu for secondary row actions. Button is
// aria-haspopup/aria-expanded; the menu closes on Escape (focus returns to
// the button), outside click, or choosing an item; arrow keys move between
// items; items are 44px tall.
const MoreMenu = ({ items, size = 'sm', label = 'More', ariaLabel }) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);
  const menuRef = useRef(null);
  const focusButton = () => rootRef.current?.querySelector('[aria-haspopup]')?.focus();
  const visibleItems = items.filter(Boolean);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [open]);

  useEffect(() => {
    if (open) menuRef.current?.querySelector('[role="menuitem"]:not(:disabled)')?.focus();
  }, [open]);

  if (visibleItems.length === 0) return null;

  const handleKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      setOpen(false);
      focusButton();
      return;
    }
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const nodes = Array.from(menuRef.current?.querySelectorAll('[role="menuitem"]:not(:disabled)') || []);
    if (nodes.length === 0) return;
    const index = nodes.indexOf(document.activeElement);
    const next = e.key === 'ArrowDown' ? (index + 1) % nodes.length : (index - 1 + nodes.length) % nodes.length;
    nodes[next].focus();
  };

  return (
    <div ref={rootRef} style={{ position: 'relative', display: 'inline-block' }} onKeyDown={handleKeyDown}>
      <Button
          variant="secondary"
          size={size}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label={ariaLabel}
          onClick={() => setOpen((v) => !v)}
        >
          <span aria-hidden="true">⋯</span> {label}
        </Button>
      {open && (
        <div
          ref={menuRef}
          role="menu"
          style={{
            position: 'absolute',
            right: 0,
            top: 'calc(100% + 4px)',
            zIndex: 30,
            minWidth: '200px',
            padding: '4px',
            backgroundColor: 'white',
            border: `1px solid ${colors.line}`,
            borderRadius: radius.box,
            boxShadow: shadow.menu
          }}
        >
          {visibleItems.map((item) => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => {
                setOpen(false);
                focusButton();
                item.onClick();
              }}
              style={{
                display: 'block',
                width: '100%',
                textAlign: 'left',
                minHeight: '44px',
                padding: '10px 12px',
                border: 'none',
                borderRadius: radius.box,
                backgroundColor: 'transparent',
                fontSize: textSize.body,
                fontWeight: 500,
                fontFamily: 'inherit',
                color: item.danger ? colors.danger : colors.textBody,
                cursor: item.disabled ? 'not-allowed' : 'pointer',
                opacity: item.disabled ? 0.6 : 1
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default MoreMenu;
