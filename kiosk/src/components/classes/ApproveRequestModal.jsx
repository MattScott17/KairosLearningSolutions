import { textSize, radius } from '../../styles/scale';
import { useEffect, useState } from 'react';
import Modal from '../Modal';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import { resolveRegistrationRequest } from '../../services/registrationRequestsService';
import { errorText } from '../../services/callableErrors';
import { colors } from '@shared/colors.mjs';

// What approving a registration request would do, class by class (a server
// dry run), shown before staff confirm. Mounted fresh per request.
const ApproveBody = ({ onClose, user, request, studentId, onApproved, onError, btnSize }) => {
  const [attempt, setAttempt] = useState(0);
  // Tagged with the attempt it answered so a stale answer is never shown.
  const [loaded, setLoaded] = useState(null); // { attempt, preview?, error? }
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  // When a student of that exact name already exists, staff pick one of them
  // (chosenId) or ask for a separate record (createNew); the same choice is
  // sent with the final approve.
  const [chosenId, setChosenId] = useState(studentId || '');
  const [createNew, setCreateNew] = useState(false);

  const fields = chosenId ? { studentId: chosenId } : (createNew ? { createNew: true } : {});
  const choiceKey = chosenId ? `id:${chosenId}` : (createNew ? 'new' : 'none');
  const loadKey = `${attempt}|${choiceKey}`;

  useEffect(() => {
    let cancelled = false;
    resolveRegistrationRequest(request.id, 'approve', { ...fields, dryRun: true }, user)
      .then((preview) => { if (!cancelled) setLoaded({ key: loadKey, preview }); })
      .catch((err) => {
        if (!cancelled) setLoaded({ key: loadKey, error: errorText(err) });
      });
    return () => { cancelled = true; };
    // `fields` is derived from the choice, which is part of loadKey.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request.id, loadKey, user]);

  const current = loaded && loaded.key === loadKey ? loaded : null;
  const preview = current && current.preview ? current.preview : null;
  const needsChoice = Boolean(preview && preview.needsStudentChoice);
  const existingStudents = (preview && preview.existingStudents) || [];
  const outcomes = (preview && preview.outcomes) || [];

  const labels = outcomes.map((o) => o.consequence && o.consequence.primaryLabel).filter(Boolean);
  const primaryLabel = labels.length > 0 && labels.every((label) => label === labels[0]) ? labels[0] : 'Enroll';

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (!preview || needsChoice || submitting) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      const result = await resolveRegistrationRequest(request.id, 'approve', fields, user);
      await onApproved(result);
    } catch (err) {
      const message = errorText(err);
      setSubmitError(message);
      if (onError) onError(message);
    } finally {
      setSubmitting(false);
    }
  };

  const footer = (
    <div style={{ display: 'flex', gap: '12px', justifyContent: 'flex-end', flexWrap: 'wrap' }}>
      <Button variant="secondary" size={btnSize} onClick={onClose} disabled={submitting}>Cancel</Button>
      <Button type="submit" form="approve-request-form" size={btnSize} disabled={!preview || needsChoice || submitting}>
        {submitting ? 'Enrolling…' : primaryLabel}
      </Button>
    </div>
  );

  return (
    <Modal isOpen onClose={submitting ? () => {} : onClose} title="Approve registration" size="md" zIndex={60} footer={footer}>
      <form id="approve-request-form" onSubmit={handleSubmit} noValidate>
        <p style={{ margin: '0 0 16px', fontSize: textSize.body, color: colors.textSoft }}>
          Request from <strong style={{ color: colors.textBody }}>{request.contactName}</strong> for{' '}
          <strong style={{ color: colors.textBody }}>{(preview && preview.studentName) || request.studentName}</strong>
        </p>

        {!current && (
          <p role="status" style={{ fontSize: textSize.body, color: colors.textSoft, margin: 0 }}>Checking what will happen…</p>
        )}

        {current && current.error && (
          <Notice tone="error" onRetry={() => setAttempt((n) => n + 1)}>{current.error}</Notice>
        )}

        {needsChoice && (
          <section aria-labelledby="approve-request-choice-heading">
            <h3
              id="approve-request-choice-heading"
              style={{ margin: '0 0 8px', fontSize: textSize.roomy, fontWeight: 600, color: colors.text }}
            >
              A student named {preview.studentName || request.studentName} is already on file.
            </h3>
            <p style={{ margin: '0 0 12px', fontSize: textSize.body, color: colors.textMuted }}>
              Choose whether this registration is for that student or for someone new.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', alignItems: 'flex-start' }}>
              {existingStudents.map((student) => (
                <Button
                  key={student.id}
                  variant="secondary"
                  size={btnSize}
                  onClick={() => { setCreateNew(false); setChosenId(student.id); }}
                >
                  Use {student.name}
                </Button>
              ))}
              <Button
                variant="secondary"
                size={btnSize}
                onClick={() => { setChosenId(''); setCreateNew(true); }}
              >
                Create a separate student record
              </Button>
            </div>
          </section>
        )}

        {preview && !needsChoice && (
          <section aria-labelledby="approve-request-heading">
            <h3
              id="approve-request-heading"
              style={{ margin: '0 0 8px', fontSize: textSize.small, fontWeight: 700, color: colors.textSoft, textTransform: 'uppercase', letterSpacing: '0.05em' }}
            >
              What will happen
            </h3>
            {preview.newStudent && (
              <p style={{ margin: '0 0 12px', fontSize: textSize.body, color: colors.textBody }}>
                A new student record will be created for {preview.studentName}.
              </p>
            )}
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {outcomes.map((item) => (
                <div
                  key={item.classId}
                  style={{ border: `1px solid ${colors.line}`, borderRadius: radius.box, backgroundColor: colors.panel, padding: '12px 14px' }}
                >
                  <div style={{ fontWeight: 600, color: colors.text, marginBottom: '4px', overflowWrap: 'anywhere' }}>{item.className}</div>
                  <ul style={{ margin: 0, paddingLeft: '20px', color: colors.textBody, fontSize: textSize.body, lineHeight: 1.5 }}>
                    {((item.consequence && item.consequence.lines) || []).map((line) => <li key={line}>{line}</li>)}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        )}

        {submitError && <Notice tone="error" style={{ marginTop: '16px' }}>{submitError}</Notice>}
      </form>
    </Modal>
  );
};

const ApproveRequestModal = ({ isOpen, request, isMobile, btnSize, ...props }) => {
  if (!isOpen || !request) return null;
  return (
    <ApproveBody
      key={`${request.id}:${props.studentId || ''}`}
      request={request}
      btnSize={btnSize || (isMobile ? 'md' : 'sm')}
      {...props}
    />
  );
};

export default ApproveRequestModal;
