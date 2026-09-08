import { format } from 'date-fns';

// A cell starting with =, +, -, @, tab, or CR is treated as a formula by
// Excel/Sheets when the CSV is opened — since employee names come from
// freeform account creation, an unlucky (or malicious) name could otherwise
// execute as a formula for whoever opens the export. Prefixing with a
// leading apostrophe forces it to render as literal text.
const escapeCsvCell = (cell) => {
  let value = String(cell);
  if (/^[=+\-@\t\r]/.test(value)) {
    value = `'${value}`;
  }
  return `"${value.replace(/"/g, '""')}"`;
};

/**
 * Generate pay period summary report
 */
export const generatePayPeriodReport = (entries) => {
  // Group entries by employee
  const employeeData = {};

  entries.forEach(entry => {
    if (!employeeData[entry.employeeId]) {
      employeeData[entry.employeeId] = {
        name: entry.employeeName,
        totalHours: 0,
        tutoringHours: 0,
        teachingHours: 0,
        adminHours: 0,
        students: new Set(),
        entries: [],
        edits: []
      };
    }

    const data = employeeData[entry.employeeId];
    data.totalHours += entry.totalHours || 0;

    if (entry.type === 'tutoring') {
      data.tutoringHours += entry.totalHours || 0;
      if (entry.studentName) {
        data.students.add(entry.studentName);
      }
    } else if (entry.type === 'admin') {
      data.adminHours += entry.totalHours || 0;
    } else {
      data.teachingHours += entry.totalHours || 0;
    }

    data.entries.push(entry);

    // Track edits
    if (entry.edits && entry.edits.length > 0) {
      entry.edits.forEach(edit => {
        data.edits.push({
          ...edit,
          entryDate: format(new Date(entry.clockIn), 'MM/dd/yyyy'),
          type: entry.type,
          student: entry.studentName || 'N/A'
        });
      });
    }
  });

  return employeeData;
};

/**
 * Generate CSV export - summary per employee with auto-logout notices
 */
export const generateCSV = (entries) => {
  const headers = ['Employee', 'Tutoring Hours', 'Teaching Hours', 'Admin Hours', 'Total Hours', 'Auto-Logout Notice'];
  const rows = [headers];

  // Group by employee
  const employeeSummary = {};
  entries.forEach(entry => {
    if (!employeeSummary[entry.employeeId]) {
      employeeSummary[entry.employeeId] = {
        name: entry.employeeName,
        tutoringHours: 0,
        teachingHours: 0,
        adminHours: 0,
        totalHours: 0,
        hasUnresolvedAutoLogout: false
      };
    }
    const emp = employeeSummary[entry.employeeId];
    const hours = entry.totalHours || 0;
    emp.totalHours += hours;
    if (entry.type === 'tutoring') {
      emp.tutoringHours += hours;
    } else if (entry.type === 'admin') {
      emp.adminHours += hours;
    } else {
      emp.teachingHours += hours;
    }
    if (entry.isAutoClockOut) {
      emp.hasUnresolvedAutoLogout = true;
    }
  });

  Object.values(employeeSummary).forEach(emp => {
    rows.push([
      emp.name,
      emp.tutoringHours.toFixed(2),
      emp.teachingHours.toFixed(2),
      emp.adminHours.toFixed(2),
      emp.totalHours.toFixed(2),
      emp.hasUnresolvedAutoLogout ? 'YES - Needs Review' : 'No'
    ]);
  });

  return rows.map(row => row.map(escapeCsvCell).join(',')).join('\n');
};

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
