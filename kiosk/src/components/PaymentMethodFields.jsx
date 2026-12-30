import { textSize, radius } from '../styles/scale';
import { useEffect, useRef, useState } from 'react';
import { mountCardFields, mountBankFields } from '../services/quickbooksPaymentSdk';
import { inputStyle as sharedInputStyle, labelStyle } from '../styles/common';
import Button from './ui/Button';
import { OfficeContact } from './PublicShell';
import { colors } from '@shared/colors.mjs';

// Shared by the public /add-payment-method page and the staff phone-entry
// modal — one form, one mount lifecycle, instead of two hand-copied
// duplicates. Card/bank number fields render as Intuit-hosted iframes
// mounted into the container divs below; this component's own state only
// ever holds the non-sensitive fields (account type, name on account) —
// never a card number, CVC, or bank account/routing number.
let mountCounter = 0;

// This form stacks label/input pairs directly with no `gap` on the
// surrounding container, so marginBottom here still does real
// vertical-rhythm work between fields — kept as a local override rather
// than baked into the shared constant.
const inputStyle = {
  ...sharedInputStyle,
  marginBottom: '14px'
};

// minHeight 44px meets Apple/Google's minimum recommended touch target —
// this sits at the top of a form most families will fill out on a phone.
const tabButtonStyle = (active) => ({
  flex: 1,
  padding: '12px 10px',
  minHeight: '44px',
  borderRadius: radius.box,
  border: active ? `2px solid ${colors.brand}` : `1px solid ${colors.border}`,
  backgroundColor: active ? colors.brandTint : 'white',
  color: colors.textBody,
  fontWeight: 600,
  fontSize: textSize.roomy,
  cursor: 'pointer'
});

// Intuit's hosted iframe renders inside this container to whatever size it
// needs — the fixed height/border here is just a placeholder frame so the
// form doesn't jump once the SDK mounts into it.
// The container is a plain div wrapping a cross-origin iframe, so the global
// :focus-visible ring never fires on it — :focus-within (see FOCUS_CSS) does.
const FOCUS_CSS = `.pm-hosted:focus-within{outline:2px solid ${colors.brand};outline-offset:1px;border-color:${colors.brand} !important}`;

const hostedFieldContainerStyle = {
  ...inputStyle,
  padding: 0,
  minHeight: '44px'
};

