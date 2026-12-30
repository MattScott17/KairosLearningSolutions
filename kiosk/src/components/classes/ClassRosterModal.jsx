import { textSize, radius } from '../../styles/scale';
import { useCallback, useEffect, useRef, useState } from 'react';
import Modal from '../Modal';
import Badge from '../ui/Badge';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import EmptyState from '../ui/EmptyState';
import useConfirm from '../../hooks/useConfirm';
import usePrompt from '../../hooks/usePrompt';
import useAdminLayout from '../admin/useAdminLayout';
import EnrollmentRow from './EnrollmentRow';
import EnrollStudentModal from './EnrollStudentModal';
import AuditHistoryDrawer from './AuditHistoryDrawer';
import { CLASS_STATUS } from './statusLabels';
import { errorText } from '../../services/callableErrors';
import { resendClassInvoice } from '../../services/classInvoicingService';
import {
  listEnrollments,
  dropEnrollment,
  promoteWaitlistedEnrollment,
  waiveRegistrationFee,
  activateEnrollmentOverride,
  setEnrollmentBilling,
  reinstateEnrollment,
  reissueRegistrationFee,
  enrollStudent
} from '../../services/enrollmentService';
import { colors } from '@shared/colors.mjs';

const SECTIONS = [
  { status: 'active', title: 'Enrolled' },
  { status: 'pending_payment', title: 'Awaiting registration fee' },
  { status: 'waitlisted', title: 'On waitlist' },
  { status: 'dropped', title: 'Dropped' }
];

const requireReason = (value) => (String(value || '').trim() ? '' : 'Enter a reason so there is a record of why.');

