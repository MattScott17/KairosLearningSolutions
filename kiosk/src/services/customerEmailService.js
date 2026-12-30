import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { ownerAuthArgs } from './authService';
import { escapeHtml, escapeCsvCell, loadPdfLibs } from './emailUtils';
import { EMAIL_LOGO_URL } from '@shared/contact.mjs';
import { dayText, hoursText, periodText, timeText } from '@shared/format.mjs';
import { formatUsd, toInputString } from '@shared/money.mjs';
import { colors } from '@shared/colors.mjs';

const sendReportEmailCallable = httpsCallable(functions, 'sendReportEmail');

// `bill` is a tutoringBill() plus the `week` it covers and the business `zone`.
export const billFileName = (bill, extension) => `customer-billing-${bill.week.id}.${extension}`;
const weekText = (bill) => periodText(bill.week, 'MM/dd/yyyy');

/**
 * Generate customer billing PDF
 */
export const generateCustomerBillingPDF = async (bill, centerInfo) => {
  const { jsPDF, autoTable } = await loadPdfLibs();
  const doc = new jsPDF();
  // Title
  doc.setFontSize(20);
  doc.setTextColor(colors.brand);
  doc.text('Weekly Tutoring Summary', 14, 20);

  doc.setFontSize(12);
  doc.setTextColor(colors.text);
  doc.text(weekText(bill), 14, 28);

  if (centerInfo?.name) {
    doc.setFontSize(10);
    doc.text(centerInfo.name, 14, 34);
  }

  let yPos = 45;

  // Summary section
  doc.setFillColor(colors.page);
  doc.rect(14, yPos, 182, 25, 'F');

  doc.setFontSize(14);
  doc.setFont(undefined, 'bold');
  doc.text('Summary', 18, yPos + 8);

  doc.setFontSize(11);
  doc.setFont(undefined, 'normal');
  doc.text(`Total Students: ${bill.students.length}`, 18, yPos + 15);
  doc.text(`Total Hours: ${hoursText(bill.hours)}`, 18, yPos + 22);
  doc.text(`Total Billing: ${formatUsd(bill.cents)}`, 100, yPos + 15);

  yPos += 35;

  // Student breakdown
  bill.students.forEach(student => {
    // Check if we need a new page
    if (yPos > 250) {
      doc.addPage();
      yPos = 20;
    }

    // Student header
    doc.setFillColor(colors.brand);
    doc.setTextColor(colors.white);
    doc.rect(14, yPos, 182, 10, 'F');

    doc.setFontSize(12);
    doc.setFont(undefined, 'bold');
    doc.text(student.name, 18, yPos + 7);

    yPos += 15;

    // Student details
    doc.setTextColor(colors.text);
    doc.setFontSize(10);
    doc.setFont(undefined, 'normal');
    doc.text(`Total Hours: ${hoursText(student.hours)}`, 18, yPos);
    // A student with no billing rate on file must not read as a plain
    // $0.00 bill — this PDF is what gets forwarded to parents.
    if (student.rateCents === null) {
      doc.setTextColor(colors.danger);
      doc.text('Rate: NOT SET - not billed', 80, yPos);
      doc.setTextColor(colors.text);
    } else {
      doc.text(`Rate: ${formatUsd(student.rateCents)}/hour`, 80, yPos);
      doc.text(`Total: ${formatUsd(student.cents)}`, 140, yPos);
    }

    yPos += 8;

    // Sessions table
    const sessionData = student.sessions.map(session => [
      dayText(session.at, bill.zone),
      timeText(session.at, bill.zone),
      session.tutor,
      hoursText(session.hours),
      student.rateCents === null ? '-' : formatUsd(session.cents),
      session.notes || '-'
    ]);

    autoTable(doc, {
      startY: yPos,
      head: [['Date', 'Time', 'Tutor', 'Hours', 'Amount', 'Notes']],
      body: sessionData,
      theme: 'striped',
      headStyles: { fillColor: colors.brand },
      margin: { left: 14, right: 14 },
      styles: { fontSize: 9 }
    });

    yPos = doc.lastAutoTable.finalY + 10;
  });

  return doc;
};

/**
 * Send customer billing email to admin (summary of all students)
 */
