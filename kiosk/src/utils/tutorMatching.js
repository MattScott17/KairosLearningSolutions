import { GRADE_LEVELS } from '../../functions/shared/lists.mjs';

// Blank or non-canonical grade values (freeform Student Grade text that
// isn't an exact GRADE_LEVELS entry) must not silently exclude or
// falsely include a tutor — GRADE_LEVELS.indexOf returns -1 for both, and
// a -1 comparison against a real range is meaningless either way. Treat
// "we don't know the grade" as neutral: the tutor isn't ruled out by grade.
const gradeMatches = (studentGrade, gradeMin, gradeMax) => {
  const gradeIdx = GRADE_LEVELS.indexOf(studentGrade);
  if (gradeIdx === -1) return true;
  return GRADE_LEVELS.indexOf(gradeMin) <= gradeIdx && gradeIdx <= GRADE_LEVELS.indexOf(gradeMax);
};

/**
 * Does this tutor match a subject / grade / day+hour? Shared by Client
 * Intake's "Find a Tutor" panel and its "Mark Scheduled" tutor picker so
 * both features agree on what "matches" means.
 *
 * - subject: only excludes if provided AND the tutor teaches no matching row.
 * - gradeLevel: neutral (doesn't exclude) unless it's an exact GRADE_LEVELS
 *   entry that falls outside every matching subject row's range.
 * - day/hour: only checked if both are provided; otherwise neutral.
 *
 * Returns { subjectMatch, gradeMatch, timeMatch, isMatch } — isMatch is
 * true only when every provided criterion is satisfied.
 */
export const matchesTutor = ({ availability, subject, gradeLevel, day, hour }) => {
  const subjectRows = subject
    ? (availability?.subjects || []).filter((row) => row.subject === subject)
    : (availability?.subjects || []);

  const subjectMatch = !subject || subjectRows.length > 0;
  const gradeMatch = !subject || subjectRows.length === 0
    ? true
    : subjectRows.some((row) => gradeMatches(gradeLevel, row.gradeMin, row.gradeMax));
  const timeMatch = !day || hour == null
    ? true
    : (availability?.weeklyAvailability?.[day] || []).includes(hour);

  return {
    subjectMatch,
    gradeMatch,
    timeMatch,
    isMatch: subjectMatch && gradeMatch && timeMatch
  };
};
