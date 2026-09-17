import { format, addDays } from 'date-fns';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { ownerAuthArgs } from './authService';
import { escapeHtml } from './emailUtils';

const sendReportEmailCallable = httpsCallable(functions, 'sendReportEmail');

/**
 * Generate PDF report for pay period
 */
export const generatePayPeriodPDF = (employeeData, payPeriod) => {
  const doc = new jsPDF();
  const { start, end } = payPeriod;
  const dateRange = `${format(start, 'MM/dd/yyyy')} - ${format(addDays(end, -1), 'MM/dd/yyyy')}`;

  // Title
  doc.setFontSize(20);
  doc.setTextColor(37, 99, 235); // Blue
  doc.text('Pay Period Report', 14, 20);

  doc.setFontSize(12);
  doc.setTextColor(0, 0, 0);
  doc.text(dateRange, 14, 28);

  // Calculate totals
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

  // Summary section
  doc.setFillColor(243, 244, 246); // Gray background
  doc.rect(14, 35, 182, 37, 'F');

  doc.setFontSize(14);
  doc.setFont(undefined, 'bold');
  doc.text('Overall Summary', 18, 43);

  doc.setFontSize(11);
  doc.setFont(undefined, 'normal');
  doc.text(`Total Hours (All Employees): ${totalAllHours.toFixed(2)} hours`, 18, 51);
  doc.text(`Total Tutoring Hours: ${totalTutoringHours.toFixed(2)} hours`, 18, 58);
  doc.text(`Total Teaching Hours: ${totalTeachingHours.toFixed(2)} hours`, 18, 65);
  doc.text(`Total Admin Hours: ${totalAdminHours.toFixed(2)} hours`, 18, 72);

  let yPos = 82;

  // Auto-logout notices section
  const autoLogoutEmployees = Object.entries(employeeData)
    .filter(([, data]) => data.entries.some(e => e.isAutoClockOut));

  if (autoLogoutEmployees.length > 0) {
    if (yPos > 250) { doc.addPage(); yPos = 20; }

    doc.setFillColor(255, 237, 213); // Orange background
    doc.rect(14, yPos, 182, 8, 'F');
    doc.setTextColor(154, 52, 18); // Dark orange text
    doc.setFont(undefined, 'bold');
    doc.setFontSize(11);
    doc.text(`AUTO-LOGOUT ALERTS (${autoLogoutEmployees.length} employee${autoLogoutEmployees.length > 1 ? 's' : ''})`, 18, yPos + 6);
    doc.setTextColor(0, 0, 0);
    doc.setFont(undefined, 'normal');
    yPos += 12;

    autoLogoutEmployees.forEach(([, data]) => {
      // Without this, a period with enough auto-clocked-out employees runs
      // yPos past the page height and the remaining alerts render off-canvas
      // — silently dropping payroll-relevant review flags from the PDF.
      if (yPos > 270) {
        doc.addPage();
        yPos = 20;
      }
      doc.setFontSize(10);
      doc.text(`• ${data.name} - was auto-clocked out after 12 hours or at 11:59 PM (needs review)`, 18, yPos, { maxWidth: 174 });
      yPos += 6;
    });

    yPos += 8;
  }

  // Employee summary table
  const summaryTableData = Object.entries(employeeData).map(([, data]) => {
    const hasAutoLogout = data.entries.some(e => e.isAutoClockOut);
    return [
      data.name,
      data.tutoringHours.toFixed(2),
      data.teachingHours.toFixed(2),
      data.adminHours.toFixed(2),
      data.totalHours.toFixed(2),
      hasAutoLogout ? 'YES' : 'No'
    ];
  });

  if (yPos > 250) { doc.addPage(); yPos = 20; }

  doc.setFontSize(14);
  doc.setFont(undefined, 'bold');
  doc.text('Employee Hours Summary', 14, yPos);
  yPos += 6;

  autoTable(doc, {
    startY: yPos,
    head: [['Employee', 'Tutoring Hrs', 'Teaching Hrs', 'Admin Hrs', 'Total Hrs', 'Auto-Logout']],
    body: summaryTableData,
    theme: 'striped',
    headStyles: { fillColor: [78, 107, 53] },
    margin: { left: 14, right: 14 },
    styles: { fontSize: 10 }
  });

  yPos = doc.lastAutoTable.finalY + 10;

  return doc;
};

/**
 * Send email via Resend API with PDF attachment
 */
