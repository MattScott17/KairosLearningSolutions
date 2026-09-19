import { Fragment, useState, useEffect, useCallback, useRef } from 'react';
import useConfirm from '../../hooks/useConfirm';
import Button from '../ui/Button';
import Notice from '../ui/Notice';
import { formatHourLabel } from '../../services/roomsService';
import { subscribeToSettings } from '../../services/settingsService';
import { getTutorAvailability, updateTutorAvailability } from '../../services/tutorAvailabilityService';
import { GRADE_LEVELS } from '../../constants/gradeLevels';
import { AVAILABILITY_DAYS as DAYS, AVAILABILITY_HOURS as HOURS } from '../../constants/schedule';

const FULL_DAY_NAMES = {
  mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday'
};

const selectStyle = { padding: '8px 10px', borderRadius: '8px', border: '1px solid #d1d5db', minHeight: '44px', fontSize: '15px' };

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
  const confirm = useConfirm();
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

  // Drag-to-paint: pointer-down on a cell decides paint mode (select vs
  // clear, from that cell's current state), then dragging across other
  // cells applies the same mode. Keyboard activation (click with detail 0)
  // still toggles a single cell.
  const paintRef = useRef(null);

  const setHour = (dayKey, hour, value) => {
    setWeeklyAvailability((prev) => {
      const hours = prev[dayKey] || [];
      if (hours.includes(hour) === value) return prev;
      const nextHours = value
        ? [...hours, hour].sort((a, b) => a - b)
        : hours.filter((h) => h !== hour);
      return { ...prev, [dayKey]: nextHours };
    });
  };

  const handleCellPointerDown = (e, dayKey, hour, isSelected) => {
    // Touch/pen: a tap toggles on click (so a finger that starts scrolling the
    // page doesn't flip a cell); only mouse drag-paints.
    if (readOnly || e.pointerType !== 'mouse' || e.button !== 0) return;
    setSaved(false);
    paintRef.current = { value: !isSelected, last: `${dayKey}-${hour}` };
    setHour(dayKey, hour, !isSelected);
  };

  const handleGridPointerMove = (e) => {
    const paint = paintRef.current;
    if (!paint) return;
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const cell = el && el.closest ? el.closest('[data-avail-cell]') : null;
    if (!cell) return;
    const { day, hour } = cell.dataset;
    const key = `${day}-${hour}`;
    if (key === paint.last) return;
    paint.last = key;
    setHour(day, Number(hour), paint.value);
  };

  const endPaint = () => {
    paintRef.current = null;
  };

  useEffect(() => {
    window.addEventListener('pointerup', endPaint);
    window.addEventListener('pointercancel', endPaint);
    return () => {
      window.removeEventListener('pointerup', endPaint);
      window.removeEventListener('pointercancel', endPaint);
    };
  }, []);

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
        const proceed = await confirm({
          title: 'Overwrite changes?',
          message: "This tutor's availability was changed elsewhere since you opened this page. Saving now will overwrite those changes. Continue anyway?",
          confirmLabel: 'Overwrite'
        });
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
    return <div role="status" style={{ padding: '16px', color: '#6b7280' }}>Loading availability…</div>;
  }

  if (loadError) {
    return (
      <Notice tone="error" onRetry={loadAvailability}>
        Couldn't load availability. Saving now could overwrite an existing schedule, so editing is disabled.
      </Notice>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '24px' }}>
      <div>
        <h3 style={{ fontSize: '15px', fontWeight: 600, marginBottom: '12px' }}>Weekly Availability</h3>
        <div style={{ overflowX: 'auto', paddingBottom: isMobile ? '8px' : 0 }}>
          <div
            onPointerMove={handleGridPointerMove}
            style={{
            display: 'grid',
            gridTemplateColumns: `70px repeat(${DAYS.length}, minmax(48px, 1fr))`,
            gap: '2px',
            minWidth: isMobile ? '560px' : 'auto',
            userSelect: 'none',
            WebkitUserSelect: 'none'
          }}>
            <div />
            {DAYS.map((day) => (
              <div key={day.key} style={{ textAlign: 'center', fontSize: '12px', fontWeight: 600, color: '#374151', padding: '4px 0' }}>
                {day.label}
              </div>
            ))}
            {HOURS.map((hour) => (
              <Fragment key={hour}>
                <div style={{ fontSize: '12px', color: '#6b7280', display: 'flex', alignItems: 'center' }} title={formatHourLabel(hour)}>
                  {formatHourLabel(hour).split(' - ')[0]}
                </div>
                {DAYS.map((day) => {
                  const isSelected = (weeklyAvailability[day.key] || []).includes(hour);
                  return (
                    <button
                      key={`${day.key}-${hour}`}
                      type="button"
                      role="checkbox"
                      aria-checked={isSelected}
                      aria-label={`${FULL_DAY_NAMES[day.key] || day.label} ${formatHourLabel(hour).split(' - ')[0]}`}
                      data-avail-cell=""
                      data-day={day.key}
                      data-hour={hour}
                      disabled={readOnly}
                      onPointerDown={(e) => handleCellPointerDown(e, day.key, hour, isSelected)}
                      onClick={(e) => {
                        // Mouse is handled on pointer-down (so drag can
                        // paint); keyboard (detail 0) and touch/pen taps
                        // toggle here.
                        const pointerType = e.nativeEvent.pointerType;
                        if (e.detail === 0 || pointerType === 'touch' || pointerType === 'pen') {
                          toggleHour(day.key, hour);
                        }
                      }}
                      style={{
                        height: '44px',
                        minWidth: '44px',
                        border: '1px solid #d1d5db',
                        borderRadius: '4px',
                        backgroundColor: isSelected ? '#4e6b35' : '#f9fafb',
                        cursor: readOnly ? 'default' : 'pointer',
                        touchAction: 'manipulation'
                      }}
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
                style={{ ...selectStyle, minWidth: '140px' }}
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
                style={selectStyle}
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
                style={selectStyle}
              >
                {GRADE_LEVELS.map((grade) => (
                  <option key={grade} value={grade}>{grade}</option>
                ))}
              </select>
              {!readOnly && (
                <Button
                  variant="dangerSoft"
                  size="md"
                  onClick={() => removeSubjectRow(index)}
                  aria-label={`Remove ${row.subject || 'subject'} row`}
                >
                  Remove
                </Button>
              )}
            </div>
          ))}
          {!readOnly && (
            <button
              type="button"
              onClick={addSubjectRow}
              style={{
                alignSelf: 'flex-start',
                padding: '10px 18px',
                minHeight: '44px',
                borderRadius: '8px',
                border: '1px dashed #6b7280',
                backgroundColor: 'transparent',
                color: '#4e6b35',
                cursor: 'pointer',
                fontSize: '15px'
              }}
            >
              + Add Subject
            </button>
          )}
          {subjects.length === 0 && readOnly && (
            <div style={{ color: '#6b7280', fontSize: '13px' }}>No subjects set.</div>
          )}
        </div>
      </div>

      {error && (
        <Notice tone="error" onDismiss={() => setError('')}>{error}</Notice>
      )}

      {!readOnly && (
        <button
          type="button"
          onClick={handleSave}
          disabled={saving}
          style={{
            alignSelf: 'flex-start',
            padding: '10px 24px',
            minHeight: '44px',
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
