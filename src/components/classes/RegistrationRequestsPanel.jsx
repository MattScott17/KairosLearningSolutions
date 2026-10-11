import { useState } from 'react';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import Notice from '../ui/Notice';
import EmptyState from '../ui/EmptyState';
import useConfirm from '../../hooks/useConfirm';
import { resolveRegistrationRequest } from '../../services/registrationRequestsService';
import { getCallableErrorInfo } from '../../services/callableErrors';

const rowStyle = {
  backgroundColor: '#f9fafb',
  border: '1px solid #e5e7eb',
  borderRadius: '8px',
  padding: '14px'
};

const mutedStyle = { fontSize: '13px', color: '#4b5563', margin: 0, lineHeight: 1.5 };

const formatReceived = (createdAt) => {
  if (!createdAt) return '';
  const d = new Date(createdAt);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString();
};

const SkeletonRows = () => (
  <div aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
    {[0, 1, 2].map((i) => (
      <div key={i} style={{ ...rowStyle, display: 'flex', flexDirection: 'column', gap: '8px' }}>
        <div style={{ height: '14px', width: '40%', backgroundColor: '#e5e7eb', borderRadius: '4px' }} />
        <div style={{ height: '12px', width: '65%', backgroundColor: '#e5e7eb', borderRadius: '4px' }} />
        <div style={{ height: '12px', width: '30%', backgroundColor: '#e5e7eb', borderRadius: '4px' }} />
      </div>
    ))}
  </div>
);

const RegistrationRequestsPanel = ({
  user, requests, loading, loadError, isMobile, btnSize = 'md',
  onReload, onResolved, onError, onSuccess
}) => {
  const confirm = useConfirm();
  const [busyId, setBusyId] = useState(null);

  const run = async (request, action, fields, successMessage) => {
    setBusyId(request.id);
    try {
      const result = await resolveRegistrationRequest(request.id, action, fields, user);
      onSuccess?.(typeof successMessage === 'function' ? successMessage(result) : successMessage);
      onResolved?.();
    } catch (err) {
      console.error('Failed to resolve registration request:', err);
      onError?.(getCallableErrorInfo(err).message);
    } finally {
      setBusyId(null);
    }
  };

  const classNames = (request) => (request.classes || []).map((c) => c.name).join(', ');

  const approve = (request, studentId, studentName) => {
    const name = studentName || request.studentName;
    return run(
      request,
      'approve',
      studentId ? { studentId } : {},
      () => {
        const where = classNames(request);
        return where ? `Enrolled ${name} in ${where}.` : `Enrolled ${name}.`;
      }
    );
  };

  const convert = (request) => run(
    request,
    'convert',
    {},
    `Converted ${request.contactName}'s request to a lead.`
  );

  const dismiss = async (request) => {
    const ok = await confirm({
      title: 'Dismiss this registration request?',
      message: `The request from ${request.contactName} for ${request.studentName} will be removed from this list. The family is not notified.`,
      confirmLabel: 'Dismiss'
    });
    if (!ok) return;
    await run(request, 'dismiss', {}, `Dismissed the request for ${request.studentName}.`);
  };

  if (loadError) {
    return <Notice tone="error" onRetry={onReload}>{loadError}</Notice>;
  }

  if (loading) {
    return (
      <div role="status">
        <span style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' }}>Loading registrations</span>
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
        description="No registrations waiting. Online registrations from recognised families are enrolled automatically."
      />
    );
  }

  return (
    <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '10px' }}>
      {list.map((request) => {
        const busy = busyId === request.id;
        const anyBusy = busyId !== null;
        const received = formatReceived(request.createdAt);
        const contact = [request.contactName, request.email, request.contactPhone].filter(Boolean).join(' · ');
        const known = request.knownStudents || [];
        const unknownEmail = request.reason === 'unknown_email';
        const hintId = `reg-req-${request.id}-hint`;
        return (
          <li key={request.id} style={rowStyle}>
            {received && <p style={{ ...mutedStyle, marginBottom: '4px' }}>Received {received}</p>}
            <div style={{ fontSize: '15px', fontWeight: 600, color: '#111827', overflowWrap: 'anywhere' }}>{contact}</div>
            <div style={{ fontSize: '14px', color: '#374151', margin: '4px 0 8px' }}>Student: {request.studentName}</div>

            {(request.classes || []).length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', marginBottom: '8px' }}>
                {request.classes.map((cls) => <Badge key={cls.id} tone="brand">{cls.name}</Badge>)}
              </div>
            )}

            {request.reasonText && (
              <p style={{ fontSize: '13px', fontWeight: 600, color: '#92400e', margin: '0 0 10px' }}>{request.reasonText}</p>
            )}

            {known.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px', marginBottom: '10px' }}>
                <span style={{ fontSize: '14px', color: '#374151' }}>Did you mean:</span>
                {known.map((student) => (
                  <Button
                    key={student.id}
                    variant="secondary"
                    size={btnSize}
                    disabled={anyBusy}
                    onClick={() => approve(request, student.id, student.name)}
                  >
                    Use {student.name}
                  </Button>
                ))}
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: isMobile ? 'column' : 'row', flexWrap: 'wrap', gap: '8px' }}>
              <Button
                variant="primary"
                size={btnSize}
                fullWidth={isMobile}
                disabled={anyBusy}
                aria-describedby={unknownEmail ? hintId : undefined}
                onClick={() => approve(request)}
              >
                {busy ? 'Working…' : 'Approve & enroll'}
              </Button>
              <Button variant="secondary" size={btnSize} fullWidth={isMobile} disabled={anyBusy} onClick={() => convert(request)}>
                Convert to lead
              </Button>
              <Button variant="ghost" size={btnSize} fullWidth={isMobile} disabled={anyBusy} onClick={() => dismiss(request)}>
                Dismiss
              </Button>
            </div>
            {unknownEmail && (
              <p id={hintId} style={{ ...mutedStyle, marginTop: '8px' }}>Creates a new family record from this request.</p>
            )}
          </li>
        );
      })}
    </ul>
  );
};

export default RegistrationRequestsPanel;
