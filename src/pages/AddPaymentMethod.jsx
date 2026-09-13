import { useState, useEffect } from 'react';
import { getPaymentLinkContext, attachPaymentMethodByToken } from '../services/paymentMethodService';
import { tokenizeCard, tokenizeBankAccount } from '../services/quickbooksPaymentSdk';
import KairosLogo from '../components/KairosLogo';

const cardStyle = {
  backgroundColor: 'white',
  borderRadius: '12px',
  padding: '24px',
  boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
  maxWidth: '520px',
  margin: '0 auto'
};

const inputStyle = {
  width: '100%',
  padding: '12px 14px',
  border: '1px solid #d1d5db',
  borderRadius: '8px',
  fontSize: '16px',
  boxSizing: 'border-box',
  outline: 'none',
  marginBottom: '14px'
};

const labelStyle = {
  display: 'block',
  fontSize: '13px',
  fontWeight: 600,
  color: '#374151',
  marginBottom: '6px'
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

const tabButtonStyle = (active) => ({
  flex: 1,
  padding: '10px',
  borderRadius: '8px',
  border: active ? '2px solid #4e6b35' : '1px solid #d1d5db',
  backgroundColor: active ? '#f0f5ec' : 'white',
  color: '#374151',
  fontWeight: 600,
  cursor: 'pointer'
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

  const [cardNumber, setCardNumber] = useState('');
  const [cardExpMonth, setCardExpMonth] = useState('');
  const [cardExpYear, setCardExpYear] = useState('');
  const [cardCvc, setCardCvc] = useState('');
  const [cardPostalCode, setCardPostalCode] = useState('');

  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankRoutingNumber, setBankRoutingNumber] = useState('');
  const [bankAccountType, setBankAccountType] = useState('checking');
  const [bankAccountName, setBankAccountName] = useState('');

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
          setBankAccountName(result.contactName || '');
        }
      })
      .catch((err) => {
        console.error('Failed to load payment link context:', err);
        setStatus('not_found');
      })
      .finally(() => setLoading(false));
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    if (paymentType === 'card') {
      if (!cardNumber.trim() || !cardExpMonth.trim() || !cardExpYear.trim() || !cardCvc.trim() || !cardPostalCode.trim()) {
        setError('Please complete all card fields.');
        return;
      }
    } else if (!bankAccountNumber.trim() || !bankRoutingNumber.trim() || !bankAccountName.trim()) {
      setError('Please complete all bank account fields.');
      return;
    }

    setSubmitting(true);
    try {
      const intuitToken = paymentType === 'card'
        ? await tokenizeCard({
          number: cardNumber.trim(),
          expMonth: cardExpMonth.trim(),
          expYear: cardExpYear.trim(),
          cvc: cardCvc.trim(),
          postalCode: cardPostalCode.trim()
        })
        : await tokenizeBankAccount({
          accountNumber: bankAccountNumber.trim(),
          routingNumber: bankRoutingNumber.trim(),
          accountType: bankAccountType,
          name: bankAccountName.trim()
        });

      await attachPaymentMethodByToken({
        token: getTokenFromUrl(),
        intuitToken,
        paymentType
      });
      setSubmitted(true);
    } catch (err) {
      console.error('Failed to add payment method:', err);
      setError(err.message || 'Something went wrong — please double-check your information and try again.');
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
        <div style={cardStyle}>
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
          <div style={{ ...cardStyle, backgroundColor: '#fef2f2', color: '#dc2626', fontWeight: 600 }}>{error}</div>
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
            booking sent you this link. Your card or bank information is sent directly and securely to our
            payment processor — it is never seen or stored by Kairos.
          </p>

          <div style={{ display: 'flex', gap: '10px', marginBottom: '18px' }}>
            <button type="button" style={tabButtonStyle(paymentType === 'card')} onClick={() => setPaymentType('card')}>
              Credit / Debit Card
            </button>
            <button type="button" style={tabButtonStyle(paymentType === 'ach')} onClick={() => setPaymentType('ach')}>
              Bank Account (ACH)
            </button>
          </div>

          {paymentType === 'card' ? (
            <>
              <label style={labelStyle}>Card Number *</label>
              <input style={inputStyle} value={cardNumber} onChange={(e) => setCardNumber(e.target.value)} inputMode="numeric" required />

              <div style={{ display: 'flex', gap: '10px' }}>
                <div style={{ flex: 1 }}>
                  <label style={labelStyle}>Exp. Month *</label>
                  <input style={inputStyle} value={cardExpMonth} onChange={(e) => setCardExpMonth(e.target.value)} placeholder="MM" inputMode="numeric" required />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={labelStyle}>Exp. Year *</label>
                  <input style={inputStyle} value={cardExpYear} onChange={(e) => setCardExpYear(e.target.value)} placeholder="YYYY" inputMode="numeric" required />
                </div>
                <div style={{ flex: 1 }}>
                  <label style={labelStyle}>CVC *</label>
                  <input style={inputStyle} value={cardCvc} onChange={(e) => setCardCvc(e.target.value)} inputMode="numeric" required />
                </div>
              </div>

              <label style={labelStyle}>Billing Zip Code *</label>
              <input style={inputStyle} value={cardPostalCode} onChange={(e) => setCardPostalCode(e.target.value)} inputMode="numeric" required />
            </>
          ) : (
            <>
              <label style={labelStyle}>Name on Account *</label>
              <input style={inputStyle} value={bankAccountName} onChange={(e) => setBankAccountName(e.target.value)} required />

              <label style={labelStyle}>Routing Number *</label>
              <input style={inputStyle} value={bankRoutingNumber} onChange={(e) => setBankRoutingNumber(e.target.value)} inputMode="numeric" required />

              <label style={labelStyle}>Account Number *</label>
              <input style={inputStyle} value={bankAccountNumber} onChange={(e) => setBankAccountNumber(e.target.value)} inputMode="numeric" required />

              <label style={labelStyle}>Account Type</label>
              <select style={inputStyle} value={bankAccountType} onChange={(e) => setBankAccountType(e.target.value)}>
                <option value="checking">Checking</option>
                <option value="savings">Savings</option>
              </select>
            </>
          )}
        </div>

        <div style={cardStyle}>
          <button type="submit" disabled={submitting} style={primaryButtonStyle(submitting)}>
            {submitting ? 'Saving…' : 'Save Payment Method'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default AddPaymentMethod;
