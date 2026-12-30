import { useState, useEffect, useRef } from 'react';
import { getWaiverSigningContext, signWaiverByToken } from '../services/waiverService';
import PublicShell, { PublicCard } from '../components/PublicShell';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import useBreakpoint from '../hooks/useBreakpoint';
import { inputStyle as sharedInputStyle, labelStyle } from '../styles/common';
import useBusinessZone from '../hooks/useBusinessZone';
import { formatInZone } from '@shared/format.mjs';
import { colors } from '@shared/colors.mjs';

const BRAND = colors.brand;
const ERROR_COLOR = colors.danger;

const inputStyle = { ...sharedInputStyle };

const signatureInputStyle = {
  ...inputStyle,
  fontFamily: '"Snell Roundhand", "Segoe Script", "Brush Script MT", "Apple Chancery", cursive',
  fontSize: '22px'
};

const stepLabelStyle = { fontSize: '12px', fontWeight: 700, color: BRAND, textTransform: 'uppercase', letterSpacing: '0.05em', margin: '0 0 4px' };

const listStyle = { margin: '0 0 12px', paddingLeft: '22px', color: colors.textBody, lineHeight: 1.6 };

const getTokenFromUrl = () => {
  const params = new URLSearchParams(window.location.search);
  return params.get('token') || '';
};

