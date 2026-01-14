import { format } from 'date-fns';
import jsPDF from 'jspdf';
import 'jspdf-autotable';

/**
 * Generate PDF report for pay period
 */
export const generatePayPeriodPDF = (employeeData, payPeriod) => {
  const doc = new jsPDF();
  const { start, end } = payPeriod;
  const dateRange = `${format(start, 'MM/dd/yyyy')} - ${format(end, 'MM/dd/yyyy')}`;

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

  Object.values(employeeData).forEach(data => {
    totalAllHours += data.totalHours;
    totalTutoringHours += data.tutoringHours;
    totalTeachingHours += data.teachingHours;
  });

  // Summary section
  doc.setFillColor(243, 244, 246); // Gray background
  doc.rect(14, 35, 182, 30, 'F');

  doc.setFontSize(14);
  doc.setFont(undefined, 'bold');
  doc.text('Overall Summary', 18, 43);

  doc.setFontSize(11);
  doc.setFont(undefined, 'normal');
  doc.text(`Total Hours (All Employees): ${totalAllHours.toFixed(2)} hours`, 18, 51);
  doc.text(`Total Tutoring Hours: ${totalTutoringHours.toFixed(2)} hours`, 18, 58);
  doc.text(`Total Teaching Hours: ${totalTeachingHours.toFixed(2)} hours`, 18, 65);

  let yPos = 75;

  // Employee breakdown
  Object.entries(employeeData).forEach(([employeeId, data]) => {
    // Check if we need a new page
    if (yPos > 250) {
      doc.addPage();
      yPos = 20;
    }

    // Employee header
    doc.setFillColor(37, 99, 235); // Blue
    doc.setTextColor(255, 255, 255); // White text
    doc.rect(14, yPos, 182, 10, 'F');

    doc.setFontSize(14);
    doc.setFont(undefined, 'bold');
    doc.text(data.name, 18, yPos + 7);

    yPos += 15;

    // Employee summary
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(10);
    doc.setFont(undefined, 'normal');
    doc.text(`Total Hours: ${data.totalHours.toFixed(2)}`, 18, yPos);
    doc.text(`Tutoring: ${data.tutoringHours.toFixed(2)}`, 80, yPos);
    doc.text(`Teaching: ${data.teachingHours.toFixed(2)}`, 140, yPos);

    yPos += 6;

    if (data.students.size > 0) {
      doc.text(`Students: ${Array.from(data.students).join(', ')}`, 18, yPos);
      yPos += 6;
    }

    yPos += 2;

    // Edits warning if any
    if (data.edits.length > 0) {
      doc.setFillColor(254, 243, 199); // Yellow background
      doc.rect(14, yPos, 182, 8, 'F');
      doc.setTextColor(220, 38, 38); // Red text
      doc.setFont(undefined, 'bold');
      doc.text(`⚠ EDITS MADE (${data.edits.length})`, 18, yPos + 6);
      doc.setTextColor(0, 0, 0);
      doc.setFont(undefined, 'normal');
      yPos += 10;
    }

    // Time entries table
    const tableData = data.entries.map(entry => {
      const clockInDate = new Date(entry.clockIn);
      const clockOutDate = entry.clockOut ? new Date(entry.clockOut) : null;

      return [
        format(clockInDate, 'MM/dd/yyyy'),
        entry.type,
        entry.studentName || 'N/A',
        format(clockInDate, 'h:mm a'),
        clockOutDate ? format(clockOutDate, 'h:mm a') : '-',
        entry.totalHours ? entry.totalHours.toFixed(2) : '0.00'
      ];
    });

    doc.autoTable({
      startY: yPos,
      head: [['Date', 'Type', 'Student', 'Clock In', 'Clock Out', 'Hours']],
      body: tableData,
      theme: 'striped',
      headStyles: { fillColor: [37, 99, 235] },
      margin: { left: 14, right: 14 },
      styles: { fontSize: 9 }
    });

    yPos = doc.lastAutoTable.finalY + 5;

    // Edits table if any
    if (data.edits.length > 0) {
      const editTableData = data.edits.map(edit => [
        edit.entryDate,
        edit.type,
        edit.student,
        edit.editedBy,
        edit.comment,
        format(new Date(edit.timestamp), 'MM/dd h:mm a')
      ]);

      doc.autoTable({
        startY: yPos,
        head: [['Date', 'Type', 'Student', 'Edited By', 'Comment', 'Timestamp']],
        body: editTableData,
        theme: 'grid',
        headStyles: { fillColor: [245, 158, 11] }, // Orange
        bodyStyles: { fillColor: [254, 243, 199] }, // Light yellow
        margin: { left: 14, right: 14 },
        styles: { fontSize: 8 }
      });

      yPos = doc.lastAutoTable.finalY + 10;
    } else {
      yPos += 10;
    }
  });

  return doc;
};

