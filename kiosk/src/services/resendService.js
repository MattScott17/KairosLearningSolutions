import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { ownerAuthArgs } from './authService';
import { AUTO_CLOCK_OUT_RULE } from '@shared/hours.mjs';
import { hoursText, periodText } from '@shared/format.mjs';
import { summarizeByEmployee, summarizeHours } from '@shared/payroll.mjs';
import { escapeHtml, loadPdfLibs } from './emailUtils';
import { EMAIL_LOGO_URL } from '@shared/contact.mjs';

const sendReportEmailCallable = httpsCallable(functions, 'sendReportEmail');

/**
 * Generate PDF report for pay period
 */
export const generatePayPeriodPDF = async (entries, payPeriod) => {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF();
  const dateRange = periodText(payPeriod, 'MM/dd/yyyy');
  const people = summarizeByEmployee(entries);
  const totals = summarizeHours(entries);

  // Title
  doc.setFontSize(20);
  doc.setTextColor(78, 107, 53); // Brand green
  doc.text('Pay Period Report', 14, 20);

  doc.setFontSize(12);
  doc.setTextColor(0, 0, 0);
  doc.text(dateRange, 14, 28);

  // Summary section
  doc.setFillColor(243, 244, 246); // Gray background
  doc.rect(14, 35, 182, 37, 'F');

  doc.setFontSize(14);
  doc.setFont(undefined, 'bold');
  doc.text('Overall Summary', 18, 43);

  doc.setFontSize(11);
  doc.setFont(undefined, 'normal');
  doc.text(`Total Hours (All Employees): ${hoursText(totals.totalHours)} hours`, 18, 51);
  doc.text(`Total Tutoring Hours: ${hoursText(totals.tutoringHours)} hours`, 18, 58);
  doc.text(`Total Teaching Hours: ${hoursText(totals.teachingHours)} hours`, 18, 65);
  doc.text(`Total Admin Hours: ${hoursText(totals.adminHours)} hours`, 18, 72);

  let yPos = 82;

  // Auto-logout notices section
  const autoLogoutEmployees = people.filter((person) => person.needsReview);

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

    autoLogoutEmployees.forEach((data) => {
      // Without this, a period with enough auto-clocked-out employees runs
      // yPos past the page height and the remaining alerts render off-canvas
      // — silently dropping payroll-relevant review flags from the PDF.
      if (yPos > 270) {
        doc.addPage();
        yPos = 20;
      }
      doc.setFontSize(10);
      doc.text(`• ${data.name} - was auto-clocked out ${AUTO_CLOCK_OUT_RULE} (needs review)`, 18, yPos, { maxWidth: 174 });
      yPos += 6;
    });

    yPos += 8;
  }

  // Employee summary table
  const summaryTableData = people.map((person) => [
    person.name,
    hoursText(person.tutoringHours),
    hoursText(person.teachingHours),
    hoursText(person.adminHours),
    hoursText(person.totalHours),
    person.needsReview ? 'YES' : 'No'
  ]);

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
export const sendPayPeriodEmailResend = async (toEmail, entries, payPeriod, currentUser) => {
  try {
    const dateRange = periodText(payPeriod, 'MM/dd/yyyy');

    // Generate PDF
    const pdf = await generatePayPeriodPDF(entries, payPeriod);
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

    const people = summarizeByEmployee(entries);
    const totals = summarizeHours(entries);
    const totalEdits = people.reduce((sum, person) => sum + person.editCount, 0);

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
            <img src="${EMAIL_LOGO_URL}" alt="Kairos Learning Solutions" style="height: 40px;" />
          </div>
          <div class="header">
            <h1>Pay Period Report</h1>
            <p>${dateRange}</p>
          </div>

          <div class="summary">
            <h2>Overall Summary</h2>
            <p><strong>Total Hours (All Employees):</strong> ${hoursText(totals.totalHours)} hours</p>
            <p><strong>Total Tutoring Hours:</strong> ${hoursText(totals.tutoringHours)} hours</p>
            <p><strong>Total Teaching Hours:</strong> ${hoursText(totals.teachingHours)} hours</p>
            <p><strong>Total Admin Hours:</strong> ${hoursText(totals.adminHours)} hours</p>
            ${totalEdits > 0 ? `<p class="warning">⚠ ${totalEdits} total edits made this period</p>` : ''}
          </div>

          ${(() => {
            const autoLogoutList = people.filter((person) => person.needsReview);
            if (autoLogoutList.length === 0) return '';
            return `
              <div class="warning">
                <strong>AUTO-LOGOUT ALERTS:</strong><br/>
                ${autoLogoutList.map((data) => `${escapeHtml(data.name)} was auto-clocked out ${AUTO_CLOCK_OUT_RULE} and needs review`).join('<br/>')}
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
            ${people
              .map((data) => `
                <tr>
                  <td>${escapeHtml(data.name)}</td>
                  <td>${hoursText(data.tutoringHours)}</td>
                  <td>${hoursText(data.teachingHours)}</td>
                  <td>${hoursText(data.adminHours)}</td>
                  <td><strong>${hoursText(data.totalHours)}</strong></td>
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
      pdfFilename: `pay-period-${payPeriod.id}.pdf`,
      ...ownerAuthArgs(currentUser)
    });

    return response.data;
  } catch (error) {
    console.error('Error sending email via Resend:', error);
    throw error;
  }
};
