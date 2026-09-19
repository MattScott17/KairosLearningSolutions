import { useCallback, useRef, useState } from 'react';
import ConfirmContext from './confirmContext';
import Modal from './Modal';
import Button from './ui/Button';

// Promise-based replacement for window.confirm:
//   const confirm = useConfirm();
//   if (!(await confirm({ title, message, confirmLabel, tone: 'danger' }))) return;
// Resolves true on confirm, false on cancel / Escape / backdrop click.
export const ConfirmProvider = ({ children }) => {
  const [request, setRequest] = useState(null);
  const resolverRef = useRef(null);

  const confirm = useCallback((options) => new Promise((resolve) => {
    // A second call while one is open cancels the first rather than leaking it.
    if (resolverRef.current) resolverRef.current(false);
    resolverRef.current = resolve;
    setRequest(typeof options === 'string' ? { message: options } : options);
  }), []);

  const settle = (result) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setRequest(null);
    if (resolve) resolve(result);
  };

  const tone = request?.tone || 'default';
  const isDiscard = request?.tone === 'discard';

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      <Modal
        isOpen={Boolean(request)}
        onClose={() => settle(false)}
        title={request?.title || 'Are you sure?'}
        size="sm"
        zIndex={70}
        footer={request && (
          <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
            <Button variant="secondary" size="lg" style={{ flex: 1, minWidth: '120px' }} onClick={() => settle(false)}>
              {request.cancelLabel || (isDiscard ? 'Keep editing' : 'Cancel')}
            </Button>
            <Button
              variant={tone === 'danger' || isDiscard ? 'danger' : 'primary'}
              size="lg"
              style={{ flex: 1, minWidth: '120px' }}
              onClick={() => settle(true)}
            >
              {request.confirmLabel || (isDiscard ? 'Discard' : 'Continue')}
            </Button>
          </div>
        )}
      >
        <p style={{ margin: 0, fontSize: '16px', lineHeight: 1.5, color: '#374151' }}>
          {request?.message}
        </p>
      </Modal>
    </ConfirmContext.Provider>
  );
};
