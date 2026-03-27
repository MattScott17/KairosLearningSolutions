import { format, addDays } from 'date-fns';

/**
 * Send pay period report email using EmailJS
 *
 * Setup instructions:
 * 1. Create account at https://www.emailjs.com/
 * 2. Create email service (Gmail, Outlook, etc.)
 * 3. Create email template with variables: {{to_email}}, {{subject}}, {{message}}
 * 4. Get your PUBLIC_KEY, SERVICE_ID, and TEMPLATE_ID
 * 5. Update the constants below
 */

const EMAILJS_PUBLIC_KEY = 'YOUR_EMAILJS_PUBLIC_KEY';
const EMAILJS_SERVICE_ID = 'YOUR_SERVICE_ID';
const EMAILJS_TEMPLATE_ID = 'YOUR_TEMPLATE_ID';

/**
 * Generate pay period summary report
 */
export const generatePayPeriodReport = (entries, payPeriod) => {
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
 * Format report as HTML
 */
export const formatReportHTML = (employeeData, payPeriod) => {
  const { start, end } = payPeriod;
  const dateRange = `${format(start, 'MM/dd/yyyy')} - ${format(addDays(end, -1), 'MM/dd/yyyy')}`;

  let totalAllHours = 0;
  let totalTutoringHours = 0;
  let totalTeachingHours = 0;
  let totalAdminHours = 0;

  Object.values(employeeData).forEach(data => {
    totalAllHours += data.totalHours;
    totalTutoringHours += data.tutoringHours;
    totalTeachingHours += data.teachingHours;
    totalAdminHours += data.adminHours;
  });

  let html = `
    <html>
    <head>
      <style>
        body { font-family: Arial, sans-serif; color: #333; }
        h2 { color: #2563eb; }
        h3 { color: #1e40af; margin-top: 20px; }
        table { border-collapse: collapse; width: 100%; margin: 10px 0; }
        th, td { border: 1px solid #ddd; padding: 8px; text-align: left; }
        th { background-color: #2563eb; color: white; }
        .summary { background-color: #f3f4f6; padding: 15px; margin: 15px 0; border-radius: 5px; }
        .edit { background-color: #fef3c7; padding: 10px; margin: 5px 0; border-left: 4px solid #f59e0b; }
        .edit-warning { color: #dc2626; font-weight: bold; }
      </style>
    </head>
    <body>
      <h2>Pay Period Report: ${dateRange}</h2>

      <div class="summary">
        <h3>Overall Summary</h3>
        <p><strong>Total Hours (All Employees):</strong> ${totalAllHours.toFixed(2)} hours</p>
        <p><strong>Total Tutoring Hours:</strong> ${totalTutoringHours.toFixed(2)} hours</p>
        <p><strong>Total Teaching Hours:</strong> ${totalTeachingHours.toFixed(2)} hours</p>
        <p><strong>Total Admin Hours:</strong> ${totalAdminHours.toFixed(2)} hours</p>
      </div>
  `;

  // Employee breakdown - summary only
  Object.entries(employeeData).forEach(([employeeId, data]) => {
    const hasAutoLogout = data.entries.some(e => e.isAutoClockOut);

    html += `
      <h3>${data.name}</h3>
    `;

    if (hasAutoLogout) {
      html += `
        <div class="edit">
          <p class="edit-warning">⚠️ AUTO-LOGOUT: This employee was automatically clocked out after 12 hours or at 11:59 PM and needs review.</p>
        </div>
      `;
    }

    html += `
      <p><strong>Total Hours:</strong> ${data.totalHours.toFixed(2)}</p>
      <p><strong>Tutoring Hours:</strong> ${data.tutoringHours.toFixed(2)}</p>
      <p><strong>Teaching Hours:</strong> ${data.teachingHours.toFixed(2)}</p>
      <p><strong>Admin Hours:</strong> ${data.adminHours.toFixed(2)}</p>
    `;

    if (data.students.size > 0) {
      html += `<p><strong>Students Tutored:</strong> ${Array.from(data.students).join(', ')}</p>`;
    }
  });

  html += `
    </body>
    </html>
  `;

  return html;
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

  return rows.map(row => row.join(',')).join('\n');
};

/**
 * Send email using EmailJS
 */
export const sendPayPeriodEmail = async (ownerEmail, employeeData, payPeriod) => {
  try {
    // Load EmailJS library dynamically
    if (!window.emailjs) {
      const script = document.createElement('script');
      script.src = 'https://cdn.jsdelivr.net/npm/@emailjs/browser@3/dist/email.min.js';
      document.head.appendChild(script);

      await new Promise((resolve) => {
        script.onload = resolve;
      });

      window.emailjs.init(EMAILJS_PUBLIC_KEY);
    }

    const htmlReport = formatReportHTML(employeeData, payPeriod);
    const { start, end } = payPeriod;
    const dateRange = `${format(start, 'MM/dd/yyyy')} - ${format(addDays(end, -1), 'MM/dd/yyyy')}`;

    const templateParams = {
      to_email: ownerEmail,
      subject: `Pay Period Report: ${dateRange}`,
      message: htmlReport
    };

    const response = await window.emailjs.send(
      EMAILJS_SERVICE_ID,
      EMAILJS_TEMPLATE_ID,
      templateParams
    );

    return response;
  } catch (error) {
    console.error('Error sending email:', error);
    throw error;
  }
};

/**
 * Download CSV file
 */
export const downloadCSV = (csvContent, filename) => {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);

  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  link.style.visibility = 'hidden';

  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};