/**
 * Send email via Resend API with PDF attachment
 */
export const sendPayPeriodEmailResend = async (toEmail, employeeData, payPeriod, apiKey) => {
  try {
    const { start, end } = payPeriod;
    const dateRange = `${format(start, 'MM/dd/yyyy')} - ${format(end, 'MM/dd/yyyy')}`;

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
    let totalEdits = 0;

    Object.values(employeeData).forEach(data => {
      totalAllHours += data.totalHours;
      totalTutoringHours += data.tutoringHours;
      totalTeachingHours += data.teachingHours;
      totalEdits += data.edits.length;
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
              background-color: #2563eb;
              color: white;
            }
          </style>
        </head>
        <body>
          <div class="header">
            <h1>Pay Period Report</h1>
            <p>${dateRange}</p>
          </div>

          <div class="summary">
            <h2>Overall Summary</h2>
            <p><strong>Total Hours (All Employees):</strong> ${totalAllHours.toFixed(2)} hours</p>
            <p><strong>Total Tutoring Hours:</strong> ${totalTutoringHours.toFixed(2)} hours</p>
            <p><strong>Total Teaching Hours:</strong> ${totalTeachingHours.toFixed(2)} hours</p>
            ${totalEdits > 0 ? `<p class="warning">⚠ ${totalEdits} total edits made this period</p>` : ''}
          </div>

          <h2>Employee Breakdown</h2>
          ${Object.entries(employeeData)
            .map(
              ([_, data]) => `
            <div class="employee">
              <h3>${data.name}</h3>
              <p><strong>Total Hours:</strong> ${data.totalHours.toFixed(2)}</p>
              <p><strong>Tutoring Hours:</strong> ${data.tutoringHours.toFixed(2)}</p>
              <p><strong>Teaching Hours:</strong> ${data.teachingHours.toFixed(2)}</p>
              ${data.students.size > 0 ? `<p><strong>Students:</strong> ${Array.from(data.students).join(', ')}</p>` : ''}
              ${data.edits.length > 0 ? `<div class="warning">⚠ ${data.edits.length} edits made</div>` : ''}
            </div>
          `
            )
            .join('')}

          <p style="margin-top: 30px; color: #6b7280; font-size: 14px;">
            See attached PDF for complete details including all time entries and edit history.
          </p>
        </body>
      </html>
    `;

    // Send via Resend API
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: 'Time Tracker <onboarding@resend.dev>', // Use your verified domain in production
        to: [toEmail],
        subject: `Pay Period Report: ${dateRange}`,
        html: htmlBody,
        attachments: [
          {
            filename: `pay-period-${format(start, 'yyyy-MM-dd')}.pdf`,
            content: pdfBase64
          }
        ]
      })
    });

    if (!response.ok) {
      const error = await response.json();
      throw new Error(error.message || 'Failed to send email');
    }

    const result = await response.json();
    return result;
  } catch (error) {
    console.error('Error sending email via Resend:', error);
    throw error;
  }
};

/**
 * Download PDF locally
 */
export const downloadPayPeriodPDF = (employeeData, payPeriod) => {
  const pdf = generatePayPeriodPDF(employeeData, payPeriod);
  const filename = `pay-period-${format(payPeriod.start, 'yyyy-MM-dd')}.pdf`;
  pdf.save(filename);
};