export const sendPayPeriodEmailResend = async (toEmail, employeeData, payPeriod, currentUser) => {
  try {
    const { start, end } = payPeriod;
    const dateRange = `${format(start, 'MM/dd/yyyy')} - ${format(addDays(end, -1), 'MM/dd/yyyy')}`;

    // Generate PDF
    const pdf = generatePayPeriodPDF(employeeData, payPeriod);
    const pdfBlob = pdf.output('blob');

    // Convert blob to base64
    const pdfBase64 = await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => {
        const base64 = reader.result.split(',')[1];
        resolve(base64);
      };
      reader.readAsDataURL(pdfBlob);
    });

    // Calculate summary
    let totalAllHours = 0;
    let totalTutoringHours = 0;
    let totalTeachingHours = 0;
    let totalAdminHours = 0;
    let totalEdits = 0;

    Object.values(employeeData).forEach(data => {
      totalAllHours += data.totalHours;
      totalTutoringHours += data.tutoringHours;
      totalTeachingHours += data.teachingHours;
      totalAdminHours += data.adminHours;
      totalEdits += data.edits.length;
    });

    // Create HTML email body
    const htmlBody = `
      <html>
        <head>
          <meta charset="utf-8" />
          <style>
            body {
              font-family: Arial, sans-serif;
              color: #333;
              line-height: 1.6;
            }
            .logo-header {
              background-color: #ffffff;
              padding: 16px 20px 8px;
              text-align: center;
            }
            .header {
              background-color: #4e6b35;
              color: white;
              padding: 20px;
              border-radius: 5px;
              text-align: center;
            }
            .summary {
              background-color: #f3f4f6;
              padding: 15px;
              margin: 20px 0;
              border-radius: 5px;
            }
            .employee {
              margin: 20px 0;
              padding: 15px;
              border: 1px solid #e5e7eb;
              border-radius: 5px;
            }
            .warning {
              background-color: #fef3c7;
              padding: 10px;
              margin: 10px 0;
              border-left: 4px solid #f59e0b;
              color: #dc2626;
              font-weight: bold;
            }
            table {
              width: 100%;
              border-collapse: collapse;
              margin: 10px 0;
            }
            th, td {
              padding: 8px;
              text-align: left;
              border-bottom: 1px solid #e5e7eb;
            }
            th {
              background-color: #4e6b35;
              color: white;
            }
          </style>
        </head>
        <body>
          <div class="logo-header">
            <img src="https://kairostimetracker.web.app/kairos-logo.png" alt="Kairos Learning Solutions" style="height: 40px;" />
          </div>
          <div class="header">
            <h1>Pay Period Report</h1>
            <p>${dateRange}</p>
          </div>

          <div class="summary">
            <h2>Overall Summary</h2>
            <p><strong>Total Hours (All Employees):</strong> ${totalAllHours.toFixed(2)} hours</p>
            <p><strong>Total Tutoring Hours:</strong> ${totalTutoringHours.toFixed(2)} hours</p>
            <p><strong>Total Teaching Hours:</strong> ${totalTeachingHours.toFixed(2)} hours</p>
            <p><strong>Total Admin Hours:</strong> ${totalAdminHours.toFixed(2)} hours</p>
            ${totalEdits > 0 ? `<p class="warning">⚠ ${totalEdits} total edits made this period</p>` : ''}
          </div>

          ${(() => {
            const autoLogoutList = Object.entries(employeeData)
              .filter(([, data]) => data.entries.some(e => e.isAutoClockOut));
            if (autoLogoutList.length === 0) return '';
            return `
              <div class="warning">
                <strong>AUTO-LOGOUT ALERTS:</strong><br/>
                ${autoLogoutList.map(([, data]) => `${escapeHtml(data.name)} was auto-clocked out after 12 hours or at 11:59 PM and needs review`).join('<br/>')}
              </div>
            `;
          })()}

          <h2>Employee Summary</h2>
          <table>
            <tr>
              <th>Employee</th>
              <th>Tutoring Hours</th>
              <th>Teaching Hours</th>
              <th>Admin Hours</th>
              <th>Total Hours</th>
            </tr>
            ${Object.entries(employeeData)
              .map(([, data]) => `
                <tr>
                  <td>${escapeHtml(data.name)}</td>
                  <td>${data.tutoringHours.toFixed(2)}</td>
                  <td>${data.teachingHours.toFixed(2)}</td>
                  <td>${data.adminHours.toFixed(2)}</td>
                  <td><strong>${data.totalHours.toFixed(2)}</strong></td>
                </tr>
              `).join('')}
          </table>

          <p style="margin-top: 30px; color: #6b7280; font-size: 14px;">
            See attached PDF for complete summary.
          </p>
        </body>
      </html>
    `;

    // Send via a Cloud Function: Resend's API doesn't support CORS, so it
    // can never be called directly from the browser.
    const response = await sendReportEmailCallable({
      toEmail,
      subject: `Pay Period Report: ${dateRange}`,
      htmlBody,
      pdfBase64,
      pdfFilename: `pay-period-${format(start, 'yyyy-MM-dd')}.pdf`,
      ...ownerAuthArgs(currentUser)
    });

    return response.data;
  } catch (error) {
    console.error('Error sending email via Resend:', error);
    throw error;
  }
};
