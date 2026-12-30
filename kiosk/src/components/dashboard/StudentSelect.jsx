import { colors } from '@shared/colors.mjs';



const StudentSelect = ({ students, recentStudentIds, studentSearch, setStudentSearch, loading, onBack, onSelect, onAddStudent }) => (
<>
    <button
      onClick={onBack}
      style={{
        background: 'none',
        border: 'none',
        color: colors.textMuted,
        fontSize: '14px',
        cursor: 'pointer',
        marginBottom: '16px',
        padding: '0 12px 0 0', minHeight: '44px',
        display: 'flex',
        alignItems: 'center',
        gap: '4px'
      }}
    >
      ← Back
    </button>
    <h2 style={{
      textAlign: 'center',
      fontSize: '24px',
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
        placeholder="Search students..."
        aria-label="Search students"
        autoFocus
        style={{
          width: '100%',
          padding: '14px 16px 14px 42px',
          border: `2px solid ${colors.brand}`,
          borderRadius: '12px',
          fontSize: '17px',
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '300px', overflowY: 'auto' }}>
          {showRecentLabel && (
            <div style={{ fontSize: '12px', fontWeight: 600, color: colors.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px', padding: '4px 4px 0' }}>
              Recent
            </div>
          )}
          {recentFiltered.map((student) => (
            <button
              key={student.id}
              onClick={() => onSelect(student)}
              disabled={loading}
              style={{
                width: '100%',
                padding: '16px 20px',
                textAlign: 'left',
                backgroundColor: showRecentLabel ? colors.successTint : 'white',
                border: showRecentLabel ? `1px solid ${colors.successBorder}` : `1px solid ${colors.line}`,
                borderRadius: '12px',
                cursor: 'pointer',
                fontSize: '16px',
                fontWeight: 500,
                transition: 'all 0.15s'
              }}
            >
              {student.name}
            </button>
          ))}
          {showRecentLabel && otherFiltered.length > 0 && (
            <div style={{ fontSize: '12px', fontWeight: 600, color: colors.textSoft, textTransform: 'uppercase', letterSpacing: '0.5px', padding: '8px 4px 0' }}>
              All Students
            </div>
          )}
          {otherFiltered.map((student) => (
            <button
              key={student.id}
              onClick={() => onSelect(student)}
              disabled={loading}
              style={{
                width: '100%',
                padding: '16px 20px',
                textAlign: 'left',
                backgroundColor: 'white',
                border: `1px solid ${colors.line}`,
                borderRadius: '12px',
                cursor: 'pointer',
                fontSize: '16px',
                fontWeight: 500,
                transition: 'all 0.15s'
              }}
            >
              {student.name}
            </button>
          ))}
          {filtered.length === 0 && (
            <div style={{ textAlign: 'center', color: colors.textSoft, padding: '16px', fontSize: '14px' }}>
              No students match "{studentSearch}"
            </div>
          )}
        </div>
      );
    })()}
    <div style={{ marginTop: '16px', paddingTop: '16px', borderTop: `1px solid ${colors.line}` }}>
      <button
        // This only renders while currentView is already
        // 'studentSelect' — resetting it to 'clockIn'
        // here (as this used to) meant closing the Add
        // Student modal dropped staff all the way back
        // to the main dashboard mid-flow instead of the
        // student picker they were just on, forcing an
        // extra "Tutoring" click and re-search to find
        // the student they just added.
        onClick={() => onAddStudent()}
        style={{ width: '100%', padding: '12px', background: 'none', border: 'none', color: colors.brand, fontWeight: 500, cursor: 'pointer', fontSize: '15px' }}
      >
        + Add New Student
      </button>
    </div>
</>
);

export default StudentSelect;
