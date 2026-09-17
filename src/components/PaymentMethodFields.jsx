import { useEffect, useRef, useState } from 'react';
import { mountCardFields, mountBankFields } from '../services/quickbooksPaymentSdk';
import { inputStyle as sharedInputStyle, labelStyle } from '../styles/common';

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
  borderRadius: '8px',
  border: active ? '2px solid #4e6b35' : '1px solid #d1d5db',
  backgroundColor: active ? '#f0f5ec' : 'white',
  color: '#374151',
  fontWeight: 600,
  fontSize: '15px',
  cursor: 'pointer'
});

// Intuit's hosted iframe renders inside this container to whatever size it
// needs — the fixed height/border here is just a placeholder frame so the
// form doesn't jump once the SDK mounts into it.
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
  onError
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

  useEffect(() => {
    let cancelled = false;
    setMounting(true);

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
          onError(err);
        }
      }
    };
    mount();

    return () => {
      cancelled = true;
      handleRef.current?.destroy();
      handleRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentType, idPrefix]);

  return (
    <>
      <div style={{ display: 'flex', gap: '10px', marginBottom: '14px' }}>
        <button
          type="button"
          aria-pressed={paymentType === 'card'}
          style={tabButtonStyle(paymentType === 'card')}
          onClick={() => onTypeChange('card')}
        >
          Credit / Debit Card
        </button>
        <button
          type="button"
          aria-pressed={paymentType === 'ach'}
          style={tabButtonStyle(paymentType === 'ach')}
          onClick={() => onTypeChange('ach')}
        >
          Bank Account (ACH)
        </button>
      </div>

      {mounting && (
        <p style={{ fontSize: '13px', color: '#6b7280', marginBottom: '10px' }}>
          Loading secure payment fields…
        </p>
      )}

      {paymentType === 'card' ? (
        <>
          {/* These containers hold Intuit's hosted-field iframes, not real
              <input> elements, so htmlFor (which only targets actual form
              controls) wouldn't associate anything — aria-labelledby is the
              correct technique for labeling a non-form-control container. */}
          <label id={`${idPrefix}-card-number-label`} style={labelStyle}>Card Number *</label>
          <div id={`${idPrefix}-card-number`} aria-labelledby={`${idPrefix}-card-number-label`} style={hostedFieldContainerStyle} />

          <div style={{ display: 'flex', gap: '10px' }}>
            <div style={{ flex: 1 }}>
              <label id={`${idPrefix}-card-expiry-label`} style={labelStyle}>Expiration *</label>
              <div id={`${idPrefix}-card-expiry`} aria-labelledby={`${idPrefix}-card-expiry-label`} style={hostedFieldContainerStyle} />
            </div>
            <div style={{ flex: 1 }}>
              <label id={`${idPrefix}-card-cvc-label`} style={labelStyle}>CVC *</label>
              <div id={`${idPrefix}-card-cvc`} aria-labelledby={`${idPrefix}-card-cvc-label`} style={hostedFieldContainerStyle} />
            </div>
          </div>

          <label id={`${idPrefix}-card-postal-label`} style={labelStyle}>Billing Zip Code *</label>
          <div id={`${idPrefix}-card-postal`} aria-labelledby={`${idPrefix}-card-postal-label`} style={hostedFieldContainerStyle} />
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
          <div id={`${idPrefix}-bank-routing`} aria-labelledby={`${idPrefix}-bank-routing-label`} style={hostedFieldContainerStyle} />

          <label id={`${idPrefix}-bank-account-label`} style={labelStyle}>Account Number *</label>
          <div id={`${idPrefix}-bank-account`} aria-labelledby={`${idPrefix}-bank-account-label`} style={hostedFieldContainerStyle} />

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
