import { textSize, radius } from '../styles/scale';
import { useState, useEffect, useRef } from 'react';
import { getPaymentLinkContext, attachPaymentMethodByToken } from '../services/paymentMethodService';
import PaymentMethodFields from '../components/PaymentMethodFields';
import PublicShell, { PublicCard } from '../components/PublicShell';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import { colors } from '@shared/colors.mjs';
import { getCallableErrorInfo } from '../services/callableErrors';

const BRAND = colors.brand;
const MAX_WIDTH = 520;

const paragraphStyle = { fontSize: textSize.body, color: colors.textBody, lineHeight: 1.6, marginBottom: '12px' };

const LockIcon = () => (
  <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ flexShrink: 0 }}>
    <rect x="4" y="11" width="16" height="10" rx="2" />
    <path d="M8 11V7a4 4 0 0 1 8 0v4" />
  </svg>
);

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
  const errorRef = useRef(null);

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

  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [error]);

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
      let intuitToken;
      try {
        intuitToken = paymentType === 'card'
          ? await fieldsHandle.tokenize()
          : await fieldsHandle.tokenize(accountType, accountName.trim());
      } catch (tokenizeErr) {
        // The SDK wrapper's rejections carry Intuit's moreInfo or a
        // family-friendly fallback, so surface them directly.
        console.error('Failed to tokenize payment details:', tokenizeErr);
        setError(tokenizeErr?.message || 'Could not process those payment details. Please double-check them and try again.');
        return;
      }

      await attachPaymentMethodByToken({
        token: getTokenFromUrl(),
        intuitToken,
        paymentType
      });
      setSubmitted(true);
    } catch (err) {
      console.error('Failed to add payment method:', err);
      const info = getCallableErrorInfo(err);
      const friendlyMessage = FAMILY_SAFE_ERROR_CODES.has(info.code)
        ? info.message
        : 'Something went wrong — please double-check your information and try again.';
      setError(friendlyMessage);
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <PublicShell maxWidth={MAX_WIDTH}>
        <p role="status" style={{ ...paragraphStyle, margin: 0, textAlign: 'center' }}>Loading…</p>
      </PublicShell>
    );
  }

  if (submitted) {
    return (
      <PublicShell maxWidth={MAX_WIDTH}>
        <div role="status" style={{ textAlign: 'center' }}>
          <div aria-hidden="true" style={{ width: '48px', height: '48px', borderRadius: radius.round, backgroundColor: colors.brandTint, color: BRAND, fontSize: textSize.big, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>✓</div>
          <h1 style={{ fontSize: textSize.pageTitle, fontWeight: 700, margin: '0 0 12px', color: BRAND }}>Thank you!</h1>
          <p style={paragraphStyle}>Your payment method has been securely saved on file.</p>
          <p style={{ ...paragraphStyle, margin: 0 }}>You can close this page.</p>
        </div>
      </PublicShell>
    );
  }

  if (status !== 'ok') {
    const completed = status === 'already_completed';
    return (
      <PublicShell maxWidth={MAX_WIDTH} tone={completed ? 'default' : 'amber'}>
        <h1 style={{ fontSize: textSize.title, fontWeight: 700, margin: '0 0 12px', color: completed ? BRAND : colors.warning }}>
          {completed ? 'Payment method already added' : 'This link can\'t be used'}
        </h1>
        <p style={paragraphStyle}>{STATUS_MESSAGES[status] || STATUS_MESSAGES.not_found}</p>
      </PublicShell>
    );
  }

  const unavailable = !fieldsHandle && !!error;
  const buttonDisabled = submitting || !fieldsHandle;

  return (
    <PublicShell card={false} maxWidth={MAX_WIDTH} showLegalLinks>
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>

        <div ref={errorRef} tabIndex={-1} style={{ outline: 'none', scrollMarginTop: '16px' }}>
          {error && <Notice tone="error">{error}</Notice>}
        </div>

        <PublicCard maxWidth={MAX_WIDTH}>
          <div
            style={{ display: 'flex', alignItems: 'center', gap: '10px', padding: '12px 14px', marginBottom: '16px', borderRadius: radius.box, backgroundColor: colors.brandTint, border: `1px solid ${colors.brandBorder}`, color: colors.brandDark, fontWeight: 700, fontSize: textSize.roomy }}
          >
            <LockIcon />
            <span>No charge today. Your payment details are saved securely.</span>
          </div>
          <h1 style={{ fontSize: textSize.title, fontWeight: 700, textAlign: 'center', margin: '0 0 18px' }}>Add a Payment Method</h1>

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
            onRetry={() => setError('')}
            onError={(err) => setError(err.message || 'Failed to load the payment form.')}
          />
        </PublicCard>

        <PublicCard maxWidth={MAX_WIDTH}>
          <Button type="submit" size="lg" fullWidth disabled={buttonDisabled} style={{ fontSize: textSize.input, fontWeight: 700 }}>
            {submitting
              ? 'Saving…'
              // Once an error is showing, the fields definitely aren't still
              // loading — they failed, so say so rather than implying a wait.
              // While loading, the fields' own "Loading secure payment
              // fields…" is the single loading indicator.
              : unavailable
                ? 'Payment form unavailable'
                : 'Save Payment Method'}
          </Button>
        </PublicCard>
      </form>
    </PublicShell>
  );
};

export default AddPaymentMethod;
