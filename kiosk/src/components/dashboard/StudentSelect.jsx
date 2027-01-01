import { textSize, radius } from '../../styles/scale';
import { colors } from '@shared/colors.mjs';
import Button from '../ui/Button';

const StudentRow = ({ student, recent = false, disabled, onSelect }) => (
  <button
    type="button"
    onClick={() => onSelect(student)}
    disabled={disabled}
    style={{
      width: '100%',
      padding: '16px 20px',
      textAlign: 'left',
      backgroundColor: recent ? colors.successTint : 'white',
      border: `1px solid ${recent ? colors.successBorder : colors.line}`,
      borderRadius: radius.card,
      cursor: 'pointer',
      fontSize: textSize.input,
      fontWeight: 500
    }}
  >
    {student.name}
  </button>
);

const StudentSelect = ({ students, recentStudentIds, studentSearch, setStudentSearch, loading, onBack, onSelect, onAddStudent }) => (
<>
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', marginBottom: '16px' }}>
      <Button variant="ghost" onClick={onBack}>
        ← Back
      </Button>
      <Button variant="outline" onClick={() => onAddStudent()}>
        + Add New Student
      </Button>
    </div>
    <h2 style={{
      textAlign: 'center',
      fontSize: textSize.number,
      fontWeight: 700,
      color: colors.text,
      marginBottom: '24px'
    }}>
      Select Student
    </h2>
    <div style={{
      position: 'relative',
      marginBottom: '16px'
    }}>
      <span style={{
        position: 'absolute',
        left: '14px',
        top: '50%',
        transform: 'translateY(-50%)',
        color: colors.textSoft,
        display: 'flex',
        pointerEvents: 'none'
      }}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="11" cy="11" r="7" />
          <line x1="21" y1="21" x2="16.65" y2="16.65" />
        </svg>
      </span>
      <input
        type="text"
        value={studentSearch}
        onChange={(e) => setStudentSearch(e.target.value)}
        placeholder="Search students…"
        aria-label="Search students"
        autoFocus
        style={{
          width: '100%',
          padding: '14px 16px 14px 42px',
          border: `2px solid ${colors.brand}`,
          borderRadius: radius.card,
          fontSize: textSize.heading,
          boxSizing: 'border-box',
          outline: 'none',
          backgroundColor: colors.panel
        }}
      />
    </div>
    {(() => {
      const filtered = students
        .filter(student => student.name.toLowerCase().includes(studentSearch.toLowerCase()));
      const recentSet = new Set(recentStudentIds);
      const recentFiltered = recentStudentIds
        .map(id => filtered.find(s => s.id === id))
        .filter(Boolean);
      const otherFiltered = filtered.filter(s => !recentSet.has(s.id));
      const showRecentLabel = recentFiltered.length > 0 && !studentSearch;
      return (
        // No scroll box of its own: a short one hid most of the list.
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: '8px' }}>
          {showRecentLabel && (
            <div style={{ gridColumn: '1 / -1', fontSize: textSize.small, fontWeight: 600, color: colors.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px', padding: '4px 4px 0' }}>
              Recent
            </div>
          )}
          {recentFiltered.map((student) => (
            <StudentRow key={student.id} student={student} recent={showRecentLabel} disabled={loading} onSelect={onSelect} />
          ))}
          {showRecentLabel && otherFiltered.length > 0 && (
            <div style={{ gridColumn: '1 / -1', fontSize: textSize.small, fontWeight: 600, color: colors.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px', padding: '8px 4px 0' }}>
              All Students
            </div>
          )}
          {otherFiltered.map((student) => (
            <StudentRow key={student.id} student={student} disabled={loading} onSelect={onSelect} />
          ))}
          {filtered.length === 0 && (
            <div style={{ gridColumn: '1 / -1', textAlign: 'center', color: colors.textSoft, padding: '16px', fontSize: textSize.body }}>
              No students match "{studentSearch}"
            </div>
          )}
        </div>
      );
    })()}
</>
);

export default StudentSelect;
