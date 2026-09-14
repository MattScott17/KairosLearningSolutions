import { useState, useEffect } from 'react';
import { getPaymentLinkContext, attachPaymentMethodByToken } from '../services/paymentMethodService';
import PaymentMethodFields from '../components/PaymentMethodFields';
import KairosLogo from '../components/KairosLogo';

const cardStyle = {
  backgroundColor: 'white',
  borderRadius: '12px',
  padding: '24px',
  boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
  maxWidth: '520px',
  margin: '0 auto'
};

const paragraphStyle = { fontSize: '14px', color: '#374151', lineHeight: 1.6, marginBottom: '12px' };

const primaryButtonStyle = (disabled) => ({
  padding: '16px 20px',
  borderRadius: '10px',
  border: 'none',
  fontSize: '16px',
  fontWeight: 700,
  cursor: disabled ? 'default' : 'pointer',
  backgroundColor: '#4e6b35',
  color: 'white',
  opacity: disabled ? 0.6 : 1,
  width: '100%',
  minHeight: '52px'
});

const getTokenFromUrl = () => {
  const params = new URLSearchParams(window.location.search);
  return params.get('token') || '';
};

const STATUS_MESSAGES = {
  not_found: 'This payment link isn\'t valid. Please double-check the link, or contact the office for a new one.',
  expired: 'This payment link has expired. Please contact the office and ask them to send a new one.',
  already_completed: 'A payment method has already been added for your family — thank you! If you believe this is a mistake, please contact the office.'
};

const AddPaymentMethod = () => {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(null);
  const [context, setContext] = useState(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const [paymentType, setPaymentType] = useState('card');
  const [accountName, setAccountName] = useState('');
  const [accountType, setAccountType] = useState('checking');
  const [fieldsHandle, setFieldsHandle] = useState(null);

  useEffect(() => {
    const token = getTokenFromUrl();
    if (!token) {
      setStatus('not_found');
      setLoading(false);
      return;
    }
    getPaymentLinkContext(token)
      .then((result) => {
        setStatus(result.status);
        if (result.status === 'ok') {
          setContext(result);
          setAccountName(result.contactName || '');
        }
      })
      .catch((err) => {
        console.error('Failed to load payment link context:', err);
        setStatus('not_found');
      })
      .finally(() => setLoading(false));
  }, []);

  // Error codes this page deliberately throws with a family-safe message
  // (see attachPaymentMethodByToken/getPaymentLinkContext) — anything else,
  // including a sanitized "internal" from an unexpected QuickBooks/network
  // failure, should show a generic message rather than a raw error code.
  const FAMILY_SAFE_ERROR_CODES = new Set(['failed-precondition', 'invalid-argument', 'not-found', 'resource-exhausted']);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setError('');

    if (!fieldsHandle) {
      setError('The payment form is still loading — please wait a moment and try again.');
      return;
    }
    if (paymentType === 'ach' && !accountName.trim()) {
      setError('Please enter the name on the account.');
      return;
    }

    setSubmitting(true);
    try {
      const intuitToken = paymentType === 'card'
        ? await fieldsHandle.tokenize()
        : await fieldsHandle.tokenize(accountType, accountName.trim());

      await attachPaymentMethodByToken({
        token: getTokenFromUrl(),
        intuitToken,
        paymentType
      });
      setSubmitted(true);
    } catch (err) {
      console.error('Failed to add payment method:', err);
      const friendlyMessage = FAMILY_SAFE_ERROR_CODES.has(err.code) && err.message
        ? err.message
        : 'Something went wrong — please double-check your information and try again.';
      setError(friendlyMessage);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div style={{ minHeight: '100vh', backgroundColor: '#f3f4f6', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
        <p style={{ color: '#6b7280' }}>Loading…</p>
      </div>
    );
  }

  if (submitted) {
    return (
      <div style={{ minHeight: '100vh', backgroundColor: '#f3f4f6', padding: '24px' }}>
        <div role="status" style={cardStyle}>
          <h2 style={{ fontSize: '20px', fontWeight: 700, margin: '0 0 12px', color: '#166534' }}>Thank you!</h2>
          <p style={paragraphStyle}>Your payment method has been securely saved on file.</p>
        </div>
      </div>
    );
  }

  if (status !== 'ok') {
    return (
      <div style={{ minHeight: '100vh', backgroundColor: '#f3f4f6', padding: '24px' }}>
        <div style={cardStyle}>
          <p style={paragraphStyle}>{STATUS_MESSAGES[status] || STATUS_MESSAGES.not_found}</p>
        </div>
      </div>
    );
  }

  return (
    <div style={{ minHeight: '100vh', backgroundColor: '#f3f4f6', padding: '24px' }}>
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>

        {error && (
          <div role="alert" style={{ ...cardStyle, backgroundColor: '#fef2f2', color: '#dc2626', fontWeight: 600 }}>{error}</div>
        )}

        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '12px' }}>
            <KairosLogo size="sm" />
          </div>
          <h2 style={{ fontSize: '18px', fontWeight: 700, textAlign: 'center', margin: '0 0 2px' }}>Kairos Learning Solutions</h2>
          <h3 style={{ fontSize: '15px', fontWeight: 700, textAlign: 'center', margin: '0 0 18px' }}>Add a Payment Method</h3>

          <p style={paragraphStyle}>
            Hi {context.contactName || 'there'} — to hold your family's tutoring spot, we ask every family
            to keep a payment method on file. This covers all of your children, not just the one whose
            booking sent you this link. Your card or bank information is entered directly into our secure
            payment processor's own form below — it is never seen or stored by Kairos.
          </p>
          <p style={{ ...paragraphStyle, fontWeight: 700 }}>
            You will not be charged today or automatically billed — this just saves a payment method on
            file for when it's needed.
          </p>

          <PaymentMethodFields
            paymentType={paymentType}
            onTypeChange={(type) => {
              // Switching tabs starts a fresh mount attempt — clear any
              // error from the PREVIOUS tab's load failure, otherwise the
              // submit button keeps reading "Payment form unavailable"
              // even while the new tab's fields are still just loading
              // (fieldsHandle is null in both cases, so the button can't
              // tell them apart without this).
              setError('');
              setPaymentType(type);
            }}
            accountName={accountName}
            onAccountNameChange={setAccountName}
            accountType={accountType}
            onAccountTypeChange={setAccountType}
            onReady={setFieldsHandle}
            onError={(err) => setError(err.message || 'Failed to load the payment form.')}
          />
        </div>

        <div style={cardStyle}>
          <button type="submit" disabled={submitting || !fieldsHandle} style={primaryButtonStyle(submitting || !fieldsHandle)}>
            {submitting
              ? 'Saving…'
              // Once an error is showing, the fields definitely aren't still
              // loading — they failed. Without this check, a load failure
              // left the button permanently reading "Loading payment
              // form…" forever, contradicting the error banner right above it.
              : !fieldsHandle
                ? (error ? 'Payment form unavailable' : 'Loading payment form…')
                : 'Save Payment Method'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default AddPaymentMethod;
