import { textSize, radius } from '../../styles/scale';
import { useState } from 'react';
import Button from '../ui/Button';
import Badge from '../ui/Badge';
import EmptyState from '../ui/EmptyState';
import useConfirm from '../../hooks/useConfirm';
import { archiveStudent, reactivateStudent, renameStudent } from '../../services/studentsService';
import { getWaiverDownloadUrl } from '../../services/waiverService';
import { cardStyle, inputStyle, cardHeaderTitleStyle } from '../../styles/common';
import useAdminLayout from './useAdminLayout';
import FilterChips from './FilterChips';
import InlineEdit from './InlineEdit';
import MoreMenu from './MoreMenu';
import useBusinessZone from '../../hooks/useBusinessZone';
import { dayText } from '@shared/format.mjs';
import { colors } from '@shared/colors.mjs';
import { errorText } from '../../services/callableErrors';

const StudentsTab = ({ user, allStudents, waiverFlags, reloadStudents, onError, onSuccess }) => {
  const zone = useBusinessZone();
  const confirm = useConfirm();
  const { isMobile, btnSize } = useAdminLayout();
  const [downloadingWaiverKey, setDownloadingWaiverKey] = useState(null);
  const [studentFilter, setStudentFilter] = useState('all');
  const [studentSearch, setStudentSearch] = useState('');
  const [editingStudentId, setEditingStudentId] = useState(null);
  const [editingStudentDraft, setEditingStudentDraft] = useState('');

  const startEditing = (student) => {
    setEditingStudentId(student.id);
    setEditingStudentDraft(student.name || '');
  };

  const handleDownloadWaiver = async (studentId, docType) => {
    const key = `${studentId}:${docType}`;
    setDownloadingWaiverKey(key);
    // Open the tab synchronously while the click's user activation is still
    // valid; popup blockers (Safari/iOS especially) reject window.open after
    // an await. 'noopener' can't be passed here because it makes window.open
    // return null, so sever the opener manually instead.
    const win = window.open('', '_blank');
    if (win) win.opener = null;
    try {
      const { url } = await getWaiverDownloadUrl(studentId, docType, user);
      if (win && !win.closed) {
        win.location.href = url;
      } else {
        window.location.assign(url);
      }
    } catch (err) {
      if (win && !win.closed) win.close();
      console.error('Failed to get waiver download link:', err);
      onError(errorText(err, 'Failed to get download link.'));
    } finally {
      setDownloadingWaiverKey(null);
    }
  };

  const handleArchiveStudent = async (studentId, studentName) => {
    if (!(await confirm({
      title: 'Archive student?',
      message: `Archive ${studentName || 'this student'}? They'll be hidden from active pickers until reactivated.`,
      confirmLabel: 'Archive',
      tone: 'danger',
    }))) {
      return;
    }
    try {
      await archiveStudent(studentId, user);
      await reloadStudents();
      onSuccess('Student archived successfully!');
    } catch {
      onError('Failed to archive student');
    }
  };

  const handleReactivateStudent = async (studentId) => {
    try {
      await reactivateStudent(studentId, user);
      await reloadStudents();
      onSuccess('Student reactivated successfully!');
    } catch {
      onError('Failed to reactivate student');
    }
  };

  const handleSaveStudentName = async (studentId) => {
    const [firstName, ...rest] = editingStudentDraft.trim().split(/\s+/);
    const lastName = rest.join(' ');
    if (!firstName || !lastName) {
      onError('Enter both a first and last name');
      return;
    }
    try {
      await renameStudent(studentId, firstName, lastName, user);
      setEditingStudentId(null);
      await reloadStudents();
      onSuccess('Student name updated.');
    } catch (err) {
      onError(errorText(err, 'Failed to update student name'));
    }
  };

  const visibleStudents = allStudents
    .filter((s) => (studentFilter === 'all' ? true : studentFilter === 'active' ? s.isActive : !s.isActive))
    .filter((s) => s.name.toLowerCase().includes(studentSearch.trim().toLowerCase()));

  const waiverItem = (student, docType, label) => {
    const key = `${student.id}:${docType}`;
    const busy = downloadingWaiverKey === key;
    return {
      label: busy ? 'Opening…' : label,
      disabled: busy,
      onClick: () => handleDownloadWaiver(student.id, docType)
    };
  };

  return (
    <div style={{ ...cardStyle }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '8px' }}>
        <h2 style={cardHeaderTitleStyle}>All students</h2>
        <FilterChips label="Filter students" options={['all', 'active', 'archived']} value={studentFilter} onChange={setStudentFilter} />
      </div>
      <input
        type="text"
        value={studentSearch}
        onChange={(e) => setStudentSearch(e.target.value)}
        placeholder="Search students…"
        aria-label="Search students"
        style={{ ...inputStyle, marginBottom: '12px' }}
      />
      <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
        {visibleStudents.map((student) => (
          <div key={student.id} style={{
            display: 'flex', justifyContent: 'space-between', alignItems: isMobile ? 'stretch' : 'center',
            flexDirection: isMobile ? 'column' : 'row', gap: '10px',
            padding: '12px 16px', backgroundColor: colors.panel, borderRadius: radius.box,
            border: `1px solid ${colors.line}`
          }}>
            <div style={{ minWidth: 0, flex: 1 }}>
              {editingStudentId === student.id ? (
                <InlineEdit
                  value={editingStudentDraft}
                  onChange={setEditingStudentDraft}
                  onSave={() => handleSaveStudentName(student.id)}
                  onCancel={() => setEditingStudentId(null)}
                  ariaLabel={`Name for ${student.name}`}
                />
              ) : (
                <div style={{ fontSize: textSize.body, fontWeight: 600 }}>{student.name}</div>
              )}
              <div style={{ fontSize: textSize.small, color: colors.textSoft, display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', marginTop: '2px' }}>
                <span>Added {student.createdAt ? dayText(student.createdAt, zone) : 'N/A'}</span>
                {!student.isActive && <Badge tone="danger">Archived</Badge>}
                {student.hasSignedWaiver && waiverFlags[student.id]?.photoVideoConsent === false && (
                  <Badge tone="danger">📷 No Photo/Video Consent</Badge>
                )}
              </div>
            </div>
            <div style={{
              display: 'flex', gap: '8px', alignItems: 'center', flexShrink: 0,
              width: isMobile ? 'auto' : '210px', justifyContent: isMobile ? 'flex-start' : 'flex-end'
            }}>
              <Button variant="secondary" size={btnSize} onClick={() => startEditing(student)} aria-label={`Rename ${student.name}`}>
                Rename
              </Button>
              <MoreMenu
                size={btnSize}
                ariaLabel={`More actions for ${student.name}`}
                items={[
                  student.hasSignedWaiver && waiverItem(student, 'liability', 'Download Waiver'),
                  student.hasSignedWaiver && waiverItem(student, 'photoConsent', 'Download Photo Consent'),
                  student.isActive
                    ? { label: 'Archive', danger: true, onClick: () => handleArchiveStudent(student.id, student.name) }
                    : { label: 'Reactivate', onClick: () => handleReactivateStudent(student.id) }
                ]}
              />
            </div>
          </div>
        ))}
        {visibleStudents.length === 0 && (
          <EmptyState
            title={studentSearch.trim() ? 'No students match your search.' : `No ${studentFilter !== 'all' ? studentFilter : ''} students found.`}
          />
        )}
      </div>
    </div>
  );
};

export default StudentsTab;
