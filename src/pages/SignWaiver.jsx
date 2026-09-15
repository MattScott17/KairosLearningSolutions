import { useState, useEffect } from 'react';
import { getWaiverSigningContext, signWaiverByToken } from '../services/waiverService';
import KairosLogo from '../components/KairosLogo';
import { inputStyle as sharedInputStyle, labelStyle } from '../styles/common';

// SignWaiver has its own cardStyle (wider padding + maxWidth to center the
// form) rather than the shared one used elsewhere.
const cardStyle = {
  backgroundColor: 'white',
  borderRadius: '12px',
  padding: '24px',
  boxShadow: '0 1px 3px rgba(0,0,0,0.1)',
  maxWidth: '680px',
  margin: '0 auto'
};

// This form stacks label/input pairs directly inside a card with no `gap`
// on the surrounding container, so marginBottom here still does real
// vertical-rhythm work between fields — kept as a local override rather
// than baked into the shared constant.
const inputStyle = {
  ...sharedInputStyle,
  marginBottom: '14px'
};

const paragraphStyle = { fontSize: '14px', color: '#374151', lineHeight: 1.6, marginBottom: '12px' };

const signatureInputStyle = {
  ...inputStyle,
  fontFamily: 'cursive',
  fontSize: '22px'
};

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
  not_found: 'This signing link isn\'t valid. Please double-check the link, or contact the office for a new one.',
  expired: 'This signing link has expired. Please contact the office and ask them to send a new one.',
  already_signed: 'These forms have already been signed — thank you! If you believe this is a mistake, please contact the office.'
};

