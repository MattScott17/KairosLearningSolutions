import { textSize, radius } from '../../styles/scale';
import { useState } from 'react';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Notice from '../ui/Notice';
import EmptyState from '../ui/EmptyState';
import useConfirm from '../../hooks/useConfirm';
import { resolveRegistrationRequest } from '../../services/registrationRequestsService';
import { errorText } from '../../services/callableErrors';
import ApproveRequestModal from './ApproveRequestModal';
import useBusinessZone from '../../hooks/useBusinessZone';
import { dateTimeText } from '@shared/format.mjs';
import { colors } from '@shared/colors.mjs';
import VisuallyHidden from '../ui/VisuallyHidden';

const rowStyle = {
  backgroundColor: colors.panel,
  border: `1px solid ${colors.line}`,
  borderRadius: radius.box,
  padding: '14px'
};

const mutedStyle = { fontSize: textSize.note, color: colors.textMuted, margin: 0, lineHeight: 1.5 };

const SkeletonRows = () => (
  <div aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
    {[0, 1, 2].map((i) => (
      <div key={i} style={{ ...rowStyle, display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div style={{ height: '14px', width: '40%', backgroundColor: colors.line, borderRadius: radius.small }} />
        <div style={{ height: '12px', width: '65%', backgroundColor: colors.line, borderRadius: radius.small }} />
        <div style={{ height: '12px', width: '30%', backgroundColor: colors.line, borderRadius: radius.small }} />
      </div>
    ))}
  </div>
);

const RegistrationRequestsPanel = ({
  user, requests, loading, loadError, isMobile, btnSize = 'md',
  onReload, onResolved, onError, onSuccess
}) => {
  const zone = useBusinessZone();
  const confirm = useConfirm();
  const [busy, setBusy] = useState(null); // { id, action } for the button pressed
  const [approving, setApproving] = useState(null); // { request, studentId?, studentName? }

  const run = async (request, action, fields, successMessage) => {
    setBusy({ id: request.id, action });
    try {
      const result = await resolveRegistrationRequest(request.id, action, fields, user);
      onSuccess?.(typeof successMessage === 'function' ? successMessage(result) : successMessage);
      onResolved?.();
    } catch (err) {
      console.error('Failed to resolve registration request:', err);
      onError?.(errorText(err));
    } finally {
      setBusy(null);
    }
  };

  const approve = (request, studentId, studentName) => setApproving({ request, studentId, studentName });

  // What really happened per class, not just "enrolled".
  const describeOutcomes = (name, request, result) => {
    const nameFor = (id) => ((request.classes || []).find((c) => c.id === id) || {}).name || 'the class';
    const groups = { enrolled: [], waitlisted: [], existing: [], other: [] };
    for (const entry of (result && result.outcomes) || []) {
      const key = entry.outcome === 'waitlisted' ? 'waitlisted'
        : entry.outcome === 'existing' ? 'existing'
          : entry.outcome === 'enrolled' || entry.outcome === 'pending_payment' || entry.outcome === 'reinstated' ? 'enrolled' : 'other';
      groups[key].push(nameFor(entry.classId));
    }
    const parts = [];
    if (groups.enrolled.length) parts.push(`enrolled in ${groups.enrolled.join(', ')}`);
    if (groups.waitlisted.length) parts.push(`on the waitlist for ${groups.waitlisted.join(', ')}`);
    if (groups.existing.length) parts.push(`already in ${groups.existing.join(', ')}`);
    if (groups.other.length) parts.push(`updated in ${groups.other.join(', ')}`);
    return parts.length ? `${name}: ${parts.join('; ')}.` : `Approved ${name}.`;
  };

  const handleApproved = async (result) => {
    const { request, studentName } = approving;
    const name = studentName || request.studentName;
    setApproving(null);
    if (onSuccess) onSuccess(describeOutcomes(name, request, result));
    if (onResolved) onResolved();
  };

  const convert = async (request) => {
    const ok = await confirm({
      title: 'Convert to a lead?',
      message: `Create a lead in Client Intake for ${request.studentName}? Nothing is enrolled.`,
      confirmLabel: 'Convert to lead'
    });
    if (!ok) return;
    await run(
      request,
      'convert',
      {},
      `Created a lead for ${request.studentName} in Client Intake. Nothing was enrolled.`
    );
  };

  const dismiss = async (request) => {
    const ok = await confirm({
      title: 'Dismiss this registration request?',
      message: `The request from ${request.contactName} for ${request.studentName} will be removed from this list. The family is not notified.`,
      confirmLabel: 'Dismiss'
    });
    if (!ok) return;
    await run(request, 'dismiss', {}, `Dismissed the request for ${request.studentName}.`);
  };

  const hasData = (requests || []).length > 0;

  if (loadError && !hasData) {
    return <Notice tone="error" onRetry={onReload}>{loadError}</Notice>;
  }

  if (loading && !hasData) {
    return (
      <div role="status">
        <VisuallyHidden>Loading registrations</VisuallyHidden>
        <SkeletonRows />
      </div>
    );
  }

  const list = [...(requests || [])].sort((a, b) => {
    const ta = new Date(a.createdAt).getTime() || 0;
    const tb = new Date(b.createdAt).getTime() || 0;
    return tb - ta;
  });

  if (list.length === 0) {
    return (
      <EmptyState
        title="No registrations waiting"
        description="Online registrations appear here for your approval. Nothing is enrolled or invoiced until you approve it."
      />
    );
  }

  return (
    <>
    {loadError && (
      <Notice tone="error" onRetry={onReload} style={{ marginBottom: '12px' }}>
        Couldn&apos;t refresh registrations. {loadError}
      </Notice>
    )}
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {list.map((request) => {
        const rowBusy = busy && busy.id === request.id ? busy.action : null;
        const anyBusy = busy !== null;
        const received = request.createdAt && dateTimeText(request.createdAt, zone);
        const contact = [request.contactName, request.email, request.contactPhone].filter(Boolean).join(' · ');
        const known = request.knownStudents || [];
        const unknownEmail = request.reason === 'unknown_email';
                return (
          <li key={request.id} style={rowStyle}>
            {received && <p style={{ ...mutedStyle, marginBottom: '4px' }}>Received {received}</p>}
            <div style={{ fontSize: textSize.roomy, fontWeight: 600, color: colors.text, overflowWrap: 'anywhere' }}>{contact}</div>
            <div style={{ fontSize: textSize.body, color: colors.textBody, margin: '4px 0 8px' }}>Student: {request.studentName}</div>

            {(request.classes || []).length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                {request.classes.map((cls) => <Badge key={cls.id} tone="brand">{cls.name}</Badge>)}
              </div>
            )}

            {request.reasonText && (
              <p style={{ fontSize: textSize.note, fontWeight: 600, color: colors.warning, margin: '0 0 10px' }}>{request.reasonText}</p>
            )}

            {known.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                <span style={{ fontSize: textSize.body, color: colors.textBody }}>Did you mean:</span>
                {known.map((student) => (
                  <Button
                    key={student.id}
                    variant="secondary"
                    size={btnSize}
                    disabled={anyBusy}
                    aria-label={`Use ${student.name} for ${request.studentName}'s request and enroll`}
                    onClick={() => approve(request, student.id, student.name)}
                  >
                    Use {student.name}
                  </Button>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', flexWrap: 'wrap', gap: '8px' }}>
              {!unknownEmail && (
                <Button
                  variant="primary"
                  size={btnSize}
                  fullWidth={isMobile}
                  disabled={anyBusy}
                  aria-label={`Approve & enroll ${request.studentName}`}
                  onClick={() => approve(request)}
                >
                  Approve &amp; enroll
                </Button>
              )}
              <Button
                variant="secondary"
                size={btnSize}
                fullWidth={isMobile}
                disabled={anyBusy}
                aria-label={`Convert to lead: ${request.studentName}`}
                onClick={() => convert(request)}
              >
                {rowBusy === 'convert' ? 'Working…' : 'Convert to lead'}
              </Button>
              <Button
                variant="ghost"
                size={btnSize}
                fullWidth={isMobile}
                disabled={anyBusy}
                aria-label={`Dismiss: ${request.studentName}`}
                onClick={() => dismiss(request)}
              >
                {rowBusy === 'dismiss' ? 'Working…' : 'Dismiss'}
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
    <ApproveRequestModal
      isOpen={Boolean(approving)}
      onClose={() => setApproving(null)}
      user={user}
      request={approving ? approving.request : null}
      studentId={approving ? approving.studentId : undefined}
      isMobile={isMobile}
      onApproved={handleApproved}
      onError={onError}
    />
    </>
  );
};

export default RegistrationRequestsPanel;