const RosterBody = ({ onClose, user, classSummary, students, isMobile, onChanged, onError, onSuccess }) => {
  const confirm = useConfirm();
  const prompt = usePrompt();
  const { btnSize } = useAdminLayout();
  const classId = classSummary.id;

  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(null); // { id, label } for the row being acted on
  // Shown inside the modal: page-level notices sit behind its backdrop.
  const [feedback, setFeedback] = useState(null); // { tone, message }
  const [showDropped, setShowDropped] = useState(false);
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [historyFor, setHistoryFor] = useState(null);
  const requestRef = useRef(0);
  // One action at a time across every row; a second is ignored while one runs.
  const inFlight = useRef(false);

  // Always reads from the server; the latest request wins.
  const refresh = useCallback(async () => {
    const ticket = requestRef.current + 1;
    requestRef.current = ticket;
    try {
      const fresh = await listEnrollments(classId, user);
      if (requestRef.current !== ticket) return;
      setData(fresh);
      setLoadError('');
    } catch (err) {
      if (requestRef.current !== ticket) return;
      setLoadError(errorText(err));
    }
  }, [classId, user]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const retry = () => {
    setLoadError('');
    setData(null);
    refresh();
  };

  // The acted-on row may have moved or vanished, taking focus with it: park
  // focus on the status area at the top of the dialog.
  const topRef = useRef(null);
  const keepFocus = () => {
    if (topRef.current && !document.activeElement?.closest('[role="dialog"]')) topRef.current.focus();
  };

  const run = async (enrollment, busyLabel, work, successMessage) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy({ id: enrollment.id, label: busyLabel });
    setFeedback(null);
    try {
      const outcome = await work();
      await refresh();
      keepFocus();
      if (onChanged) onChanged();
      // A work function may return the message that matches what happened.
      const message = typeof outcome === 'string' ? outcome : successMessage;
      if (message) {
        setFeedback({ tone: 'success', message });
        if (onSuccess) onSuccess(message);
      }
    } catch (err) {
      const message = errorText(err);
      setFeedback({ tone: 'error', message });
      if (onError) onError(message);
      await refresh();
      keepFocus();
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  // Read-only server check shown before a confirm. Returns null (after showing
  // the error in the modal) when the check itself fails or another action runs.
  const check = async (enrollment, label, work) => {
    if (inFlight.current) return null;
    inFlight.current = true;
    setBusy({ id: enrollment.id, label });
    setFeedback(null);
    try {
      return await work();
    } catch (err) {
      const message = errorText(err);
      setFeedback({ tone: 'error', message });
      if (onError) onError(message);
      return null;
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const handleAction = async (key, enrollment) => {
    // Never let a confirmed action vanish: say so before asking anything.
    if (inFlight.current && key !== 'history') {
      setFeedback({ tone: 'warning', message: 'Another action is still running — try again in a moment.' });
      return;
    }
    const name = enrollment.studentName;
    const className = (data && data.class && data.class.name) || classSummary.name;

    if (key === 'history') {
      setHistoryFor(enrollment);
      return;
    }

    if (key === 'resend') {
      if (!enrollment.feeInvoiceId) return;
      if (enrollment.feeInvoiceHeld) {
        const ok = await confirm({
          title: `Send the held invoice to ${name}?`,
          message: 'This invoice was held because its amount changed or the fee was waived. Sending it emails the family the invoice as it stands in QuickBooks.',
          confirmLabel: 'Send anyway'
        });
        if (!ok) return;
      }
      await run(enrollment, 'Resending…', () => resendClassInvoice(enrollment.feeInvoiceId, user), enrollment.feeInvoiceStatus === 'created' ? 'Invoice emailed.' : 'Invoice re-sent.');
      return;
    }

    if (key === 'drop') {
      const ok = await confirm({
        title: `Drop ${name}?`,
        message: `Dropping ${name} stops billing for sessions after today. Sessions already held but not yet invoiced are still billed, and a registration-fee invoice not yet sent is withdrawn. Invoices already sent are not changed — issue a credit in QuickBooks if needed.`,
        confirmLabel: `Drop ${name}`,
        tone: 'danger'
      });
      if (!ok) return;
      await run(enrollment, 'Dropping…', () => dropEnrollment(enrollment.id, user), `${name} was dropped from ${className}.`);
      return;
    }

    if (key === 'reissue') {
      const ok = await confirm({
        title: 'Re-issue the fee invoice?',
        message: `Send a new registration fee invoice to ${enrollment.familyEmail}?`,
        confirmLabel: 'Re-issue fee invoice'
      });
      if (!ok) return;
      await run(
        enrollment,
        'Re-issuing…',
        () => reissueRegistrationFee(enrollment.id, user),
        `A new registration fee invoice was queued for ${enrollment.familyEmail}.`
      );
      return;
    }

    if (key === 'promote') {
      const preview = await check(enrollment, 'Checking…', () => promoteWaitlistedEnrollment(enrollment.id, user, { dryRun: true }));
      if (!preview) return;
      const lines = (preview.consequence && preview.consequence.lines) || [];
      if (!preview.hasSeat) {
        setFeedback({ tone: 'warning', message: lines.join(' ') || 'This class is full — free a seat before promoting.' });
        return;
      }
      const ok = await confirm({
        title: `Promote ${name}?`,
        message: lines.length > 0
          ? lines.join(' ')
          : `${name} will take a seat in ${className} and be invoiced according to the class's billing settings.`,
        confirmLabel: (preview.consequence && preview.consequence.primaryLabel) || 'Promote'
      });
      if (!ok) return;
      await run(enrollment, 'Promoting…', () => promoteWaitlistedEnrollment(enrollment.id, user), `${name} was promoted from the waitlist.`);
      return;
    }

    if (key === 'reinstate') {
      const preview = await check(enrollment, 'Checking…', () => enrollStudent({
        classId,
        studentId: enrollment.studentId,
        familyEmail: enrollment.familyEmail,
        dryRun: true
      }, user));
      if (!preview) return;
      const lines = (preview.consequence && preview.consequence.lines) || [];
      const ok = await confirm({
        title: `Re-enroll ${name}?`,
        message: lines.length > 0
          ? lines.join(' ')
          : `${name} will be added back to ${className} and billing will resume according to the class's billing settings.`,
        confirmLabel: 'Re-enroll'
      });
      if (!ok) return;
      await run(enrollment, 'Re-enrolling…', async () => {
        const result = await reinstateEnrollment(enrollment.id, user);
        const waitlisted = result && result.enrollment && result.enrollment.status === 'waitlisted';
        return waitlisted ? `${name} was added to the waitlist for ${className}.` : `${name} was re-enrolled.`;
      }, null);
      return;
    }

    if (key === 'waive') {
      const reason = await prompt({
        title: 'Waive registration fee',
        message: `The registration fee is waived for ${name} for the whole school year, so it applies to all of their classes. An invoice that was already emailed stays open in QuickBooks — void it there so the family isn't asked to pay. This is different from "Activate without payment", which only enrolls this one class. Your reason is recorded in the history.`,
        label: 'Reason',
        confirmLabel: 'Waive registration fee',
        validate: requireReason
      });
      if (reason === null) return;
      await run(enrollment, 'Waiving…', () => waiveRegistrationFee(enrollment.id, reason.trim(), user), `Registration fee waived for ${name}.`);
      return;
    }

    if (key === 'activate') {
      const reason = await prompt({
        title: 'Activate without payment',
        message: `This activates ${name}'s enrollment in this class without waiting for the registration fee to be paid; the fee is still recorded as waived. An invoice that was already emailed stays open in QuickBooks — void it there so the family isn't asked to pay. To waive the fee for the whole school year instead, use "Waive registration fee". Your reason is recorded in the history.`,
        label: 'Reason',
        confirmLabel: 'Activate',
        validate: requireReason
      });
      if (reason === null) return;
      await run(enrollment, 'Activating…', () => activateEnrollmentOverride(enrollment.id, reason.trim(), user), `${name} was activated without payment.`);
      return;
    }

    if (key === 'billing_off' || key === 'billing_on') {
      const turningOn = key === 'billing_on';
      const ok = await confirm({
        title: turningOn ? `Turn billing on for ${name}?` : `Turn billing off for ${name}?`,
        message: turningOn
          ? `Only sessions from today onward will be invoiced for ${name}. Invoices already sent are not changed.`
          : `No new invoices will be created for ${name} while billing is off. Invoices already sent are not changed.`,
        confirmLabel: turningOn ? 'Turn billing on' : 'Turn billing off',
        tone: turningOn ? undefined : 'danger'
      });
      if (!ok) return;
      await run(
        enrollment,
        'Saving…',
        () => setEnrollmentBilling(enrollment.id, turningOn, user),
        turningOn ? `Billing turned on for ${name}.` : `Billing turned off for ${name}.`
      );
    }
  };

  const view = (data && data.class) || classSummary;
  const enrollments = (data && data.enrollments) || [];
  const status = CLASS_STATUS[view.status] || { label: 'Status unknown', tone: 'neutral' };
  const summary = view.summary || {};
  const hasCapacity = view.capacity !== null && view.capacity !== undefined && view.capacity > 0;
  // Decorative only (a seat count, not money), so plain division is fine.
  const fillPercent = hasCapacity ? Math.min(100, ((view.seatsTaken || 0) / view.capacity) * 100) : 0;
  const waitlistCount = view.waitlistCount || 0;
  const promoteBlockedReason = view.isFull ? 'This class is full — free a seat before promoting.' : null;
  const existingStudentIds = enrollments.filter((e) => e.status !== 'dropped').map((e) => e.studentId);
  const loading = !data && !loadError;

  const renderRows = (list) => (
    <ul style={{ margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {list.map((enrollment) => (
        <EnrollmentRow
          key={enrollment.id}
          enrollment={enrollment}
          user={user}
          busy={busy !== null && busy.id === enrollment.id}
          busyLabel={busy !== null && busy.id === enrollment.id ? busy.label : null}
          isMobile={isMobile}
          btnSize={btnSize}
          promoteBlockedReason={promoteBlockedReason}
          onAction={handleAction}
        />
      ))}
    </ul>
  );

  return (
    <>
      <Modal isOpen onClose={onClose} title={view.name} size="xl">
        <div style={{ minHeight: '360px', paddingBottom: '24px' }}>
        <div ref={topRef} tabIndex={-1} style={{ outline: 'none' }}>
          {feedback && (
            <Notice
              tone={feedback.tone}
              onDismiss={() => setFeedback(null)}
              style={{ marginBottom: '16px' }}
            >
              {feedback.message}
            </Notice>
          )}
        </div>
        <div
          style={{
            display: 'flex',
            flexDirection: isMobile ? 'column' : 'row',
            justifyContent: 'space-between',
            alignItems: isMobile ? 'stretch' : 'flex-start',
            gap: '12px',
            marginBottom: '20px'
          }}
        >
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <Badge tone={status.tone}>{status.label}</Badge>
              {view.isFull && <Badge tone="warning">Full</Badge>}
              <span style={{ fontSize: textSize.body, color: colors.textSoft }}>
                {[summary.schedule, summary.dates].filter(Boolean).join(' · ')}
              </span>
            </div>
            <div style={{ marginTop: '10px', fontSize: textSize.body, color: colors.textBody }}>
              <span style={{ fontWeight: 600 }}>{summary.seats}</span>
              {waitlistCount > 0 && <span style={{ color: colors.textSoft }}> · {waitlistCount} on waitlist</span>}
            </div>
            {hasCapacity && (
              <div
                aria-hidden="true"
                style={{ marginTop: '6px', height: '6px', maxWidth: '320px', borderRadius: radius.pill, backgroundColor: colors.line, overflow: 'hidden' }}
              >
                <div style={{ width: `${fillPercent}%`, height: '100%', backgroundColor: colors.brand }} />
              </div>
            )}
          </div>
          <Button size={btnSize} fullWidth={isMobile} onClick={() => setEnrollOpen(true)}>Add student</Button>
        </div>

        {loading && (
          <div role="status" aria-busy="true" aria-label="Loading roster" style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {[0, 1, 2].map((row) => (
              <div key={row} style={{ height: '64px', borderRadius: radius.box, backgroundColor: colors.page }} />
            ))}
          </div>
        )}

        {loadError && <Notice tone="error" onRetry={retry}>{loadError}</Notice>}

        {data && enrollments.length === 0 && (
          <EmptyState
            title="No students yet"
            description="Use “Add student” above to enroll the first student."
          />
        )}

        {data && enrollments.length > 0 && SECTIONS.map((section) => {
          const list = enrollments.filter((e) => e.status === section.status);
          if (list.length === 0) return null;
          const isDropped = section.status === 'dropped';
          const headingId = `roster-${section.status}`;
          return (
            <section key={section.status} aria-labelledby={headingId} style={{ marginBottom: '20px' }}>
              {isDropped ? (
                <h4 id={headingId} style={{ margin: '0 0 8px', fontSize: textSize.roomy }}>
                  <button
                    type="button"
                    aria-expanded={showDropped}
                    aria-controls="roster-dropped-list"
                    onClick={() => setShowDropped((v) => !v)}
                    style={{
                      background: 'none',
                      border: 'none',
                      padding: 0,
                      minHeight: '44px',
                      fontSize: textSize.roomy,
                      fontWeight: 600,
                      fontFamily: 'inherit',
                      color: colors.textBody,
                      cursor: 'pointer'
                    }}
                  >
                    <span aria-hidden="true">{showDropped ? '▾' : '▸'}</span> {section.title} ({list.length})
                  </button>
                </h4>
              ) : (
                <h4 id={headingId} style={{ margin: '0 0 8px', fontSize: textSize.roomy, fontWeight: 600, color: colors.textBody }}>
                  {section.title} ({list.length})
                </h4>
              )}
              {isDropped ? (showDropped && <div id="roster-dropped-list">{renderRows(list)}</div>) : renderRows(list)}
            </section>
          );
        })}
        </div>
      </Modal>

      {enrollOpen && (
        <EnrollStudentModal
          isOpen
          onClose={() => setEnrollOpen(false)}
          user={user}
          classView={view}
          students={students}
          existingStudentIds={existingStudentIds}
          isMobile={isMobile}
          onEnrolled={async () => {
            setEnrollOpen(false);
            await refresh();
            if (onChanged) onChanged();
            setFeedback({ tone: 'success', message: 'Student added to the class.' });
            if (onSuccess) onSuccess('Student added to the class.');
          }}
        />
      )}

      <AuditHistoryDrawer
        isOpen={Boolean(historyFor)}
        onClose={() => setHistoryFor(null)}
        user={user}
        title={historyFor ? `History — ${historyFor.studentName}` : 'History'}
        filter={historyFor ? { enrollmentId: historyFor.id } : null}
      />
    </>
  );
};

// Roster for one class: who is enrolled / awaiting fee / waitlisted / dropped,
// with the actions that apply to each. Mounted fresh per class so state never
// leaks between classes.
const ClassRosterModal = ({ isOpen, classSummary, ...rest }) => {
  if (!isOpen || !classSummary) return null;
  return <RosterBody key={classSummary.id} classSummary={classSummary} {...rest} />;
};

export default ClassRosterModal;
