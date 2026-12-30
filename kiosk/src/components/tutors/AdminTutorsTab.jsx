import { textSize, radius } from '../../styles/scale';
import { useEffect, useState } from 'react';
import useConfirm from '../../hooks/useConfirm';
import TutorAvailabilityEditor from './TutorAvailabilityEditor';
import { cardStyle } from '../../styles/common';
import { colors } from '@shared/colors.mjs';
import Button from '../ui/Button';

/**
 * Owner-only view of every active tutor's availability and subjects, so an
 * owner can answer "who's free Tuesday at 4pm for 5th grade math?" during a
 * customer call. allAccounts is passed down from AdminPanel (already loaded
 * for the Accounts tab) rather than re-fetched here.
 */
const AdminTutorsTab = ({ allAccounts, user, dirtyRef }) => {
  const confirm = useConfirm();
  const [expandedTutorId, setExpandedTutorId] = useState(null);
  const [editingTutorId, setEditingTutorId] = useState(null);
  // Which tutor's editor (if any) currently has unsaved edits — set via
  // TutorAvailabilityEditor's onDirtyChange below. Only one tutor's editor
  // is ever mounted in edit mode at a time, but View/Edit clicks on OTHER
  // rows would unmount it to show a different tutor, silently discarding
  // whatever wasn't saved — this is what lets those clicks warn first.
  const [dirtyTutorId, setDirtyTutorId] = useState(null);
  // Bumped to remount the editor (reloading saved data) when unsaved edits
  // are discarded via Done Editing — otherwise the read-only view would keep
  // showing the discarded edits as if they were persisted.
  const [editorResetKey, setEditorResetKey] = useState(0);

  // Report unsaved edits to AdminPanel so leaving the Tutors tab (or the
  // admin panel) can warn before the editor unmounts.
  useEffect(() => {
    if (!dirtyRef) return undefined;
    dirtyRef.current = Boolean(dirtyTutorId);
    return () => { dirtyRef.current = false; };
  }, [dirtyRef, dirtyTutorId]);

  const activeTutors = allAccounts.filter((account) => account.isTutor && account.isActive !== false);

  const confirmDiscardIfDirty = async (targetTutorId) => {
    if (dirtyTutorId && dirtyTutorId !== targetTutorId) {
      return confirm({
        title: 'Discard availability changes?',
        message: 'You have unsaved availability changes for another tutor. Discard them?',
        tone: 'discard'
      });
    }
    return true;
  };

  return (
    <div style={{ ...cardStyle }}>
      <h3 style={{ fontSize: textSize.input, fontWeight: 600, marginBottom: '16px' }}>Tutor Availability</h3>
      {activeTutors.length === 0 && (
        <div style={{ color: colors.textSoft, fontSize: textSize.body }}>
          No active tutors yet. Mark an employee as a tutor from the Accounts tab.
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {activeTutors.map((tutor) => {
          const isExpanded = expandedTutorId === tutor.id;
          const isEditing = editingTutorId === tutor.id;
          return (
            <div key={tutor.id} style={{ border: `1px solid ${colors.line}`, borderRadius: radius.box, padding: '14px 16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ fontSize: textSize.body, fontWeight: 600 }}>{tutor.name}</div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <Button
                    variant="secondary" size="sm"
                    onClick={async () => {
                      const nextExpandedId = isExpanded ? null : tutor.id;
                      if (!(await confirmDiscardIfDirty(nextExpandedId))) return;
                      setExpandedTutorId(nextExpandedId);
                      setEditingTutorId(null);
                    }}
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? 'Hide' : 'View'} availability for ${tutor.name}`}
                  >
                    {isExpanded ? 'Hide' : 'View'}
                  </Button>
                  <Button
                    variant="secondary" size="sm"
                    onClick={async () => {
                      if (!(await confirmDiscardIfDirty(tutor.id))) return;
                      if (isEditing && dirtyTutorId === tutor.id) {
                        const discard = await confirm({
                          title: 'Discard availability changes?',
                          message: `You have unsaved availability changes for ${tutor.name}. Discard them?`,
                          tone: 'discard'
                        });
                        if (!discard) return;
                        setEditorResetKey((k) => k + 1);
                      }
                      setEditingTutorId(isEditing ? null : tutor.id);
                      setExpandedTutorId(tutor.id);
                    }}
                  >
                    {isEditing ? 'Done Editing' : 'Edit'}
                  </Button>
                </div>
              </div>
              {isExpanded && (
                <div style={{ marginTop: '14px' }}>
                  <TutorAvailabilityEditor
                    key={editorResetKey}
                    employeeId={tutor.id}
                    currentUser={user}
                    readOnly={!isEditing}
                    onDirtyChange={(dirty) => setDirtyTutorId((prev) => {
                      if (dirty) return tutor.id;
                      return prev === tutor.id ? null : prev;
                    })}
                  />
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default AdminTutorsTab;
