import { useState, useEffect, useRef, useCallback } from 'react';
import { listOpenClasses, submitRegistration } from '../services/registrationService';
import { getCallableErrorInfo } from '../services/callableErrors';
import PublicShell, { PublicCard, OfficeContact } from '../components/PublicShell';
import Button from '../components/ui/Button';
import Notice from '../components/ui/Notice';
import EmptyState from '../components/ui/EmptyState';
import useBreakpoint from '../hooks/useBreakpoint';
import { inputStyle, labelStyle } from '../styles/common';

const BRAND = '#4e6b35';
const ERROR_COLOR = '#991b1b';
const MAX_CLASSES = 5;
const SMALL_SCREEN = 480;

const visuallyHidden = {
  position: 'absolute',
  width: '1px',
  height: '1px',
  overflow: 'hidden',
  clip: 'rect(0 0 0 0)',
  whiteSpace: 'nowrap'
};

const stepLabelStyle = { fontSize: '12px', fontWeight: 700, color: BRAND, textTransform: 'uppercase', letterSpacing: '0.05em', margin: '0 0 4px' };
const sectionTitleStyle = { fontSize: '18px', fontWeight: 700, margin: '0 0 12px' };
const mutedStyle = { fontSize: '14px', color: '#4b5563', lineHeight: 1.5, margin: 0 };

// Label + input + inline error, wired with aria-invalid / aria-describedby.
const Field = ({ id, label, error, hint, inputProps }) => {
  const describedBy = [error ? `${id}-error` : null, hint ? `${id}-hint` : null].filter(Boolean).join(' ') || undefined;
  return (
    <div style={{ marginBottom: '14px' }}>
      <label style={labelStyle} htmlFor={id}>{label}</label>
      <input
        id={id}
        style={{ ...inputStyle, ...(error ? { borderColor: '#b91c1c' } : null) }}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={describedBy}
        {...inputProps}
      />
      {hint && <p id={`${id}-hint`} style={{ fontSize: '13px', color: '#4b5563', margin: '6px 0 0' }}>{hint}</p>}
      {error && <p id={`${id}-error`} style={{ fontSize: '13px', color: ERROR_COLOR, fontWeight: 600, margin: '6px 0 0' }}>{error}</p>}
    </div>
  );
};

const classCardStyle = (selected, disabled) => ({
  display: 'flex',
  alignItems: 'flex-start',
  gap: '12px',
  minHeight: '44px',
  padding: '12px 14px',
  border: selected ? `2px solid ${BRAND}` : '1px solid #d1d5db',
  backgroundColor: selected ? '#f0f5ec' : 'white',
  borderRadius: '8px',
  fontSize: '15px',
  color: '#374151',
  cursor: disabled ? 'not-allowed' : 'pointer',
  opacity: disabled ? 0.6 : 1
});

// Honor the visitor's reduced-motion preference for programmatic scrolling.
const scrollBehavior = () => (
  typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ? 'auto'
    : 'smooth'
);

// The only server messages that are written for the visitor.
const VISITOR_SAFE_CODES = ['invalid-argument', 'resource-exhausted'];
const GENERIC_SUBMIT_ERROR = 'We couldn’t submit your registration. Please check your connection and try again, or call the office.';

const firstWord = (name) => String(name || '').trim().split(/\s+/)[0] || '';

const emptyFieldErrors = {};

