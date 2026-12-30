import { hoursText } from '@shared/format.mjs';
import { summarizeByEmployee } from '@shared/payroll.mjs';
import { escapeCsvCell } from './emailUtils';

/**
 * Generate CSV export - summary per employee with auto-logout notices
 */
export const generateCSV = (entries) => [
  ['Employee', 'Tutoring Hours', 'Teaching Hours', 'Admin Hours', 'Total Hours', 'Auto-Logout Notice'],
  ...summarizeByEmployee(entries).map((person) => [
    person.name,
    hoursText(person.tutoringHours),
    hoursText(person.teachingHours),
    hoursText(person.adminHours),
    hoursText(person.totalHours),
    person.needsReview ? 'YES - Needs Review' : 'No'
  ])
].map((row) => row.map(escapeCsvCell).join(',')).join('\n');

/**
 * Download CSV file
 */
export const downloadCSV = (csvContent, filename) => {
  // Prepend a UTF-8 BOM so Excel (which ignores the blob's charset and
  // sniffs the byte stream) doesn't mangle accented/non-Latin characters.
  const blob = new Blob(['﻿' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);

  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};
