import { Fragment, useState, useEffect, useCallback, useRef } from 'react';
import { formatHourLabel } from '../../services/roomsService';
import { subscribeToSettings } from '../../services/settingsService';
import { getTutorAvailability, updateTutorAvailability } from '../../services/tutorAvailabilityService';
import { GRADE_LEVELS } from '../../constants/gradeLevels';

const DAYS = [
  { key: 'mon', label: 'Mon' },
  { key: 'tue', label: 'Tue' },
  { key: 'wed', label: 'Wed' },
  { key: 'thu', label: 'Thu' },
  { key: 'fri', label: 'Fri' },
  { key: 'sat', label: 'Sat' },
  { key: 'sun', label: 'Sun' }
];

const HOURS = Array.from({ length: 12 }, (_, i) => 8 + i); // 8am - 7pm start times, 8pm end

const emptyWeeklyAvailability = () => (
  DAYS.reduce((acc, { key }) => ({ ...acc, [key]: [] }), {})
);

// A self-contained responsive check rather than relying on the parent
// Dashboard's isMobile/isTablet vars, since this component is also mounted
// (read-only or owner-edit mode) from AdminTutorsTab, which has no such vars.
const useIsMobile = () => {
  const [isMobile, setIsMobile] = useState(typeof window !== 'undefined' && window.innerWidth <= 600);
  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth <= 600);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);
  return isMobile;
};

/**
 * Weekly availability grid + subjects/grade-range editor for one tutor.
 * Used both by a tutor editing their own availability (Dashboard) and by
 * an owner editing on a tutor's behalf (AdminTutorsTab) — employeeId is
 * always explicit, never assumed to be the logged-in user.
 */
