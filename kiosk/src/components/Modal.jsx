import { useEffect, useRef } from 'react';
import useBreakpoint from '../hooks/useBreakpoint';
import { colors } from '@shared/colors.mjs';

// Shared stack of currently-open modal instances so that when several are
// stacked (e.g. a booking modal opened from a room-detail modal), Escape
// closes only the topmost one instead of every open modal at once.
// The last real element focused anywhere (a disabled opener drops focus to
// <body> before the dialog opens).
let lastFocusedElement = null;
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (event) => {
    if (event.target && event.target !== document.body) lastFocusedElement = event.target;
  });
}

let openModalStack = [];

const Modal = ({ isOpen, onClose, title, children, footer, size = 'md', zIndex = 50 }) => {
  const { isMobile } = useBreakpoint();
  const dialogRef = useRef(null);
  const previouslyFocusedRef = useRef(null);
  const instanceIdRef = useRef(Symbol('modal'));
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return undefined;

    const instanceId = instanceIdRef.current;
    openModalStack = [...openModalStack, instanceId];
    // An opener that was disabled while its request ran has already lost
    // focus: fall back to the last element the user actually focused.
    previouslyFocusedRef.current = document.activeElement && document.activeElement !== document.body
      ? document.activeElement
      : lastFocusedElement;

    const focusableSelector = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
    const focusFirst = () => {
      const node = dialogRef.current;
      if (!node) return;
      // An element marked data-autofocus (e.g. the prompt dialog's input) wins
      // over the header close button, which is otherwise first in DOM order.
      const preferred = node.querySelector('[data-autofocus]');
      const focusable = node.querySelectorAll(focusableSelector);
      (preferred || focusable[0] || node).focus();
    };
    focusFirst();

    const handleKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (openModalStack[openModalStack.length - 1] !== instanceId) return;
        // An open MoreMenu handles its own Escape (closes just the menu).
        if (event.target && event.target.closest && event.target.closest('[role="menu"]')) return;
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab') return;
      if (openModalStack[openModalStack.length - 1] !== instanceId) return;
      const node = dialogRef.current;
      if (!node) return;
      const focusable = Array.from(node.querySelectorAll(focusableSelector))
        .filter((el) => !el.disabled && el.offsetParent !== null);
      if (focusable.length === 0) return;

      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown, true);

    return () => {
      document.removeEventListener('keydown', handleKeyDown, true);
      openModalStack = openModalStack.filter((id) => id !== instanceId);
      if (previouslyFocusedRef.current && previouslyFocusedRef.current.focus) {
        previouslyFocusedRef.current.focus();
      }
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const sizeWidths = {
    sm: '400px',
    md: '500px',
    lg: '600px',
    xl: '800px'
  };

  return (
    <div style={{
      position: 'fixed',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      zIndex,
      display: 'flex',
      // Bottom sheet on phones: easier thumb reach, and the sticky header/footer
      // keep the title and actions visible while the body scrolls.
      alignItems: isMobile ? 'flex-end' : 'center',
      justifyContent: 'center',
      padding: isMobile ? 0 : '16px'
    }}>
      {/* Backdrop */}
      <div
        onClick={onClose}
        aria-hidden="true"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.5)'
        }}
      />

      {/* Modal */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={title || undefined}
        tabIndex={-1}
        style={{
          position: 'relative',
          backgroundColor: 'white',
          borderRadius: isMobile ? '16px 16px 0 0' : '16px',
          boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
          width: '100%',
          maxWidth: isMobile ? '100%' : sizeWidths[size],
          maxHeight: isMobile ? '92vh' : '90vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
      >
        {/* Header */}
        {title && (
          <div style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '16px 16px 16px 24px',
            borderBottom: `1px solid ${colors.line}`,
            flexShrink: 0
          }}>
            <h3 style={{
              fontSize: '20px',
              fontWeight: 700,
              color: colors.text,
              margin: 0,
              overflowWrap: 'anywhere',
              minWidth: 0
            }}>{title}</h3>
            <button
              onClick={onClose}
              aria-label="Close dialog"
              style={{
                background: 'none',
                border: 'none',
                color: colors.textMuted,
                fontSize: '28px',
                fontWeight: 700,
                cursor: 'pointer',
                minWidth: '44px',
                minHeight: '44px',
                lineHeight: 1
              }}
            >
              ×
            </button>
          </div>
        )}

        {/* Content */}
        <div style={{ padding: '24px', overflowY: 'auto', flex: 1 }}>
          {children}
        </div>

        {footer && (
          <div style={{
            padding: '16px 24px',
            borderTop: `1px solid ${colors.line}`,
            flexShrink: 0
          }}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
};

export default Modal;