const PaymentMethodFields = ({
  paymentType,
  onTypeChange,
  accountName,
  onAccountNameChange,
  accountType,
  onAccountTypeChange,
  onReady,
  onError,
  onRetry
}) => {
  const idPrefixRef = useRef(null);
  if (!idPrefixRef.current) {
    mountCounter += 1;
    idPrefixRef.current = `pm-${mountCounter}`;
  }
  const idPrefix = idPrefixRef.current;
  const handleRef = useRef(null);
  // Tracks whether Intuit's hosted-fields script/iframes have finished
  // loading — without this, the field containers render as empty bordered
  // boxes for however long that external script takes on a slow
  // connection, indistinguishable from a broken form.
  const [mounting, setMounting] = useState(true);
  // Set when the hosted fields failed to load; the Retry button bumps
  // `attempt`, which re-runs the mount effect below.
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setMounting(true);
    setFailed(false);
    // Drop any handle the parent still holds from a previous mount (e.g. the
    // card handle after switching to ACH) so it can't tokenize against a
    // destroyed/wrong field set while this mount is in flight or if it fails.
    onReady(null);

    const mount = async () => {
      try {
        handleRef.current?.destroy();
        handleRef.current = null;
        const handle = paymentType === 'card'
          ? await mountCardFields({
            number: `${idPrefix}-card-number`,
            expiry: `${idPrefix}-card-expiry`,
            cvc: `${idPrefix}-card-cvc`,
            postalCode: `${idPrefix}-card-postal`
          })
          : await mountBankFields({
            accountNumber: `${idPrefix}-bank-account`,
            routingNumber: `${idPrefix}-bank-routing`
          });
        if (cancelled) {
          // The effect was cleaned up (paymentType changed again, or the
          // component unmounted) while this mount was still in flight — the
          // handle it just created is otherwise never destroyed, leaking an
          // orphaned Intuit hosted-field instance on every rapid type switch.
          // The container <div> may already be gone by now (React re-render
          // removed it), so destroy() failing here is expected sometimes —
          // log it rather than letting it vanish silently, since this same
          // try/catch would otherwise swallow a genuine destroy() bug too.
          try {
            handle.destroy();
          } catch (destroyError) {
            console.error('Failed to destroy a cancelled payment field mount:', destroyError);
          }
          return;
        }
        handleRef.current = handle;
        setMounting(false);
        onReady(handle);
      } catch (err) {
        if (!cancelled) {
          setMounting(false);
          setFailed(true);
          onError(err);
        }
      }
    };
    mount();

    return () => {
      cancelled = true;
      handleRef.current?.destroy();
      handleRef.current = null;
      onReady(null);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentType, idPrefix, attempt]);

  return (
    <>
      <style>{FOCUS_CSS}</style>
      <div
        role="radiogroup"
        aria-label="Payment type"
        style={{ display: 'flex', gap: '10px', marginBottom: '14px' }}
        onKeyDown={(e) => {
          if (['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].includes(e.key)) {
            e.preventDefault();
            const next = paymentType === 'card' ? 'ach' : 'card';
            onTypeChange(next);
            e.currentTarget.querySelector(`[data-type="${next}"]`)?.focus();
          }
        }}
      >
        {[['card', 'Credit / Debit Card'], ['ach', 'Bank Account (ACH)']].map(([type, text]) => (
          <button
            key={type}
            type="button"
            role="radio"
            data-type={type}
            aria-checked={paymentType === type}
            tabIndex={paymentType === type ? 0 : -1}
            style={tabButtonStyle(paymentType === type)}
            onClick={() => onTypeChange(type)}
          >
            {text}
          </button>
        ))}
      </div>

      {mounting && (
        <p role="status" style={{ fontSize: textSize.note, color: colors.textMuted, marginBottom: '10px' }}>
          Loading secure payment fields…
        </p>
      )}

      {failed && (
        <div style={{ marginBottom: '14px', fontSize: textSize.body, color: colors.textBody }}>
          <Button
            variant="secondary"
            onClick={() => {
              if (onRetry) onRetry();
              setAttempt((n) => n + 1);
            }}
          >
            Retry loading payment form
          </Button>
          <p style={{ margin: '8px 0 0' }}>Still not working? Contact the office: <OfficeContact /></p>
        </div>
      )}

      {paymentType === 'card' ? (
        <>
          {/* These containers hold Intuit's hosted-field iframes, not real
              <input> elements, so htmlFor (which only targets actual form
              controls) wouldn't associate anything — aria-labelledby is the
              correct technique for labeling a non-form-control container. */}
          <label id={`${idPrefix}-card-number-label`} style={labelStyle}>Card Number *</label>
          <div id={`${idPrefix}-card-number`} aria-labelledby={`${idPrefix}-card-number-label`} className="pm-hosted" style={hostedFieldContainerStyle} />

          <div style={{ display: 'flex', gap: '10px' }}>
            <div style={{ flex: 1 }}>
              <label id={`${idPrefix}-card-expiry-label`} style={labelStyle}>Expiration *</label>
              <div id={`${idPrefix}-card-expiry`} aria-labelledby={`${idPrefix}-card-expiry-label`} className="pm-hosted" style={hostedFieldContainerStyle} />
            </div>
            <div style={{ flex: 1 }}>
              <label id={`${idPrefix}-card-cvc-label`} style={labelStyle}>CVC *</label>
              <div id={`${idPrefix}-card-cvc`} aria-labelledby={`${idPrefix}-card-cvc-label`} className="pm-hosted" style={hostedFieldContainerStyle} />
            </div>
          </div>

          <label id={`${idPrefix}-card-postal-label`} style={labelStyle}>Billing Zip Code *</label>
          <div id={`${idPrefix}-card-postal`} aria-labelledby={`${idPrefix}-card-postal-label`} className="pm-hosted" style={hostedFieldContainerStyle} />
        </>
      ) : (
        <>
          <label style={labelStyle} htmlFor={`${idPrefix}-account-name`}>Name on Account *</label>
          <input
            id={`${idPrefix}-account-name`}
            style={inputStyle}
            value={accountName}
            onChange={(e) => onAccountNameChange(e.target.value)}
            required
          />

          <label id={`${idPrefix}-bank-routing-label`} style={labelStyle}>Routing Number *</label>
          <div id={`${idPrefix}-bank-routing`} aria-labelledby={`${idPrefix}-bank-routing-label`} className="pm-hosted" style={hostedFieldContainerStyle} />

          <label id={`${idPrefix}-bank-account-label`} style={labelStyle}>Account Number *</label>
          <div id={`${idPrefix}-bank-account`} aria-labelledby={`${idPrefix}-bank-account-label`} className="pm-hosted" style={hostedFieldContainerStyle} />

          <label style={labelStyle} htmlFor={`${idPrefix}-account-type`}>Account Type</label>
          <select
            id={`${idPrefix}-account-type`}
            style={inputStyle}
            value={accountType}
            onChange={(e) => onAccountTypeChange(e.target.value)}
          >
            <option value="checking">Checking</option>
            <option value="savings">Savings</option>
          </select>
        </>
      )}
    </>
  );
};

export default PaymentMethodFields;