const SignWaiver = () => {
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(null);
  const [context, setContext] = useState(null);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const [healthInsuranceCompany, setHealthInsuranceCompany] = useState('');
  const [healthInsurancePolicyNumber, setHealthInsurancePolicyNumber] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');
  const [liabilitySignedName, setLiabilitySignedName] = useState('');
  const [photoVideoConsent, setPhotoVideoConsent] = useState(null);
  const [photoConsentSignedName, setPhotoConsentSignedName] = useState('');

  useEffect(() => {
    const token = getTokenFromUrl();
    if (!token) {
      setStatus('not_found');
      setLoading(false);
      return;
    }
    getWaiverSigningContext(token)
      .then((result) => {
        setStatus(result.status);
        if (result.status === 'ok') {
          setContext(result);
          setEmergencyPhone(result.contactPhone || '');
        }
      })
      .catch((err) => {
        console.error('Failed to load signing context:', err);
        setStatus('not_found');
      })
      .finally(() => setLoading(false));
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!healthInsuranceCompany.trim() || !healthInsurancePolicyNumber.trim() || !emergencyPhone.trim() || !liabilitySignedName.trim()) {
      setError('Please complete the Liability Release Waiver fields and signature.');
      return;
    }
    // This is the emergency contact number staff would use if something
    // happened to the student — neither this form's `tel` input nor the
    // signWaiverByToken callable check its format (only that it's
    // non-empty), so a garbage value ("n/a", a stray letter) would
    // otherwise be silently accepted as a real, dialable number.
    if (emergencyPhone.trim().replace(/\D/g, '').length < 7) {
      setError('Please enter a valid emergency phone number.');
      return;
    }
    if (photoVideoConsent === null || !photoConsentSignedName.trim()) {
      setError('Please choose a photo/video consent option and sign the consent form.');
      return;
    }
    setSubmitting(true);
    setError('');
    try {
      await signWaiverByToken({
        token: getTokenFromUrl(),
        healthInsuranceCompany: healthInsuranceCompany.trim(),
        healthInsurancePolicyNumber: healthInsurancePolicyNumber.trim(),
        emergencyPhone: emergencyPhone.trim(),
        photoVideoConsent,
        liabilitySignedName: liabilitySignedName.trim(),
        photoConsentSignedName: photoConsentSignedName.trim()
      });
      setSubmitted(true);
    } catch (err) {
      console.error('Failed to submit signature:', err);
      setError(err.message || 'Something went wrong recording your signature — please try again.');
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
          <p style={paragraphStyle}>Your signed forms have been recorded, and copies have been emailed to you and to our office.</p>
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

        {/* Liability Release Waiver */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '12px' }}>
            <KairosLogo size="sm" />
          </div>
          <h2 style={{ fontSize: '18px', fontWeight: 700, textAlign: 'center', margin: '0 0 2px' }}>Kairos Learning Solutions, LLC</h2>
          <h3 style={{ fontSize: '15px', fontWeight: 700, textAlign: 'center', margin: '0 0 18px' }}>Liability Release Waiver</h3>

          <p style={paragraphStyle}><strong>Student Name:</strong> {context.studentName}</p>

          <label style={labelStyle} htmlFor="waiver-insurance-company">Health Insurance Company *</label>
          <input id="waiver-insurance-company" style={inputStyle} value={healthInsuranceCompany} onChange={(e) => setHealthInsuranceCompany(e.target.value)} required />

          <label style={labelStyle} htmlFor="waiver-policy-number">Policy Number *</label>
          <input id="waiver-policy-number" style={inputStyle} value={healthInsurancePolicyNumber} onChange={(e) => setHealthInsurancePolicyNumber(e.target.value)} required />

          <label style={labelStyle} htmlFor="waiver-emergency-phone">Best Phone Number (in case of emergency) *</label>
          <input
            id="waiver-emergency-phone"
            style={inputStyle}
            type="tel"
            value={emergencyPhone}
            onChange={(e) => setEmergencyPhone(e.target.value)}
            required
          />

          <p style={paragraphStyle}>
            Thank you for being a part of the Kairos community! We are thrilled to offer your family many
            learning opportunities they would not get in other educational settings. Through curiosity, inquiry,
            conversation, and movement we allow your child to safely stretch their comfort zone and grow in a
            safe and loving environment. However, as with everything in life, there are risks involved, and
            Kairos Learning Solutions, LLC cannot be held liable for any accidents or injury.
          </p>
          <p style={paragraphStyle}><strong>Please read and sign below.</strong> By Signing Below I/We:</p>
          <p style={paragraphStyle}>
            - I/We the parent(s) hereby give my/our approval for my/our child to participate in any/all
            activities at Kairos Learning Solutions. I/We will notify the teacher/staff of Kairos Learning
            Solutions, LLC should I/We choose for my/our child to avoid specific activities for any reason.
          </p>
          <p style={paragraphStyle}>
            - I/We assume all risks and hazards incidental to such participation with Kairos Learning
            Solutions, LLC, including, but not limited to, transportation to and from school, field trips and
            activities, accidents, injury or death while at Kairos or while my/our child is in the care of
            teachers/staff of Kairos Learning Solutions, LLC. I/We do hereby waive, absolve, indemnify and
            agree to hold harmless Kairos Learning Solutions, LLC and their staff and guest participants and
            persons transporting/teaching my/our child.
          </p>
          <p style={paragraphStyle}>
            - I/We understand medical insurance will NOT be provided by Kairos Learning Solutions, LLC. and
            all medical costs incurred while in the care of Kairos Learning Solutions, LLC is my/our
            responsibility.
          </p>
          <p style={paragraphStyle}>
            - I/We agree in the event of an emergency that requires immediate action before I/We can be
            reached by a staff member of Kairos Learning Solutions, LLC to use their best judgment in the
            treatment/care of my/our child, including but not limited to, CPR, bandaging, transportation to
            the emergency room, and administering medication to treat severe acute conditions such as
            allergic reaction, snake bite etc.
          </p>

          <label style={labelStyle} htmlFor="waiver-liability-signature">Type your full name to sign *</label>
          <input id="waiver-liability-signature" style={signatureInputStyle} value={liabilitySignedName} onChange={(e) => setLiabilitySignedName(e.target.value)} placeholder="Your full name" required />
        </div>

        {/* Photo and Video Consent Form */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '12px' }}>
            <KairosLogo size="sm" />
          </div>
          <h3 style={{ fontSize: '15px', fontWeight: 700, textAlign: 'center', margin: '0 0 18px' }}>Kairos Learning Solutions - Photo and Video Consent Form</h3>

          <p style={paragraphStyle}><strong>Full Name:</strong> {context.studentName} &nbsp;&nbsp; <strong>Date of Birth:</strong> {context.studentDob}</p>
          <p style={paragraphStyle}><strong>Parent/Guardian Name:</strong> {context.contactName}</p>
          <p style={paragraphStyle}><strong>Contact Email:</strong> {context.contactEmail}</p>
          <p style={paragraphStyle}><strong>Contact Phone:</strong> {emergencyPhone}</p>

          <p style={paragraphStyle}>
            I, the undersigned, hereby grant Kairos Learning Solutions permission to use photographs and/or
            videos of my child, {context.studentName}, for the purposes described below. I understand and
            agree to the terms outlined in this consent form.
          </p>
          <p style={paragraphStyle}>
            <strong>Usage Purposes:</strong> The photographs and/or videos of my child may be used for
            displaying student pictures on the Kairos Learning Solutions website, official social media
            profiles, or marketing materials.
          </p>

          <label style={labelStyle}>Consent *</label>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '14px' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '14px', color: '#374151' }}>
              <input type="radio" name="photoConsent" checked={photoVideoConsent === true} onChange={() => setPhotoVideoConsent(true)} />
              Yes, I grant permission to use photographs and/or videos of my child for the purposes listed above.
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '14px', color: '#374151' }}>
              <input type="radio" name="photoConsent" checked={photoVideoConsent === false} onChange={() => setPhotoVideoConsent(false)} />
              No, I do not grant permission to use photographs and/or videos of my child.
            </label>
          </div>

          <p style={paragraphStyle}>
            <strong>Duration of Consent:</strong> This consent will remain valid until further notice from me.
            I understand that I may revoke this consent at any time by providing written notice to Kairos
            Learning Solutions.
          </p>
          <p style={paragraphStyle}>
            I affirm that I am the legal parent/guardian of the child named above and have the authority to
            grant this consent. By signing below, I acknowledge that I have read and understood this consent
            form and agree to its terms.
          </p>

          <label style={labelStyle} htmlFor="waiver-photo-consent-signature">Type your full name to sign *</label>
          <input id="waiver-photo-consent-signature" style={signatureInputStyle} value={photoConsentSignedName} onChange={(e) => setPhotoConsentSignedName(e.target.value)} placeholder="Your full name" required />
        </div>

        <div style={cardStyle}>
          <button type="submit" disabled={submitting} style={primaryButtonStyle(submitting)}>
            {submitting ? 'Submitting…' : 'Sign & Submit Both Forms'}
          </button>
        </div>
      </form>
    </div>
  );
};

export default SignWaiver;
