import { textSize } from '../styles/scale';
import { useCallback, useRef, useState } from 'react';
import ConfirmContext, { PromptContext } from './confirmContext';
import Modal from './Modal';
import Button from './ui/Button';
import { inputStyle, labelStyle } from '../styles/common';
import { colors } from '@shared/colors.mjs';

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

  // Text-input variant: prompt({ title, message, label, inputMode, maxLength,
  // confirmLabel, validate }) resolves to the entered string, or null on cancel.
  // validate(value) may return an error string to keep the dialog open.
  const [promptRequest, setPromptRequest] = useState(null);
  const [promptValue, setPromptValue] = useState('');
  const [promptError, setPromptError] = useState('');
  const promptResolverRef = useRef(null);

  const prompt = useCallback((options) => new Promise((resolve) => {
    if (promptResolverRef.current) promptResolverRef.current(null);
    promptResolverRef.current = resolve;
    setPromptValue('');
    setPromptError('');
    setPromptRequest(options);
  }), []);

  const settlePrompt = (value) => {
    const resolve = promptResolverRef.current;
    promptResolverRef.current = null;
    setPromptRequest(null);
    if (resolve) resolve(value);
  };

  const submitPrompt = (e) => {
    e.preventDefault();
    const error = promptRequest?.validate ? promptRequest.validate(promptValue) : '';
    if (error) {
      setPromptError(error);
      return;
    }
    settlePrompt(promptValue);
  };

  const tone = request?.tone || 'default';
  const isDiscard = request?.tone === 'discard';

  return (
    <ConfirmContext.Provider value={confirm}>
      <PromptContext.Provider value={prompt}>
      {children}
      <Modal
        isOpen={Boolean(promptRequest)}
        onClose={() => settlePrompt(null)}
        title={promptRequest?.title || 'Enter a value'}
        size="sm"
        zIndex={70}
      >
        {promptRequest && (
          <form onSubmit={submitPrompt} noValidate>
            {promptRequest.message && (
              <p style={{ margin: '0 0 16px', fontSize: textSize.input, lineHeight: 1.5, color: colors.textBody }}>
                {promptRequest.message}
              </p>
            )}
            <label style={labelStyle} htmlFor="prompt-dialog-input">{promptRequest.label || 'Value'}</label>
            <input
              id="prompt-dialog-input"
              data-autofocus=""
              value={promptValue}
              inputMode={promptRequest.inputMode}
              maxLength={promptRequest.maxLength}
              autoComplete="off"
              aria-invalid={Boolean(promptError)}
              aria-describedby={promptError ? 'prompt-dialog-error' : undefined}
              onChange={(e) => { setPromptValue(e.target.value); setPromptError(''); }}
              style={inputStyle}
            />
            {promptError && (
              <div id="prompt-dialog-error" role="alert" style={{ color: colors.danger, fontSize: textSize.body, marginTop: '8px' }}>
                {promptError}
              </div>
            )}
            <div style={{ display: 'flex', gap: '12px', marginTop: '20px' }}>
              <Button variant="secondary" size="lg" style={{ flex: 1 }} onClick={() => settlePrompt(null)}>Cancel</Button>
              <Button type="submit" size="lg" style={{ flex: 1 }}>{promptRequest.confirmLabel || 'OK'}</Button>
            </div>
          </form>
        )}
      </Modal>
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
        <p style={{ margin: 0, fontSize: textSize.input, lineHeight: 1.5, color: colors.textBody }}>
          {request?.message}
        </p>
      </Modal>
      </PromptContext.Provider>
    </ConfirmContext.Provider>
  );
};
