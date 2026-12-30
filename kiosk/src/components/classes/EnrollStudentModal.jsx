import { textSize, radius } from '../../styles/scale';
import { useEffect, useMemo, useRef, useState } from 'react';
import Modal from '../Modal';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import useConfirm from '../../hooks/useConfirm';
import { enrollStudent, getEnrollmentFamilySuggestions } from '../../services/enrollmentService';
import { errorText } from '../../services/callableErrors';
import { isEmail } from '@shared/contact.mjs';
import { colors } from '@shared/colors.mjs';
import Field from '../ui/Field';


const SOURCE_LABELS = {
  intake: 'From intake',
  billing_rates: 'From billing rates'
};

const EnrollForm = ({
  onClose, user, classView, students, existingStudentIds,
  initialStudentId, initialEmail, initialContactName, onEnrolled, btnSize
}) => {
  const confirm = useConfirm();
  const [search, setSearch] = useState('');
  const [studentId, setStudentId] = useState(initialStudentId || '');
  const [email, setEmail] = useState(initialEmail || '');
  const [contactName, setContactName] = useState(initialContactName || '');
  const [startDate, setStartDate] = useState('');
  const [suggestions, setSuggestions] = useState({ studentId: '', items: [] });
  // Latest dry-run outcome, tagged with the inputs it answered so a stale
  // answer is never shown for different inputs.
  const [preview, setPreview] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [nameError, setNameError] = useState('');
  const [existingNotice, setExistingNotice] = useState('');
  const [emailTouched, setEmailTouched] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const previewRef = useRef(null);
  const nameInputRef = useRef(null);
  const emailRef = useRef(email);
  emailRef.current = email;

  const excluded = useMemo(() => new Set(existingStudentIds || []), [existingStudentIds]);
  const eligible = useMemo(
    () => (students || [])
      .filter((s) => s.isActive !== false && (!excluded.has(s.id) || s.id === studentId))
      .sort((a, b) => a.name.localeCompare(b.name)),
    [students, excluded, studentId]
  );
  const filtered = eligible.filter(
    (s) => s.id === studentId || s.name.toLowerCase().includes(search.trim().toLowerCase())
  );
  const chosen = eligible.find((s) => s.id === studentId) || null;

  const trimmedEmail = email.trim();
  const emailLooksValid = isEmail(trimmedEmail);
  const previewKey = studentId && emailLooksValid ? `${studentId}|${trimmedEmail}|${startDate}` : '';

  // Family suggestions for the chosen student.
  useEffect(() => {
    if (!studentId) return undefined;
    let cancelled = false;
    getEnrollmentFamilySuggestions(studentId, user)
      .then((items) => {
        if (cancelled) return;
        setSuggestions({ studentId, items });
        if (items.length === 1 && !emailRef.current.trim()) {
          setEmail(items[0].email);
          if (items[0].contactName) setContactName((prev) => prev || items[0].contactName);
        }
      })
      .catch(() => {
        if (!cancelled) setSuggestions({ studentId, items: [] });
      });
    return () => { cancelled = true; };
  }, [studentId, user]);

  // Debounced dry run: nothing is written, the server says what would happen.
  useEffect(() => {
    if (!previewKey) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      enrollStudent({
        classId: classView.id,
        studentId,
        familyEmail: trimmedEmail,
        ...(startDate ? { startDate } : {}),
        dryRun: true
      }, user)
        .then((result) => { if (!cancelled) setPreview({ key: previewKey, result }); })
        .catch((err) => {
          if (!cancelled) setPreview({ key: previewKey, error: errorText(err) });
        });
    }, 400);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [previewKey, attempt, classView.id, studentId, trimmedEmail, startDate, user]);

  const current = preview && previewKey && preview.key === previewKey ? preview : null;
  const result = current && current.result ? current.result : null;
  const checking = Boolean(previewKey) && !current;
  const needsName = Boolean(result && result.familyNeedsContactName);
  const alreadyIn = Boolean(result && result.outcome === 'existing');
  const canSubmit = Boolean(result) && !alreadyIn && !submitting;
  const primaryLabel = (result && result.consequence && result.consequence.primaryLabel) || 'Enroll';
  const emailError = emailTouched && trimmedEmail && !emailLooksValid ? 'Enter a valid email address.' : '';
  const previewShown = Boolean(
    (current && current.error) || alreadyIn || (result && result.consequence)
  );
  const previewSignature = result && result.consequence ? result.consequence.lines.join('|') : (current && current.error) || '';

  // Bring the consequences into view when they first appear or change.
  useEffect(() => {
    if (previewShown && previewRef.current) previewRef.current.scrollIntoView({ block: 'nearest' });
  }, [previewShown, previewSignature, alreadyIn]);

  let disabledReason = '';
  if (!canSubmit && !submitting) {
    if (!studentId || !trimmedEmail) disabledReason = 'Choose a student and enter a family email.';
    else if (!emailLooksValid) disabledReason = 'Fix the email address.';
    else if (checking) disabledReason = 'Checking what will happen…';
    else if (current && current.error) disabledReason = 'We couldn’t check what will happen. Retry above to continue.';
  }

  const dirty = Boolean(studentId);
  const handleClose = async () => {
    if (submitting) return;
    if (dirty) {
      const discard = await confirm({
        title: 'Discard this enrollment?',
        message: 'This student has not been enrolled yet. Your entries will be lost.',
        tone: 'discard'
      });
      if (!discard) return;
    }
    onClose();
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!canSubmit) return;
    if (needsName && !contactName.trim()) {
      setNameError('Enter the parent or guardian’s name so the invoice can be addressed.');
      if (nameInputRef.current) nameInputRef.current.focus();
      return;
    }
    setSubmitting(true);
    setSubmitError('');
    try {
      const outcome = await enrollStudent({
        classId: classView.id,
        studentId,
        familyEmail: trimmedEmail,
        contactName: contactName.trim(),
        ...(startDate ? { startDate } : {})
      }, user);
      if (outcome.outcome === 'existing') {
        setExistingNotice('This student is already in this class, so nothing was changed.');
        return;
      }
      await onEnrolled();
    } catch (err) {
      setSubmitError(errorText(err));
    } finally {
      setSubmitting(false);
    }
  };

  const chips = suggestions.studentId === studentId ? suggestions.items : [];

  const footer = (
    <div>
      {disabledReason && (
        <p id="enroll-disabled-reason" style={{ margin: '0 0 10px', fontSize: textSize.note, color: colors.textMuted, textAlign: 'right' }}>
          {disabledReason}
        </p>
      )}
      <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
        <Button variant="secondary" size={btnSize} onClick={handleClose} disabled={submitting}>Cancel</Button>
        <Button
          type="submit"
          form="enroll-student-form"
          size={btnSize}
          disabled={!canSubmit}
          aria-describedby={disabledReason ? 'enroll-disabled-reason' : undefined}
        >
          {submitting ? (/waitlist/i.test(primaryLabel) ? 'Adding…' : 'Enrolling…') : primaryLabel}
        </Button>
      </div>
    </div>
  );

  return (
    <Modal isOpen onClose={handleClose} title="Add student" size="md" zIndex={60} footer={footer}>
      <form id="enroll-student-form" onSubmit={handleSubmit} noValidate>
        <p style={{ margin: '0 0 16px', fontSize: textSize.body, color: colors.textSoft }}>
          Adding to <strong style={{ color: colors.textBody }}>{classView.name}</strong>
        </p>

        <Field style={{ marginBottom: '16px' }} announce id="enroll-student-search" label="Search students">
          {(box) => (
            <input
              {...box}
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Type a name"
              autoComplete="off"
            />
          )}
        </Field>

        <Field
          style={{ marginBottom: '16px' }}
          announce
          id="enroll-student"
          label="Student"
          hint={filtered.length === 0 ? 'No students match your search.' : undefined}
        >
          {(box) => (
            <select
              {...box}
              value={studentId}
              onChange={(e) => {
                setStudentId(e.target.value);
                // The previous student's family details must not carry over.
                setEmail('');
                setContactName('');
                setEmailTouched(false);
                setPreview(null);
                setNameError('');
                setExistingNotice('');
                setSubmitError('');
              }}
            >
              <option value="">Choose a student…</option>
              {filtered.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          )}
        </Field>

        <Field
          style={{ marginBottom: '16px' }}
          announce
          id="enroll-email"
          label="Family email"
          hint="Invoices are sent to this address."
          error={emailError}
        >
          {(box) => (
            <input
              {...box}
              type="email"
              value={email}
              autoComplete="email"
              inputMode="email"
              onChange={(e) => setEmail(e.target.value)}
              onBlur={() => setEmailTouched(true)}
            />
          )}
        </Field>
        {chips.length > 0 && (
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', margin: '-8px 0 16px' }}>
            {chips.map((item) => (
              <Button
                key={item.email}
                variant="secondary"
                size={btnSize}
                onClick={() => {
                  setEmail(item.email);
                  if (item.contactName) setContactName(item.contactName);
                }}
              >
                {SOURCE_LABELS[item.source] || 'Known'} · {item.email}
              </Button>
            ))}
          </div>
        )}

        {needsName && (
          <Field style={{ marginBottom: '16px' }} announce id="enroll-contact-name" label="Parent or guardian name" hint="Used to address the invoice." error={nameError}>
            {(box) => (
              <input
                {...box}
                ref={nameInputRef}
                type="text"
                value={contactName}
                autoComplete="name"
                onChange={(e) => { setContactName(e.target.value); setNameError(''); }}
              />
            )}
          </Field>
        )}

        <div ref={previewRef} style={{ scrollMarginBottom: '16px' }}>
        {checking && (
          <p role="status" style={{ fontSize: textSize.body, color: colors.textSoft, margin: '0 0 16px' }}>Checking what will happen…</p>
        )}

        {current && current.error && (
          <Notice
            tone="error"
            onRetry={() => { setPreview(null); setAttempt((n) => n + 1); }}
            style={{ marginBottom: '16px' }}
          >
            {current.error}
          </Notice>
        )}

        {alreadyIn && (
          <Notice tone="info" style={{ marginBottom: '16px' }}>
            This student is already in this class.
          </Notice>
        )}

        {result && !alreadyIn && result.consequence && (
          <div
            role="group"
            aria-label={chosen ? `What will happen for ${chosen.name}` : 'What will happen'}
            style={{
              border: `1px solid ${colors.line}`,
              borderRadius: radius.box,
              backgroundColor: colors.panel,
              padding: '12px 14px',
              marginBottom: '16px'
            }}
          >
            <div style={{ fontSize: textSize.small, fontWeight: 700, color: colors.textSoft, textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' }}>
              What will happen
            </div>
            <ul style={{ margin: 0, paddingLeft: '20px', color: colors.textBody, fontSize: textSize.body, lineHeight: 1.5 }}>
              {result.consequence.lines.map((line) => <li key={line}>{line}</li>)}
            </ul>
          </div>
        )}
        </div>

        <Field style={{ marginBottom: '16px' }} announce id="enroll-start-date" label="Start date (optional)" hint="Billing starts from this date. Leave blank for today.">
          {(box) => (
            <input
              {...box}
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
            />
          )}
        </Field>

        {existingNotice && <Notice tone="info" style={{ marginBottom: '16px' }}>{existingNotice}</Notice>}
        {submitError && <Notice tone="error" style={{ marginBottom: '16px' }}>{submitError}</Notice>}
      </form>
    </Modal>
  );
};

// Opened over the roster. Optional initialStudentId / initialEmail /
// initialContactName let the Registrations inbox open it prefilled.
const EnrollStudentModal = ({ isOpen, isMobile, ...props }) => {
  if (!isOpen) return null;
  return <EnrollForm {...props} btnSize={isMobile ? 'md' : 'sm'} />;
};

export default EnrollStudentModal;