export const sendCustomerBillingSummaryEmail = async (ownerEmail, bill, currentUser, centerInfo) => {
  try {
    const dateRange = weekText(bill);

    // Generate PDF
    const pdf = await generateCustomerBillingPDF(bill, centerInfo);
    const pdfBlob = pdf.output('blob');

    // Convert blob to base64
    const pdfBase64 = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result !== 'string') {
          reject(new Error('Failed to read PDF for email attachment'));
          return;
        }
        resolve(reader.result.split(',')[1]);
      };
      reader.onerror = () => reject(reader.error || new Error('Failed to read PDF for email attachment'));
      reader.onabort = () => reject(new Error('Reading PDF for email attachment was aborted'));
      reader.readAsDataURL(pdfBlob);
    });

    // Create HTML email body
    const htmlBody = `
      <html>
        <head>
          <meta charset="utf-8" />
          <style>
            body {
              font-family: Arial, sans-serif;
              color: ${colors.text};
              line-height: 1.6;
            }
            .logo-header {
              background-color: ${colors.white};
              padding: 16px 20px 8px;
              text-align: center;
            }
            .header {
              background-color: ${colors.brand};
              color: white;
              padding: 20px;
              border-radius: 5px;
              text-align: center;
            }
            .summary {
              background-color: ${colors.page};
              padding: 15px;
              margin: 20px 0;
              border-radius: 5px;
            }
            .student {
              margin: 20px 0;
              padding: 15px;
              border: 1px solid ${colors.line};
              border-radius: 5px;
            }
            table {
              width: 100%;
              border-collapse: collapse;
              margin: 10px 0;
            }
            th, td {
              padding: 8px;
              text-align: left;
              border-bottom: 1px solid ${colors.line};
            }
            th {
              background-color: ${colors.brand};
              color: white;
            }
            .total {
              background-color: ${colors.successTint};
              padding: 10px;
              border-radius: 5px;
              font-weight: bold;
            }
          </style>
        </head>
        <body>
          <div class="logo-header">
            <img src="${EMAIL_LOGO_URL}" alt="Kairos Learning Solutions" style="height: 40px;" />
          </div>
          <div class="header">
            <h1>Weekly Customer Billing Report</h1>
            <p>${dateRange}</p>
          </div>

          <div class="summary">
            <h2>Overall Summary</h2>
            <p><strong>Total Students:</strong> ${bill.students.length}</p>
            <p><strong>Total Tutoring Hours:</strong> ${hoursText(bill.hours)} hours</p>
            <p><strong>Total Billing:</strong> ${formatUsd(bill.cents)}</p>
          </div>

          <h2>Student Breakdown</h2>
          ${bill.students
            .map(
              (student) => `
            <div class="student">
              <h3>${escapeHtml(student.name)}</h3>
              <p><strong>Total Hours:</strong> ${hoursText(student.hours)}</p>
              ${student.rateCents === null
                ? `<p style="color: ${colors.danger}; font-weight: bold;">Warning: no billing rate is set for this student &mdash; these hours were not billed. Set a rate before forwarding this to parents.</p>`
                : `<p><strong>Rate:</strong> ${formatUsd(student.rateCents)}/hour</p>
              <p class="total">Total Amount: ${formatUsd(student.cents)}</p>`}
              ${student.parentEmail ? `<p><strong>Parent Email:</strong> ${escapeHtml(student.parentEmail)}</p>` : ''}

              <table>
                <tr>
                  <th>Date</th>
                  <th>Tutor</th>
                  <th>Hours</th>
                  <th>Amount</th>
                  <th>Notes</th>
                </tr>
                ${student.sessions
                  .map(
                    (session) => `
                  <tr>
                    <td>${dayText(session.at, bill.zone)} ${timeText(session.at, bill.zone)}</td>
                    <td>${escapeHtml(session.tutor)}</td>
                    <td>${hoursText(session.hours)}</td>
                    <td>${student.rateCents === null ? '-' : formatUsd(session.cents)}</td>
                    <td>${session.notes ? escapeHtml(session.notes) : '-'}</td>
                  </tr>
                `
                  )
                  .join('')}
              </table>
            </div>
          `
            )
            .join('')}

          <p style="margin-top: 30px; color: ${colors.textSoft}; font-size: 14px;">
            See attached PDF for complete details. You can forward individual billing to parents.
          </p>
        </body>
      </html>
    `;

    // Send via a Cloud Function: Resend's API doesn't support CORS, so it
    // can never be called directly from the browser.
    const response = await sendReportEmailCallable({
      toEmail: ownerEmail,
      subject: `Customer Billing Report: ${dateRange}`,
      htmlBody,
      pdfBase64,
      pdfFilename: billFileName(bill, 'pdf'),
      fromEmail: centerInfo?.fromEmail,
      ...ownerAuthArgs(currentUser)
    });

    return response.data;
  } catch (error) {
    console.error('Error sending customer billing email:', error);
    throw error;
  }
};

/**
 * Download customer billing PDF
 */
export const downloadCustomerBillingPDF = async (bill, centerInfo) => {
  const pdf = await generateCustomerBillingPDF(bill, centerInfo);
  pdf.save(billFileName(bill, 'pdf'));
};

/**
 * Generate CSV for customer billing
 */
export const generateCustomerBillingCSV = (bill) => {
  const headers = ['Student Name', 'Parent Email', 'Date', 'Time', 'Tutor', 'Hours', 'Rate', 'Amount', 'Rate Configured', 'Notes'];
  const rows = [headers];

  bill.students.forEach(student => {
    student.sessions.forEach(session => {
      rows.push([
        student.name,
        student.parentEmail || '',
        dayText(session.at, bill.zone),
        timeText(session.at, bill.zone),
        session.tutor,
        hoursText(session.hours),
        toInputString(student.rateCents ?? 0),
        toInputString(session.cents),
        // Surfaces students who have no billing rate on file at all (vs. one
        // deliberately set to $0) — otherwise their hours can be exported as
        // a silent $0.00 invoice with nothing calling out the missing rate.
        student.rateCents === null ? 'NO' : 'yes',
        session.notes || ''
      ]);
    });
  });

  return rows.map(row => row.map(escapeCsvCell).join(',')).join('\n');
};
