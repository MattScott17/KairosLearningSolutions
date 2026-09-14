import { useState } from 'react';
import TutorAvailabilityEditor from './TutorAvailabilityEditor';

// Matches AdminPanel.jsx's local cardStyle exactly, so admin tab cards look
// consistent — AdminPanel doesn't export it, so this is kept in sync by hand.
const cardStyle = {
  backgroundColor: 'white',
  borderRadius: '12px',
  padding: '20px',
  boxShadow: '0 1px 3px rgba(0,0,0,0.1)'
};

/**
 * Owner-only view of every active tutor's availability and subjects, so an
 * owner can answer "who's free Tuesday at 4pm for 5th grade math?" during a
 * customer call. allAccounts is passed down from AdminPanel (already loaded
 * for the Accounts tab) rather than re-fetched here.
 */
const AdminTutorsTab = ({ allAccounts, user }) => {
  const [expandedTutorId, setExpandedTutorId] = useState(null);
  const [editingTutorId, setEditingTutorId] = useState(null);
  // Which tutor's editor (if any) currently has unsaved edits — set via
  // TutorAvailabilityEditor's onDirtyChange below. Only one tutor's editor
  // is ever mounted in edit mode at a time, but View/Edit clicks on OTHER
  // rows would unmount it to show a different tutor, silently discarding
  // whatever wasn't saved — this is what lets those clicks warn first.
  const [dirtyTutorId, setDirtyTutorId] = useState(null);

  const activeTutors = allAccounts.filter((account) => account.isTutor && account.isActive !== false);

  const confirmDiscardIfDirty = (targetTutorId) => {
    if (dirtyTutorId && dirtyTutorId !== targetTutorId) {
      return window.confirm('You have unsaved availability changes for another tutor. Discard them?');
    }
    return true;
  };

  return (
    <div style={{ ...cardStyle }}>
      <h3 style={{ fontSize: '16px', fontWeight: 600, marginBottom: '16px' }}>Tutor Availability</h3>
      {activeTutors.length === 0 && (
        <div style={{ color: '#6b7280', fontSize: '14px' }}>
          No active tutors yet. Mark an employee as a tutor from the Accounts tab.
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {activeTutors.map((tutor) => {
          const isExpanded = expandedTutorId === tutor.id;
          const isEditing = editingTutorId === tutor.id;
          return (
            <div key={tutor.id} style={{ border: '1px solid #e5e7eb', borderRadius: '10px', padding: '14px 16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <div style={{ fontSize: '14px', fontWeight: 600 }}>{tutor.name}</div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button
                    onClick={() => {
                      const nextExpandedId = isExpanded ? null : tutor.id;
                      if (!confirmDiscardIfDirty(nextExpandedId)) return;
                      setExpandedTutorId(nextExpandedId);
                      setEditingTutorId(null);
                    }}
                    aria-expanded={isExpanded}
                    aria-label={`${isExpanded ? 'Hide' : 'View'} availability for ${tutor.name}`}
                    style={{
                      padding: '6px 12px', borderRadius: '6px', fontSize: '13px', fontWeight: 500,
                      cursor: 'pointer', border: '1px solid #d1d5db', backgroundColor: '#f9fafb', color: '#374151'
                    }}
                  >
                    {isExpanded ? 'Hide' : 'View'}
                  </button>
                  <button
                    onClick={() => {
                      if (!confirmDiscardIfDirty(tutor.id)) return;
                      setEditingTutorId(isEditing ? null : tutor.id);
                      setExpandedTutorId(tutor.id);
                    }}
                    style={{
                      padding: '6px 12px', borderRadius: '6px', fontSize: '13px', fontWeight: 500,
                      cursor: 'pointer', border: '1px solid #bfdbfe', backgroundColor: '#eff6ff', color: '#2563eb'
                    }}
                  >
                    {isEditing ? 'Done Editing' : 'Edit'}
                  </button>
                </div>
              </div>
              {isExpanded && (
                <div style={{ marginTop: '14px' }}>
                  <TutorAvailabilityEditor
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
