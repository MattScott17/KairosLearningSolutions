import { useEffect, useState } from 'react';
import { textSize } from '../../styles/scale';
import Button from '../ui/Button';
import EmptyState from '../ui/EmptyState';
import Notice from '../ui/Notice';
import CollapsibleCard from '../ui/CollapsibleCard';
import useAdminLayout from './useAdminLayout';
import { getDeletedEntries, restoreTimeEntry } from '../../services/timeEntriesService';
import { errorText } from '../../services/callableErrors';
import { workTypeLabel } from '@shared/lists.mjs';
import { dayText, timeText } from '@shared/format.mjs';
import { colors } from '@shared/colors.mjs';

const DeletedList = ({ user, timezone, entries, onRestored, onSuccess }) => {
  const { btnSize } = useAdminLayout();
  const [rows, setRows] = useState(null);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  useEffect(() => {
    let mounted = true;
    getDeletedEntries()
      .then((list) => { if (mounted) setRows(list); })
      .catch(() => { if (mounted) setError('The deleted entries could not be loaded. Close this and open it again.'); });
    return () => { mounted = false; };
  }, [entries]); // again after a delete or an undo

  const putBack = async ({ id, entry }) => {
    setBusyId(id);
    setError('');
    try {
      await restoreTimeEntry(id, user);
      setRows((prev) => prev.filter((row) => row.id !== id));
      onSuccess(`${entry.employeeName}'s time entry is back.`);
      await onRestored();
    } catch (err) {
      setError(errorText(err, 'That entry could not be put back.'));
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {error && <Notice tone="error">{error}</Notice>}
      {!rows && !error && <p role="status" style={{ color: colors.textMuted, margin: 0 }}>Loading…</p>}
      {rows?.length === 0 && <EmptyState title="Nothing has been deleted." />}
      {rows?.map(({ id, entry, deletedBy, reason, deletedAt }) => (
        <div key={id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap', padding: '10px 0', borderBottom: `1px solid ${colors.page}` }}>
          <div style={{ fontSize: textSize.body, color: colors.text, minWidth: 0, overflowWrap: 'anywhere' }}>
            <strong>{entry.employeeName}</strong>, {workTypeLabel(entry.type)}{entry.studentName && ` with ${entry.studentName}`}, {dayText(entry.clockIn, timezone)}, {timeText(entry.clockIn, timezone)}{entry.clockOut && ` to ${timeText(entry.clockOut, timezone)}`}
            <div style={{ fontSize: textSize.note, color: colors.textSoft, marginTop: '2px' }}>
              Deleted by {deletedBy} on {dayText(deletedAt, timezone)}: {reason}
            </div>
          </div>
          <Button variant="secondary" size={btnSize} disabled={busyId !== null} onClick={() => putBack({ id, entry })} aria-label={`Put back entry for ${entry.employeeName} on ${dayText(entry.clockIn, timezone)}`}>
            {busyId === id ? 'Putting back…' : 'Put Back'}
          </Button>
        </div>
      ))}
    </div>
  );
};

// Admin > Hours: the time entries owners deleted, newest first.
const DeletedEntries = (props) => (
  <CollapsibleCard title="Deleted Entries">{() => <DeletedList {...props} />}</CollapsibleCard>
);

export default DeletedEntries;
