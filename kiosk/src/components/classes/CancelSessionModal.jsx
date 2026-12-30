import { textSize, radius } from '../../styles/scale';
import { useState } from 'react';
import Modal from '../Modal';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import { cancelClassSession } from '../../services/classesService';
import { getCallableErrorInfo } from '../../services/callableErrors';
import { inputStyle, labelStyle, helpTextStyle } from '../../styles/common';
import { colors } from '@shared/colors.mjs';

const errorTextFor = (err) => {
  const info = getCallableErrorInfo(err);
  const fieldMessages = Object.values(info.fields).map(String);
  return fieldMessages.length > 0 ? fieldMessages.join(' ') : info.message;
};

const CancelSessionBody = ({ onClose, user, classView, onChanged }) => {
  const [date, setDate] = useState('');
  const [busyKey, setBusyKey] = useState(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [latest, setLatest] = useState(null);

  const current = latest && latest.id === classView.id ? latest : classView;
  const cancelledSessions = [...(current.summary?.cancelledSessions || [])].sort((a, b) => a.date.localeCompare(b.date));
  const busy = busyKey !== null;

  const run = async (key, targetDate, cancelled) => {
    if (busy) return;
    setBusyKey(key);
    setError('');
    setNotice('');
    try {
      const previous = cancelledSessions.find((entry) => entry.date === targetDate);
      const updated = await cancelClassSession(classView.id, targetDate, cancelled, user);
      setLatest(updated);
      const fromServer = (updated?.summary?.cancelledSessions || []).find((entry) => entry.date === targetDate);
      const label = (fromServer || previous)?.label;
      const when = label ? `on ${label}` : 'you picked';
      setNotice(cancelled ? `Cancelled the session ${when}.` : `Restored the session ${when}.`);
      if (cancelled) setDate('');
      if (onChanged) onChanged(updated);
    } catch (err) {
      setError(errorTextFor(err));
    } finally {
      setBusyKey(null);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!date) return;
    run('new', date, true);
  };

  const dateErrorId = 'cancel-session-error';
  const hintId = 'cancel-session-hint';

  return (
    <Modal
      isOpen
      onClose={onClose}
      title="Cancel a session"
      size="sm"
      footer={(
        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <Button variant="secondary" size="md" onClick={onClose}>Done</Button>
        </div>
      )}
    >
      <div style={{ fontSize: textSize.body, fontWeight: 600, color: colors.text }}>{current.name}</div>
      {current.summary?.schedule && (
        <div style={{ fontSize: textSize.note, color: colors.textSoft, marginTop: '2px', marginBottom: '16px' }}>
          {current.summary.schedule}
        </div>
      )}

      {error && <Notice tone="error" style={{ marginBottom: '12px' }}><span id={dateErrorId}>{error}</span></Notice>}
      {notice && !error && <Notice tone="success" style={{ marginBottom: '12px' }}>{notice}</Notice>}

      <form onSubmit={handleSubmit}>
        <label htmlFor="cancel-session-date" style={labelStyle}>Session date</label>
        <input
          id="cancel-session-date"
          data-autofocus
          type="date"
          value={date}
          min={current.startDate}
          max={current.endDate}
          onChange={(e) => setDate(e.target.value)}
          aria-describedby={error ? `${hintId} ${dateErrorId}` : hintId}
          aria-invalid={error ? 'true' : undefined}
          style={inputStyle}
        />
        <div id={hintId} style={helpTextStyle}>
          Pick one of this class&apos;s meeting days. Cancelled sessions are never invoiced.
        </div>
        <div style={{ marginTop: '12px' }}>
          <Button type="submit" variant="danger" size="md" disabled={!date || busy}>
            {busyKey === 'new' ? 'Cancelling…' : 'Cancel this session'}
          </Button>
        </div>
      </form>

      <h4 style={{ fontSize: textSize.body, fontWeight: 700, margin: '24px 0 8px', color: colors.text }}>
        Cancelled sessions
      </h4>
      {cancelledSessions.length === 0 ? (
        <div style={{ fontSize: textSize.note, color: colors.textSoft }}>No sessions have been cancelled.</div>
      ) : (
        <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {cancelledSessions.map(({ date: cancelledDate, label }) => (
            <li
              key={cancelledDate}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                padding: '8px 12px',
                backgroundColor: colors.panel,
                border: `1px solid ${colors.line}`,
                borderRadius: radius.box
              }}
            >
              <span style={{ fontSize: textSize.body, fontWeight: 600 }}>{label}</span>
              <Button
                variant="secondary"
                size="md"
                disabled={busy}
                aria-label={`Restore the session on ${label}`}
                onClick={() => run(cancelledDate, cancelledDate, false)}
              >
                {busyKey === cancelledDate ? 'Restoring…' : 'Restore'}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
};

const CancelSessionModal = ({ isOpen, onClose, user, classView, onChanged }) => {
  if (!isOpen || !classView) return null;
  return (
    <CancelSessionBody
      key={classView.id}
      onClose={onClose}
      user={user}
      classView={classView}
      onChanged={onChanged}
    />
  );
};

export default CancelSessionModal;