const TutorAvailabilityEditor = ({ employeeId, currentUser, readOnly = false, onDirtyChange }) => {
  const isMobile = useIsMobile();
  const [weeklyAvailability, setWeeklyAvailability] = useState(emptyWeeklyAvailability());
  const [subjects, setSubjects] = useState([]);
  const [tutorSubjects, setTutorSubjects] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  // updatedAt as of the last successful load/save, so handleSave can detect
  // whether another session (a second open tab, or an owner editing the
  // same tutor concurrently) has saved over this doc in the meantime,
  // rather than silently clobbering it — same bug class already fixed for
  // customer/employee rates elsewhere in this codebase.
  const [loadedUpdatedAt, setLoadedUpdatedAt] = useState(null);
  // Snapshot of weeklyAvailability/subjects as of the last load/save, used
  // to tell the parent (AdminTutorsTab, when this is mounted in owner-edit
  // mode for one tutor at a time) whether there are unsaved edits before it
  // unmounts this editor to show a different tutor — otherwise switching
  // rows silently discards whatever wasn't saved yet.
  const loadedSnapshotRef = useRef(null);

  const loadAvailability = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const data = await getTutorAvailability(employeeId);
      const loadedWeekly = { ...emptyWeeklyAvailability(), ...data.weeklyAvailability };
      const loadedSubjects = data.subjects || [];
      setWeeklyAvailability(loadedWeekly);
      setSubjects(loadedSubjects);
      setLoadedUpdatedAt(data.updatedAt || null);
      loadedSnapshotRef.current = JSON.stringify({ weeklyAvailability: loadedWeekly, subjects: loadedSubjects });
    } catch (err) {
      // Do NOT fall back to an empty grid here — saving treats
      // weeklyAvailability/subjects as one merged unit, so silently
      // showing "no availability" after a failed read would let Save
      // wipe out a schedule that was never actually loaded.
      console.error('Error loading tutor availability:', err);
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [employeeId]);

  useEffect(() => {
    loadAvailability();
  }, [loadAvailability]);

  // AdminTutorsTab passes a fresh inline function every render, so this
  // can't be a plain dependency without the true-unmount effect below
  // re-firing (and self-clobbering the dirty flag it just set) on every
  // unrelated parent re-render — keep the latest callback in a ref instead
  // and only depend on that ref's identity, which never changes.
  const onDirtyChangeRef = useRef(onDirtyChange);
  useEffect(() => {
    onDirtyChangeRef.current = onDirtyChange;
  }, [onDirtyChange]);

  useEffect(() => {
    if (readOnly || loading) return;
    const isDirty = loadedSnapshotRef.current !== null
      && JSON.stringify({ weeklyAvailability, subjects }) !== loadedSnapshotRef.current;
    onDirtyChangeRef.current?.(isDirty);
  }, [weeklyAvailability, subjects, readOnly, loading]);

  // Genuine unmount only (empty deps) — e.g. the parent switches to a
  // different tutor after this one's edits were saved, or readOnly flips
  // true — must not leave the parent thinking this tutor is still dirty.
  useEffect(() => () => onDirtyChangeRef.current?.(false), []);

  useEffect(() => {
    // subscribeToSettings' onSnapshot fires immediately with the current
    // doc on subscribe, so a separate one-shot getSettings() call here
    // would just be a redundant read of the same document.
    const unsubscribe = subscribeToSettings((settings) => setTutorSubjects(settings.tutorSubjects || []));
    return unsubscribe;
  }, []);

  const toggleHour = (dayKey, hour) => {
    if (readOnly) return;
    setSaved(false);
    setWeeklyAvailability((prev) => {
      const hours = prev[dayKey] || [];
      const nextHours = hours.includes(hour)
        ? hours.filter((h) => h !== hour)
        : [...hours, hour].sort((a, b) => a - b);
      return { ...prev, [dayKey]: nextHours };
    });
  };

  const addSubjectRow = () => {
    if (readOnly) return;
    setSaved(false);
    setSubjects((prev) => [...prev, { subject: tutorSubjects[0] || '', gradeMin: 'K', gradeMax: '12th' }]);
  };

  const updateSubjectRow = (index, field, value) => {
    if (readOnly) return;
    setSaved(false);
    setSubjects((prev) => prev.map((row, i) => (i === index ? { ...row, [field]: value } : row)));
  };

  const removeSubjectRow = (index) => {
    if (readOnly) return;
    setSaved(false);
    setSubjects((prev) => prev.filter((_, i) => i !== index));
  };

  const isGradeRangeValid = (row) => (
    GRADE_LEVELS.indexOf(row.gradeMin) <= GRADE_LEVELS.indexOf(row.gradeMax)
  );

  const handleSave = async () => {
    setError('');
    if (subjects.some((row) => !row.subject || !isGradeRangeValid(row))) {
      setError('Each subject needs a grade range where the starting grade is not after the ending grade.');
      return;
    }

    setSaving(true);
    try {
      // Re-fetch the live doc right before writing and compare its
      // updatedAt to what this editor last loaded/saved. If they differ,
      // someone else's save landed in between — warn before this save
      // overwrites it, instead of silently clobbering their changes.
      const latest = await getTutorAvailability(employeeId);
      if ((latest.updatedAt || null) !== loadedUpdatedAt) {
        const proceed = window.confirm(
          "This tutor's availability was changed elsewhere since you opened this page. Saving now will overwrite those changes. Continue anyway?"
        );
        if (!proceed) {
          setError('Save cancelled. Reload to see the latest changes before saving.');
          return;
        }
      }

      await updateTutorAvailability(employeeId, { weeklyAvailability, subjects }, currentUser);
      // Refresh the dirty-check baseline to what was just written — without
      // this, the editor would still look "dirty" to the parent right after
      // a successful save.
      loadedSnapshotRef.current = JSON.stringify({ weeklyAvailability, subjects });
      onDirtyChange?.(false);
      // Refresh the baseline used for the next staleness check — without
      // this, the next save would always see a "changed" updatedAt (the
      // one this save just wrote) and warn even though nothing else changed.
      try {
        const saved = await getTutorAvailability(employeeId);
        setLoadedUpdatedAt(saved.updatedAt || null);
      } catch (refreshErr) {
        // Non-critical: worst case is an unnecessary confirm on the next
        // save, not data loss, so don't surface this as a save failure.
        console.error('Error refreshing availability updatedAt after save:', refreshErr);
      }
      setSaved(true);
    } catch (err) {
      console.error('Error saving tutor availability:', err);
      setError(err.message || 'Failed to save availability. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return <div style={{ padding: '16px', color: '#6b7280' }}>Loading availability…</div>;
  }

  if (loadError) {
    return (
      <div style={{ padding: '16px', color: '#dc2626' }}>
        Couldn't load availability. Saving now could overwrite an existing schedule, so editing is disabled.{' '}
        <button
          type="button"
          onClick={loadAvailability}
          style={{ background: 'none', border: 'none', color: '#2563eb', cursor: 'pointer', textDecoration: 'underline', padding: 0 }}
        >
          Retry
        </button>
      </div>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div>
        <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '12px' }}>Weekly Availability</h3>
        <div style={{ overflowX: 'auto', paddingBottom: isMobile ? '8px' : 0 }}>
          <div style={{
            display: 'grid',
            gridTemplateColumns: `70px repeat(${DAYS.length}, minmax(48px, 1fr))`,
            gap: '2px',
            minWidth: isMobile ? '560px' : 'auto'
          }}>
            <div />
            {DAYS.map((day) => (
              <div key={day.key} style={{ textAlign: 'center', fontSize: '12px', fontWeight: 600, color: '#374151', padding: '4px 0' }}>
                {day.label}
              </div>
            ))}
            {HOURS.map((hour) => (
              <Fragment key={hour}>
                <div style={{ fontSize: '11px', color: '#6b7280', display: 'flex', alignItems: 'center' }} title={formatHourLabel(hour)}>
                  {formatHourLabel(hour).split(' - ')[0]}
                </div>
                {DAYS.map((day) => {
                  const isSelected = (weeklyAvailability[day.key] || []).includes(hour);
                  return (
                    <button
                      key={`${day.key}-${hour}`}
                      type="button"
                      disabled={readOnly}
                      onClick={() => toggleHour(day.key, hour)}
                      style={{
                        height: '28px',
                        border: '1px solid #e5e7eb',
                        borderRadius: '4px',
                        backgroundColor: isSelected ? '#4e6b35' : '#f9fafb',
                        cursor: readOnly ? 'default' : 'pointer'
                      }}
                      aria-pressed={isSelected}
                      aria-label={`${day.label} ${formatHourLabel(hour)}, ${isSelected ? 'available' : 'not available'}`}
                    />
                  );
                })}
              </Fragment>
            ))}
          </div>
        </div>
      </div>

      <div>
        <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '12px' }}>Subjects & Grade Levels</h3>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {subjects.map((row, index) => (
            <div key={index} style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' }}>
              <select
                value={row.subject}
                disabled={readOnly}
                onChange={(e) => updateSubjectRow(index, 'subject', e.target.value)}
                style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid #d1d5db', minWidth: '140px' }}
              >
                {/* If this row's saved subject was since renamed/removed from
                    the owner-editable list (or settings just hasn't loaded
                    yet), render it as its own option so the dropdown still
                    shows the tutor's real saved value instead of silently
                    falling back to some other subject with no matching option. */}
                {row.subject && !tutorSubjects.includes(row.subject) && (
                  <option value={row.subject}>{row.subject}</option>
                )}
                {tutorSubjects.map((subject) => (
                  <option key={subject} value={subject}>{subject}</option>
                ))}
              </select>
              <select
                value={row.gradeMin}
                disabled={readOnly}
                onChange={(e) => updateSubjectRow(index, 'gradeMin', e.target.value)}
                style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid #d1d5db' }}
              >
                {GRADE_LEVELS.map((grade) => (
                  <option key={grade} value={grade}>{grade}</option>
                ))}
              </select>
              <span style={{ color: '#6b7280', fontSize: '13px' }}>to</span>
              <select
                value={row.gradeMax}
                disabled={readOnly}
                onChange={(e) => updateSubjectRow(index, 'gradeMax', e.target.value)}
                style={{ padding: '6px 8px', borderRadius: '6px', border: '1px solid #d1d5db' }}
              >
                {GRADE_LEVELS.map((grade) => (
                  <option key={grade} value={grade}>{grade}</option>
                ))}
              </select>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => removeSubjectRow(index)}
                  style={{ background: 'none', border: 'none', color: '#dc2626', cursor: 'pointer', fontSize: '13px' }}
                >
                  Remove
                </button>
              )}
            </div>
          ))}
          {!readOnly && (
            <button
              type="button"
              onClick={addSubjectRow}
              style={{
                alignSelf: 'flex-start',
                padding: '6px 14px',
                borderRadius: '6px',
                border: '1px dashed #9ca3af',
                backgroundColor: 'transparent',
                color: '#4e6b35',
                cursor: 'pointer',
                fontSize: '13px'
              }}
            >
              + Add Subject
            </button>
          )}
          {subjects.length === 0 && readOnly && (
            <div style={{ color: '#9ca3af', fontSize: '13px' }}>No subjects set.</div>
          )}
        </div>
      </div>

      {error && (
        <div style={{ color: '#dc2626', fontSize: '13px' }}>{error}</div>
      )}

      {!readOnly && (
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          style={{
            alignSelf: 'flex-start',
            padding: '10px 24px',
            borderRadius: '8px',
            border: 'none',
            backgroundColor: '#4e6b35',
            color: 'white',
            fontWeight: 600,
            cursor: saving ? 'default' : 'pointer',
            opacity: saving ? 0.7 : 1
          }}
        >
          {saving ? 'Saving…' : saved ? 'Saved ✓' : 'Save Availability'}
        </button>
      )}
    </div>
  );
};

export default TutorAvailabilityEditor;