const RegisterForClass = () => {
  const { width } = useBreakpoint();
  const small = width < SMALL_SCREEN;

  const [classes, setClasses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadStatus, setLoadStatus] = useState(null); // null | 'load_failed' | 'rate_limited'

  const [contactName, setContactName] = useState('');
  const [email, setEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [studentName, setStudentName] = useState('');
  const [classIds, setClassIds] = useState([]);
  const [website, setWebsite] = useState('');

  const [fieldErrors, setFieldErrors] = useState(emptyFieldErrors);
  const [error, setError] = useState('');
  const [errorShowsContact, setErrorShowsContact] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(null); // { parentFirst, student }
  const errorRef = useRef(null);
  const successHeadingRef = useRef(null);
  const barRef = useRef(null);
  const focusFirstClassRef = useRef(false);

  const loadClasses = useCallback(async () => {
    setLoading(true);
    setLoadStatus(null);
    try {
      const list = await listOpenClasses();
      setClasses(Array.isArray(list) ? list : []);
    } catch (err) {
      console.error('Failed to load open classes:', err);
      setLoadStatus(getCallableErrorInfo(err).code === 'resource-exhausted' ? 'rate_limited' : 'load_failed');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadClasses();
  }, [loadClasses]);

  const dirty = !submitted && (
    contactName.trim() !== '' || email.trim() !== '' || contactPhone.trim() !== '' ||
    studentName.trim() !== '' || classIds.length > 0
  );

  useEffect(() => {
    if (!dirty) return undefined;
    const onBeforeUnload = (e) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  useEffect(() => {
    if (error && errorRef.current) {
      errorRef.current.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
    }
  }, [error]);

  // After the success card appears focus its heading; after "Register another
  // student" return focus to the first class.
  useEffect(() => {
    if (submitted) {
      if (successHeadingRef.current) successHeadingRef.current.focus({ preventScroll: true });
    } else if (focusFirstClassRef.current) {
      focusFirstClassRef.current = false;
      const first = document.getElementById('reg-class-0');
      if (first) first.focus({ preventScroll: true });
    }
  }, [submitted]);

  // Keep focused fields from hiding under the sticky submit bar.
  const barShown = small && !loading && !submitted && !loadStatus && classes.length > 0;
  useEffect(() => {
    if (!barShown) return undefined;
    const root = document.documentElement;
    const apply = () => {
      if (barRef.current) root.style.scrollPaddingBottom = `${barRef.current.offsetHeight}px`;
    };
    apply();
    let observer = null;
    if (typeof ResizeObserver !== 'undefined' && barRef.current) {
      observer = new ResizeObserver(apply);
      observer.observe(barRef.current);
    }
    return () => {
      if (observer) observer.disconnect();
      root.style.scrollPaddingBottom = '';
    };
  }, [barShown]);

  const clearFieldError = (key) => setFieldErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));

  const focusFirstInvalid = (errs) => {
    const order = [
      ['classIds', 'reg-class-0'],
      ['contactName', 'reg-contact-name'],
      ['email', 'reg-email'],
      ['contactPhone', 'reg-phone'],
      ['studentName', 'reg-student-name']
    ];
    const hit = order.find(([key]) => errs[key]);
    const el = hit ? document.getElementById(hit[1]) : null;
    if (el) {
      el.scrollIntoView({ behavior: scrollBehavior(), block: 'center' });
      el.focus({ preventScroll: true });
    }
  };

  const toggleClass = (id) => {
    clearFieldError('classIds');
    setClassIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= MAX_CLASSES) return prev;
      return [...prev, id];
    });
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;

    const errs = {};
    if (classIds.length < 1) errs.classIds = 'Choose at least one class.';
    if (!contactName.trim()) errs.contactName = 'Enter your name.';
    if (!email.trim() || !/^\S+@\S+\.\S+$/.test(email.trim())) errs.email = 'Enter a valid email address.';
    if (!studentName.trim()) errs.studentName = 'Enter the student’s name.';
    if (Object.keys(errs).length) {
      setFieldErrors(errs);
      setErrorShowsContact(false);
      setError('Please check the highlighted fields and try again.');
      focusFirstInvalid(errs);
      return;
    }

    setFieldErrors(emptyFieldErrors);
    setError('');
    setErrorShowsContact(false);
    setSubmitting(true);
    try {
      await submitRegistration({
        email: email.trim(),
        contactName: contactName.trim(),
        contactPhone: contactPhone.trim(),
        studentName: studentName.trim(),
        classIds,
        website
      });
      setSubmitted({ parentFirst: firstWord(contactName), student: studentName.trim() });
      window.scrollTo({ top: 0 });
    } catch (err) {
      console.error('Failed to submit registration:', err);
      const info = getCallableErrorInfo(err);
      const serverFields = {};
      ['email', 'contactName', 'contactPhone', 'studentName', 'classIds'].forEach((key) => {
        if (typeof info.fields[key] === 'string') serverFields[key] = info.fields[key];
      });
      if (Object.keys(serverFields).length) {
        setFieldErrors(serverFields);
        setErrorShowsContact(false);
        setError(VISITOR_SAFE_CODES.includes(info.code) ? info.message : 'Please check the highlighted fields and try again.');
        focusFirstInvalid(serverFields);
      } else if (VISITOR_SAFE_CODES.includes(info.code)) {
        setErrorShowsContact(false);
        setError(info.message);
      } else {
        setErrorShowsContact(true);
        setError(GENERIC_SUBMIT_ERROR);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const registerAnother = () => {
    setStudentName('');
    setClassIds([]);
    setWebsite('');
    setFieldErrors(emptyFieldErrors);
    setError('');
    setErrorShowsContact(false);
    focusFirstClassRef.current = true;
    setSubmitted(null);
    window.scrollTo({ top: 0 });
  };

  if (loading) {
    return (
      <PublicShell>
        <div role="status" style={{ display: 'flex', justifyContent: 'center', padding: '24px 0' }}>
          <div
            aria-hidden="true"
            style={{
              width: '36px',
              height: '36px',
              borderRadius: '50%',
              border: '4px solid #d9e4cc',
              borderTopColor: BRAND,
              animation: 'kiosk-spin 0.8s linear infinite'
            }}
          />
          <span style={visuallyHidden}>Loading</span>
          <style>{'@keyframes kiosk-spin { to { transform: rotate(360deg); } }'}</style>
        </div>
      </PublicShell>
    );
  }

  if (submitted) {
    return (
      <PublicShell>
        <div role="status" style={{ textAlign: 'center' }}>
          <div aria-hidden="true" style={{ width: '48px', height: '48px', borderRadius: '50%', backgroundColor: '#f0f5ec', color: BRAND, fontSize: '28px', fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>✓</div>
          <h1 ref={successHeadingRef} tabIndex={-1} style={{ fontSize: '22px', fontWeight: 700, margin: '0 0 12px', color: BRAND, outline: 'none' }}>Registration received</h1>
          <p style={{ fontSize: '15px', color: '#374151', lineHeight: 1.6, margin: '0 0 20px' }}>
            Thanks, {submitted.parentFirst} — we&rsquo;ve received your registration for {submitted.student}. If everything
            matches our records you&rsquo;ll get an email from Kairos shortly with the registration-fee invoice; otherwise
            our office will follow up within 1–2 business days.
          </p>
          <Button variant="secondary" size="lg" onClick={registerAnother}>Register another student</Button>
        </div>
      </PublicShell>
    );
  }

  if (loadStatus) {
    const rateLimited = loadStatus === 'rate_limited';
    return (
      <PublicShell tone="amber">
        <h1 style={{ fontSize: '20px', fontWeight: 700, margin: '0 0 12px', color: '#92400e' }}>Something went wrong</h1>
        {rateLimited ? (
          <p style={{ ...mutedStyle, color: '#374151', fontSize: '15px' }}>
            Too many attempts from this connection. Please wait a few minutes, then reload this page.
          </p>
        ) : (
          <Notice tone="error" onRetry={loadClasses}>
            We couldn&rsquo;t load the class list. Please check your internet connection and try again.
          </Notice>
        )}
      </PublicShell>
    );
  }

  if (classes.length === 0) {
    return (
      <PublicShell>
        <EmptyState
          title="Registration is closed right now"
          description={<>Please call or email the office: <OfficeContact /></>}
        />
      </PublicShell>
    );
  }

  const atLimit = classIds.length >= MAX_CLASSES;
  const noClass = classIds.length === 0;
  const countLabel = `${classIds.length} ${classIds.length === 1 ? 'class' : 'classes'} selected`;
  const submitLabel = submitting ? 'Submitting…' : 'Submit registration';

  const submitBlock = (
    <>
      {noClass && (
        <p id="reg-submit-reason" style={{ ...mutedStyle, margin: '0 0 8px', textAlign: small ? 'left' : 'center' }}>
          Choose at least one class to continue.
        </p>
      )}
      <Button
        type="submit"
        size="lg"
        fullWidth
        disabled={submitting || noClass}
        aria-describedby={noClass ? 'reg-submit-reason' : undefined}
        style={{ fontSize: '16px', fontWeight: 700 }}
      >
        {submitLabel}
      </Button>
    </>
  );

  return (
    <PublicShell card={false}>
      <form onSubmit={handleSubmit} noValidate style={{ display: 'flex', flexDirection: 'column', gap: '20px', position: 'relative' }}>
        <PublicCard>
          <h1 style={{ fontSize: '22px', fontWeight: 700, margin: '0 0 6px', textAlign: 'center' }}>Register for a class</h1>
          <p style={{ ...mutedStyle, textAlign: 'center' }}>
            Takes about two minutes. We&rsquo;ll email an invoice for the registration fee — you don&rsquo;t pay on this page.
          </p>
        </PublicCard>

        <div ref={errorRef} tabIndex={-1} style={{ outline: 'none', scrollMarginTop: '16px' }}>
          {error && (
            <Notice tone="error">
              {error}
              {errorShowsContact && <>{' '}<OfficeContact /></>}
            </Notice>
          )}
        </div>

        <PublicCard>
          <p style={stepLabelStyle}>Step 1 of 3</p>
          <h2 style={sectionTitleStyle}>Choose classes</h2>
          <fieldset
            style={{ border: 'none', padding: 0, margin: 0, minWidth: 0 }}
            aria-describedby={['reg-classes-help', fieldErrors.classIds ? 'reg-classes-error' : null].filter(Boolean).join(' ')}
          >
            <legend style={visuallyHidden}>Choose classes</legend>
            <p id="reg-classes-help" style={{ ...mutedStyle, marginBottom: '12px' }}>
              Pick up to {MAX_CLASSES} classes. The cost of each is shown below.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {classes.map((cls, index) => {
                const selected = classIds.includes(cls.id);
                const disabled = !selected && atLimit;
                const detail = [cls.schedule, cls.dates].filter(Boolean).join(' · ');
                return (
                  <label key={cls.id} style={classCardStyle(selected, disabled)}>
                    <input
                      id={`reg-class-${index}`}
                      type="checkbox"
                      checked={selected}
                      disabled={disabled}
                      onChange={() => toggleClass(cls.id)}
                      aria-invalid={fieldErrors.classIds && index === 0 ? 'true' : undefined}
                      style={{ accentColor: BRAND, width: '20px', height: '20px', flexShrink: 0, marginTop: '2px' }}
                    />
                    <span style={{ display: 'flex', flexDirection: 'column', gap: '2px', minWidth: 0 }}>
                      <span style={{ fontWeight: 700, color: '#111827' }}>{cls.name}</span>
                      {cls.grades && <span style={{ fontSize: '14px' }}>{cls.grades}</span>}
                      {detail && <span style={{ fontSize: '14px' }}>{detail}</span>}
                      {cls.price && <span style={{ fontSize: '14px', fontWeight: 600 }}>{cls.price}</span>}
                      {cls.registrationFee && (
                        <span style={{ fontSize: '13px', color: '#4b5563' }}>
                          Registration fee: {cls.registrationFee} one-time per school year
                        </span>
                      )}
                      {cls.isFull && (
                        <span style={{ fontSize: '13px', fontWeight: 600, color: '#92400e' }}>Full — join the waitlist</span>
                      )}
                    </span>
                  </label>
                );
              })}
            </div>
            {atLimit && (
              <p style={{ ...mutedStyle, margin: '10px 0 0' }}>
                You&rsquo;ve chosen {MAX_CLASSES} classes, the most you can register for at once. Clear one to choose another.
              </p>
            )}
            {fieldErrors.classIds && (
              <p id="reg-classes-error" style={{ fontSize: '13px', color: ERROR_COLOR, fontWeight: 600, margin: '8px 0 0' }}>
                {fieldErrors.classIds}
              </p>
            )}
          </fieldset>
        </PublicCard>

        <PublicCard>
          <p style={stepLabelStyle}>Step 2 of 3</p>
          <h2 style={sectionTitleStyle}>About you</h2>
          <Field
            id="reg-contact-name"
            label="Your full name *"
            error={fieldErrors.contactName}
            inputProps={{
              type: 'text',
              autoComplete: 'name',
              required: true,
              value: contactName,
              onChange: (e) => { setContactName(e.target.value); clearFieldError('contactName'); }
            }}
          />
          <Field
            id="reg-email"
            label="Email *"
            hint="We'll send the registration-fee invoice here."
            error={fieldErrors.email}
            inputProps={{
              type: 'email',
              autoComplete: 'email',
              required: true,
              value: email,
              onChange: (e) => { setEmail(e.target.value); clearFieldError('email'); }
            }}
          />
          <Field
            id="reg-phone"
            label="Phone (optional)"
            error={fieldErrors.contactPhone}
            inputProps={{
              type: 'tel',
              inputMode: 'tel',
              autoComplete: 'tel',
              value: contactPhone,
              onChange: (e) => { setContactPhone(e.target.value); clearFieldError('contactPhone'); }
            }}
          />
        </PublicCard>

        <PublicCard>
          <p style={stepLabelStyle}>Step 3 of 3</p>
          <h2 style={sectionTitleStyle}>About your student</h2>
          <Field
            id="reg-student-name"
            label="Student's full name *"
            error={fieldErrors.studentName}
            inputProps={{
              type: 'text',
              autoComplete: 'off',
              required: true,
              value: studentName,
              onChange: (e) => { setStudentName(e.target.value); clearFieldError('studentName'); }
            }}
          />
        </PublicCard>

        {/* Honeypot: off-screen, hidden from assistive tech and the tab order. */}
        <div aria-hidden="true" style={{ position: 'absolute', left: '-9999px', top: 'auto', width: '1px', height: '1px', overflow: 'hidden' }}>
          <input
            type="text"
            name="x-fax-line"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </div>

        {small ? (
          <div
            ref={barRef}
            style={{
              position: 'sticky',
              bottom: 0,
              margin: '0 -16px -16px',
              padding: '12px 16px',
              backgroundColor: 'white',
              borderTop: '1px solid #e5e7eb',
              boxShadow: '0 -2px 6px rgba(0,0,0,0.06)',
              zIndex: 10
            }}
          >
            <p aria-live="polite" style={{ fontSize: '13px', fontWeight: 600, color: '#374151', margin: '0 0 8px' }}>{countLabel}</p>
            {submitBlock}
          </div>
        ) : (
          <PublicCard>
            <p aria-live="polite" style={{ fontSize: '13px', fontWeight: 600, color: '#374151', margin: '0 0 8px', textAlign: 'center' }}>{countLabel}</p>
            {submitBlock}
          </PublicCard>
        )}
      </form>
    </PublicShell>
  );
};

export default RegisterForClass;
