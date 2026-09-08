import { format } from 'date-fns';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { getCurrentDeviceId } from './authService';

const sendReportEmailCallable = httpsCallable(functions, 'sendReportEmail');

// Student/tutor names and session notes are free-text and end up
// interpolated into HTML email bodies below; escape them so they can't
// inject markup/attributes.
const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

// A cell starting with =, +, -, @, tab, or CR is treated as a formula by
// Excel/Sheets when the CSV is opened — since student/parent/tutor names
// come from freeform text, an unlucky (or malicious) one could otherwise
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
 * Generate customer billing PDF
 */
export const generateCustomerBillingPDF = (studentBilling, weekRange, centerInfo) => {
  const doc = new jsPDF();
  const { start, end } = weekRange;
  const dateRange = `${format(start, 'MM/dd/yyyy')} - ${format(end, 'MM/dd/yyyy')}`;

  // Title
  doc.setFontSize(20);
  doc.setTextColor(37, 99, 235); // Blue
  doc.text('Weekly Tutoring Summary', 14, 20);

  doc.setFontSize(12);
  doc.setTextColor(0, 0, 0);
  doc.text(dateRange, 14, 28);

  if (centerInfo?.name) {
    doc.setFontSize(10);
    doc.text(centerInfo.name, 14, 34);
  }

  let yPos = 45;

  // Summary section
  let totalHours = 0;
  let totalAmount = 0;

  Object.values(studentBilling).forEach(student => {
    totalHours += student.totalHours;
    totalAmount += student.totalAmount;
  });

  doc.setFillColor(243, 244, 246);
  doc.rect(14, yPos, 182, 25, 'F');

  doc.setFontSize(14);
  doc.setFont(undefined, 'bold');
  doc.text('Summary', 18, yPos + 8);

  doc.setFontSize(11);
  doc.setFont(undefined, 'normal');
  doc.text(`Total Students: ${Object.keys(studentBilling).length}`, 18, yPos + 15);
  doc.text(`Total Hours: ${totalHours.toFixed(2)}`, 18, yPos + 22);
  doc.text(`Total Billing: $${totalAmount.toFixed(2)}`, 100, yPos + 15);

  yPos += 35;

  // Student breakdown
  Object.values(studentBilling).forEach(student => {
    // Check if we need a new page
    if (yPos > 250) {
      doc.addPage();
      yPos = 20;
    }

    // Student header
    doc.setFillColor(37, 99, 235);
    doc.setTextColor(255, 255, 255);
    doc.rect(14, yPos, 182, 10, 'F');

    doc.setFontSize(12);
    doc.setFont(undefined, 'bold');
    doc.text(student.studentName, 18, yPos + 7);

    yPos += 15;

    // Student details
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(10);
    doc.setFont(undefined, 'normal');
    doc.text(`Total Hours: ${student.totalHours.toFixed(2)}`, 18, yPos);
    doc.text(`Rate: $${student.rate.toFixed(2)}/hour`, 80, yPos);
    doc.text(`Total: $${student.totalAmount.toFixed(2)}`, 140, yPos);

    yPos += 8;

    // Sessions table
    const sessionData = student.sessions.map(session => [
      format(new Date(session.date), 'MM/dd/yyyy'),
      format(new Date(session.date), 'h:mm a'),
      session.tutor,
      session.hours.toFixed(2),
      session.notes || '-'
    ]);

    autoTable(doc, {
      startY: yPos,
      head: [['Date', 'Time', 'Tutor', 'Hours', 'Notes']],
      body: sessionData,
      theme: 'striped',
      headStyles: { fillColor: [37, 99, 235] },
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
export const sendCustomerBillingSummaryEmail = async (ownerEmail, studentBilling, weekRange, currentUser, centerInfo) => {
  try {
    const { start, end } = weekRange;
    const dateRange = `${format(start, 'MM/dd/yyyy')} - ${format(end, 'MM/dd/yyyy')}`;

    // Generate PDF
    const pdf = generateCustomerBillingPDF(studentBilling, weekRange, centerInfo);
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

    // Calculate totals
    let totalHours = 0;
    let totalAmount = 0;

    Object.values(studentBilling).forEach(student => {
      totalHours += student.totalHours;
      totalAmount += student.totalAmount;
    });

    // Create HTML email body
    const htmlBody = `
      <html>
        <head>
          <style>
            body {
              font-family: Arial, sans-serif;
              color: #333;
              line-height: 1.6;
            }
            .header {
              background-color: #2563eb;
              color: white;
              padding: 20px;
              border-radius: 5px;
            }
            .summary {
              background-color: #f3f4f6;
              padding: 15px;
              margin: 20px 0;
              border-radius: 5px;
            }
            .student {
              margin: 20px 0;
              padding: 15px;
              border: 1px solid #e5e7eb;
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
              border-bottom: 1px solid #e5e7eb;
            }
            th {
              background-color: #2563eb;
              color: white;
            }
            .total {
              background-color: #dcfce7;
              padding: 10px;
              border-radius: 5px;
              font-weight: bold;
            }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>Weekly Customer Billing Report</h1>
            <p>${dateRange}</p>
          </div>

          <div class="summary">
            <h2>Overall Summary</h2>
            <p><strong>Total Students:</strong> ${Object.keys(studentBilling).length}</p>
            <p><strong>Total Tutoring Hours:</strong> ${totalHours.toFixed(2)} hours</p>
            <p><strong>Total Billing:</strong> $${totalAmount.toFixed(2)}</p>
          </div>

          <h2>Student Breakdown</h2>
          ${Object.values(studentBilling)
            .map(
              (student) => `
            <div class="student">
              <h3>${escapeHtml(student.studentName)}</h3>
              <p><strong>Total Hours:</strong> ${student.totalHours.toFixed(2)}</p>
              <p><strong>Rate:</strong> $${student.rate.toFixed(2)}/hour</p>
              <p class="total">Total Amount: $${student.totalAmount.toFixed(2)}</p>
              ${student.parentEmail ? `<p><strong>Parent Email:</strong> ${escapeHtml(student.parentEmail)}</p>` : ''}

              <table>
                <tr>
                  <th>Date</th>
                  <th>Tutor</th>
                  <th>Hours</th>
                  <th>Notes</th>
                </tr>
                ${student.sessions
                  .map(
                    (session) => `
                  <tr>
                    <td>${format(new Date(session.date), 'MM/dd/yyyy h:mm a')}</td>
                    <td>${escapeHtml(session.tutor)}</td>
                    <td>${session.hours.toFixed(2)}</td>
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

          <p style="margin-top: 30px; color: #6b7280; font-size: 14px;">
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
      pdfFilename: `customer-billing-${format(start, 'yyyy-MM-dd')}.pdf`,
      fromEmail: centerInfo?.fromEmail,
      ownerUserId: currentUser?.role === 'owner' ? currentUser.id : null,
      deviceId: currentUser?.role === 'owner' ? getCurrentDeviceId() : null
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
export const downloadCustomerBillingPDF = (studentBilling, weekRange, centerInfo) => {
  const pdf = generateCustomerBillingPDF(studentBilling, weekRange, centerInfo);
  const filename = `customer-billing-${format(weekRange.start, 'yyyy-MM-dd')}.pdf`;
  pdf.save(filename);
};

/**
 * Generate CSV for customer billing
 */
export const generateCustomerBillingCSV = (studentBilling) => {
  const headers = ['Student Name', 'Parent Email', 'Date', 'Time', 'Tutor', 'Hours', 'Rate', 'Amount', 'Rate Configured', 'Notes'];
  const rows = [headers];

  Object.values(studentBilling).forEach(student => {
    student.sessions.forEach(session => {
      rows.push([
        student.studentName,
        student.parentEmail || '',
        format(new Date(session.date), 'MM/dd/yyyy'),
        format(new Date(session.date), 'h:mm a'),
        session.tutor,
        session.hours.toFixed(2),
        student.rate.toFixed(2),
        (session.hours * student.rate).toFixed(2),
        // Surfaces students who have no billing rate on file at all (vs. one
        // deliberately set to $0) — otherwise their hours can be exported as
        // a silent $0.00 invoice with nothing calling out the missing rate.
        student.rateConfigured === false ? 'NO' : 'yes',
        session.notes || ''
      ]);
    });
  });

  return rows.map(row => row.map(escapeCsvCell).join(',')).join('\n');
};