// Label + input + inline error, wired with aria-invalid / aria-describedby.
const Field = ({ id, label, error, hint, inputProps, style }) => {
  const describedBy = [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(' ') || undefined;
  return (
    <div style={{ marginBottom: '14px' }}>
      <label style={labelStyle} htmlFor={id}>{label}</label>
      <input
        id={id}
        style={{ ...style, ...(error ? { borderColor: colors.danger } : null) }}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        {...inputProps}
      />
      {hint && <p id={`${id}-hint`} style={{ fontSize: '13px', color: colors.textMuted, margin: '6px 0 0' }}>{hint}</p>}
      {error && <p id={`${id}-error`} style={{ fontSize: '13px', color: ERROR_COLOR, fontWeight: 600, margin: '6px 0 0' }}>{error}</p>}
    </div>
  );
};

const radioRowStyle = (selected) => ({
  display: 'flex',
  alignItems: 'center',
  gap: '12px',
  minHeight: '44px',
  padding: '10px 14px',
  border: selected ? `2px solid ${BRAND}` : `1px solid ${colors.border}`,
  backgroundColor: selected ? colors.brandTint : 'white',
  borderRadius: '8px',
  fontSize: '15px',
  color: colors.textBody,
  cursor: 'pointer'
});

const STATUS_MESSAGES = {
  not_found: 'This signing link isn\'t valid. Please double-check the link, or contact the office for a new one.',
  expired: 'This signing link has expired. Please contact the office and ask them to send a new one.',
  already_signed: 'These forms have already been signed — thank you! If you believe this is a mistake, please contact the office.',
  rate_limited: 'Too many attempts from this connection. Please wait a few minutes, then reload this page.',
  load_failed: 'We couldn\'t load your forms. Please check your internet connection and try again.'
};

// Firebase callable errors carry the server's HttpsError code as
// "functions/<code>".
const errorCode = (err) => String(err?.code || '').replace(/^functions\//, '');

const SignWaiver = () => {
  const zone = useBusinessZone();
  const { isMobile } = useBreakpoint();
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(null);
  const [context, setContext] = useState(null);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const errorRef = useRef(null);

  const [healthInsuranceCompany, setHealthInsuranceCompany] = useState('');
  const [healthInsurancePolicyNumber, setHealthInsurancePolicyNumber] = useState('');
  const [emergencyPhone, setEmergencyPhone] = useState('');
  const [liabilitySignedName, setLiabilitySignedName] = useState('');
  const [photoVideoConsent, setPhotoVideoConsent] = useState(null);
  const [photoConsentSignedName, setPhotoConsentSignedName] = useState('');

  const paragraphStyle = { fontSize: isMobile ? '15px' : '14px', color: colors.textBody, lineHeight: 1.6, marginBottom: '12px' };
  const legalListStyle = { ...listStyle, fontSize: paragraphStyle.fontSize };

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
        // A network blip or lockout isn't a bad link — say so, so the
        // parent retries instead of chasing the office for a new link.
        setStatus(errorCode(err) === 'resource-exhausted' ? 'rate_limited' : 'load_failed');
      })
      .finally(() => setLoading(false));
  }, []);

  // Bring the top banner into view whenever a new message appears.
  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [error]);

  // Focus + scroll the first invalid field (DOM order).
  const focusFirstInvalid = (ids) => {
    const el = ids.map((id) => document.getElementById(id)).find(Boolean);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el.focus({ preventScroll: true });
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const errs = {};
    let banner = '';
    if (!healthInsuranceCompany.trim()) errs['waiver-insurance-company'] = 'Please enter your health insurance company.';
    if (!healthInsurancePolicyNumber.trim()) errs['waiver-policy-number'] = 'Please enter your policy number.';
    if (!emergencyPhone.trim()) errs['waiver-emergency-phone'] = 'Please enter a phone number for emergencies.';
    if (!liabilitySignedName.trim()) errs['waiver-liability-signature'] = 'Please type your full name to sign.';
    if (Object.keys(errs).length) {
      banner = 'Please complete the Liability Release Waiver fields and signature.';
    }
    // This is the emergency contact number staff would use if something
    // happened to the student — neither this form's `tel` input nor the
    // signWaiverByToken callable check its format (only that it's
    // non-empty), so a garbage value ("n/a", a stray letter) would
    // otherwise be silently accepted as a real, dialable number.
    if (!errs['waiver-emergency-phone'] && emergencyPhone.trim().replace(/\D/g, '').length < 7) {
      errs['waiver-emergency-phone'] = 'Please enter a valid emergency phone number.';
      if (!banner) banner = 'Please enter a valid emergency phone number.';
    }
    if (photoVideoConsent === null) errs['waiver-photo-consent-yes'] = 'Please choose a photo/video consent option.';
    if (!photoConsentSignedName.trim()) errs['waiver-photo-consent-signature'] = 'Please type your full name to sign.';
    if (!banner && (errs['waiver-photo-consent-yes'] || errs['waiver-photo-consent-signature'])) {
      banner = 'Please choose a photo/video consent option and sign the consent form.';
    }
    if (banner) {
      setFieldErrors(errs);
      setError(banner);
      // Re-trigger the banner scroll even if the message text is unchanged.
      if (errorRef.current) errorRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
      focusFirstInvalid([
        'waiver-insurance-company', 'waiver-policy-number', 'waiver-emergency-phone', 'waiver-liability-signature',
        'waiver-photo-consent-yes', 'waiver-photo-consent-signature'
      ].filter((id) => errs[id]));
      return;
    }
    setFieldErrors({});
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
      // Some rejections can never succeed on retry (link expired while the
      // form was open, already signed from another tab) — show the matching
      // final state instead of an endless "please try again".
      const code = errorCode(err);
      const message = String(err?.message || '');
      if (code === 'failed-precondition' && /already been signed/i.test(message)) {
        setStatus('already_signed');
      } else if (code === 'failed-precondition' && /expired/i.test(message)) {
        setStatus('expired');
      } else if (code === 'not-found') {
        setStatus('not_found');
      } else if (code === 'resource-exhausted') {
        setError(`Your form was not submitted. ${message || 'Too many attempts — please wait a few minutes and try again.'}`);
      } else if (code === 'failed-precondition' || code === 'invalid-argument') {
        setError(`Your form was not submitted. ${message} If this keeps happening, please contact the office.`);
      } else {
        setError('Your form was not submitted. Please check your connection and try again.');
      }
    } finally {
      setSubmitting(false);
    }
  };

  const clearFieldError = (id) => setFieldErrors((prev) => (prev[id] ? { ...prev, [id]: undefined } : prev));

  if (loading) {
    return (
      <PublicShell>
        <p role="status" style={{ ...paragraphStyle, margin: 0, textAlign: 'center' }}>Loading…</p>
      </PublicShell>
    );
  }

  if (submitted) {
    return (
      <PublicShell>
        <div role="status" style={{ textAlign: 'center' }}>
          <div aria-hidden="true" style={{ width: '48px', height: '48px', borderRadius: '50%', backgroundColor: colors.brandTint, color: BRAND, fontSize: '28px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>✓</div>
          <h1 style={{ fontSize: '22px', fontWeight: 700, margin: '0 0 12px', color: BRAND }}>Thank you!</h1>
          <p style={paragraphStyle}>Your signed forms have been recorded, and copies have been emailed to you and to our office.</p>
          <p style={{ ...paragraphStyle, margin: 0 }}>You can close this page.</p>
        </div>
      </PublicShell>
    );
  }

  if (status !== 'ok') {
    const alreadySigned = status === 'already_signed';
    return (
      <PublicShell tone={alreadySigned ? 'default' : 'amber'}>
        <h1 style={{ fontSize: '20px', fontWeight: 700, margin: '0 0 12px', color: alreadySigned ? BRAND : colors.warning }}>
          {alreadySigned
            ? 'Already signed'
            : (status === 'load_failed' || status === 'rate_limited') ? 'Something went wrong' : 'This link can\'t be used'}
        </h1>
        <p style={paragraphStyle}>{STATUS_MESSAGES[status] || STATUS_MESSAGES.not_found}</p>
        {(status === 'load_failed' || status === 'rate_limited') && (
          <Button onClick={() => window.location.reload()}>Try again</Button>
        )}
      </PublicShell>
    );
  }

  const signedOn = formatInZone(new Date(), zone, 'MMMM d, yyyy');
  const esignNotice = (
    <p style={{ ...paragraphStyle, fontSize: '13px', color: colors.textMuted, marginBottom: '6px' }}>
      Typing your name below is my electronic signature and has the same effect as signing on paper.
    </p>
  );
  const signedOnLine = (
    <p style={{ fontSize: '13px', color: colors.textMuted, margin: '-6px 0 14px' }}>Signed on {signedOn}</p>
  );

  return (
    <PublicShell card={false}>
      <form onSubmit={handleSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>

        <PublicCard>
          <h1 style={{ fontSize: '22px', fontWeight: 700, margin: '0 0 6px', textAlign: 'center' }}>Sign your Kairos forms</h1>
          <p style={{ ...paragraphStyle, textAlign: 'center', margin: 0 }}>2 short forms, about 3 minutes.</p>
        </PublicCard>

        <div ref={errorRef} tabIndex={-1} style={{ outline: 'none', scrollMarginTop: '16px' }}>
          {error && <Notice tone="error">{error}</Notice>}
        </div>

        {/* Liability Release Waiver */}
        <PublicCard>
          <p style={{ ...stepLabelStyle, textAlign: 'center' }}>Form 1 of 2</p>
          <h2 style={{ fontSize: '18px', fontWeight: 700, textAlign: 'center', margin: '0 0 2px' }}>Kairos Learning Solutions, LLC</h2>
          <h3 style={{ fontSize: '15px', fontWeight: 700, textAlign: 'center', margin: '0 0 18px' }}>Liability Release Waiver</h3>

          <p style={paragraphStyle}><strong>Student Name:</strong> {context.studentName}</p>

          <Field
            id="waiver-insurance-company"
            label="Health Insurance Company *"
            style={inputStyle}
            error={fieldErrors['waiver-insurance-company']}
            inputProps={{ value: healthInsuranceCompany, onChange: (e) => { setHealthInsuranceCompany(e.target.value); clearFieldError('waiver-insurance-company'); }, required: true }}
          />

          <Field
            id="waiver-policy-number"
            label="Policy Number *"
            style={inputStyle}
            error={fieldErrors['waiver-policy-number']}
            inputProps={{ value: healthInsurancePolicyNumber, onChange: (e) => { setHealthInsurancePolicyNumber(e.target.value); clearFieldError('waiver-policy-number'); }, required: true }}
          />

          <Field
            id="waiver-emergency-phone"
            label="Best Phone Number (in case of emergency) *"
            style={inputStyle}
            error={fieldErrors['waiver-emergency-phone']}
            inputProps={{ type: 'tel', autoComplete: 'tel', value: emergencyPhone, onChange: (e) => { setEmergencyPhone(e.target.value); clearFieldError('waiver-emergency-phone'); }, required: true }}
          />

          <p style={paragraphStyle}>
            Thank you for being a part of the Kairos community! We are thrilled to offer your family many
            learning opportunities they would not get in other educational settings. Through curiosity, inquiry,
            conversation, and movement we allow your child to safely stretch their comfort zone and grow in a
            safe and loving environment. However, as with everything in life, there are risks involved, and
            Kairos Learning Solutions, LLC cannot be held liable for any accidents or injury.
          </p>
          <p style={paragraphStyle}><strong>Please read and sign below.</strong> By Signing Below I/We:</p>
          <ul style={legalListStyle}>
            <li style={{ marginBottom: '12px' }}>
              I/We the parent(s) hereby give my/our approval for my/our child to participate in any/all
              activities at Kairos Learning Solutions. I/We will notify the teacher/staff of Kairos Learning
              Solutions, LLC should I/We choose for my/our child to avoid specific activities for any reason.
            </li>
            <li style={{ marginBottom: '12px' }}>
              I/We assume all risks and hazards incidental to such participation with Kairos Learning
              Solutions, LLC, including, but not limited to, transportation to and from school, field trips and
              activities, accidents, injury or death while at Kairos or while my/our child is in the care of
              teachers/staff of Kairos Learning Solutions, LLC. I/We do hereby waive, absolve, indemnify and
              agree to hold harmless Kairos Learning Solutions, LLC and their staff and guest participants and
              persons transporting/teaching my/our child.
            </li>
            <li style={{ marginBottom: '12px' }}>
              I/We understand medical insurance will NOT be provided by Kairos Learning Solutions, LLC. and
              all medical costs incurred while in the care of Kairos Learning Solutions, LLC is my/our
              responsibility.
            </li>
            <li style={{ marginBottom: '12px' }}>
              I/We agree in the event of an emergency that requires immediate action before I/We can be
              reached by a staff member of Kairos Learning Solutions, LLC to use their best judgment in the
              treatment/care of my/our child, including but not limited to, CPR, bandaging, transportation to
              the emergency room, and administering medication to treat severe acute conditions such as
              allergic reaction, snake bite etc.
            </li>
          </ul>

          {esignNotice}
          <Field
            id="waiver-liability-signature"
            label="Type your full name to sign *"
            style={signatureInputStyle}
            error={fieldErrors['waiver-liability-signature']}
            inputProps={{ autoComplete: 'name', value: liabilitySignedName, onChange: (e) => { setLiabilitySignedName(e.target.value); clearFieldError('waiver-liability-signature'); }, placeholder: 'Your full name', required: true }}
          />
          {signedOnLine}
        </PublicCard>

        {/* Photo and Video Consent Form */}
        <PublicCard>
          <p style={{ ...stepLabelStyle, textAlign: 'center' }}>Form 2 of 2</p>
          <h2 style={{ fontSize: '18px', fontWeight: 700, textAlign: 'center', margin: '0 0 18px' }}>Kairos Learning Solutions - Photo and Video Consent Form</h2>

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

          <fieldset
            style={{ border: 'none', padding: 0, margin: '0 0 14px', minWidth: 0 }}
            aria-describedby={fieldErrors['waiver-photo-consent-yes'] ? 'waiver-photo-consent-error' : undefined}
          >
            <legend style={{ ...labelStyle, padding: 0, marginBottom: '8px' }}>Photo/video consent (required) *</legend>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <label style={radioRowStyle(photoVideoConsent === true)}>
                <input
                  id="waiver-photo-consent-yes"
                  type="radio"
                  name="photoConsent"
                  required
                  aria-invalid={fieldErrors['waiver-photo-consent-yes'] ? 'true' : undefined}
                  style={{ accentColor: BRAND, width: '20px', height: '20px', flexShrink: 0 }}
                  checked={photoVideoConsent === true}
                  onChange={() => { setPhotoVideoConsent(true); clearFieldError('waiver-photo-consent-yes'); }}
                />
                Yes, I grant permission to use photographs and/or videos of my child for the purposes listed above.
              </label>
              <label style={radioRowStyle(photoVideoConsent === false)}>
                <input
                  type="radio"
                  name="photoConsent"
                  required
                  style={{ accentColor: BRAND, width: '20px', height: '20px', flexShrink: 0 }}
                  checked={photoVideoConsent === false}
                  onChange={() => { setPhotoVideoConsent(false); clearFieldError('waiver-photo-consent-yes'); }}
                />
                No, I do not grant permission to use photographs and/or videos of my child.
              </label>
            </div>
            {fieldErrors['waiver-photo-consent-yes'] && (
              <p id="waiver-photo-consent-error" style={{ fontSize: '13px', color: ERROR_COLOR, fontWeight: 600, margin: '6px 0 0' }}>
                {fieldErrors['waiver-photo-consent-yes']}
              </p>
            )}
          </fieldset>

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

          {esignNotice}
          <Field
            id="waiver-photo-consent-signature"
            label="Type your full name to sign *"
            style={signatureInputStyle}
            error={fieldErrors['waiver-photo-consent-signature']}
            inputProps={{ autoComplete: 'name', value: photoConsentSignedName, onChange: (e) => { setPhotoConsentSignedName(e.target.value); clearFieldError('waiver-photo-consent-signature'); }, placeholder: 'Your full name', required: true }}
          />
          {signedOnLine}
        </PublicCard>

        <PublicCard>
          <Button type="submit" size="lg" fullWidth disabled={submitting} style={{ fontSize: '16px', fontWeight: 700 }}>
            {submitting ? 'Submitting…' : 'Sign & Submit Both Forms'}
          </Button>
        </PublicCard>
      </form>
    </PublicShell>
  );
};

export default SignWaiver;
