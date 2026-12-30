import { dayText, hoursText, periodText, timeText } from '@shared/format.mjs';
import { formatUsd, toInputString } from '@shared/money.mjs';
import { emailFacts, emailTable, emailWarning, escapeHtml } from '@shared/email-layout.mjs';
import { colors } from '@shared/colors.mjs';
import { emailReport, startPdf, toCsv } from './reports';

// The weekly customer billing report: a spreadsheet, a PDF and an email.
// `bill` is a tutoringBill() plus the `week` it covers and the business `zone`.

export const billFileName = (bill, extension) => `customer-billing-${bill.week.id}.${extension}`;
const weekText = (bill) => periodText(bill.week, 'MM/dd/yyyy');

// A student with no rate must never read as a real $0.00 bill, since these
// get forwarded to parents.
const amountText = (student, session) => (student.rateCents === null ? '-' : formatUsd(session.cents));

export const billingReportCsv = (bill) => toCsv([
  ['Student Name', 'Parent Email', 'Date', 'Time', 'Tutor', 'Hours', 'Rate', 'Amount', 'Rate Configured', 'Notes'],
  ...bill.students.flatMap((student) => student.sessions.map((session) => [
    student.name,
    student.parentEmail || '',
    dayText(session.at, bill.zone),
    timeText(session.at, bill.zone),
    session.tutor,
    hoursText(session.hours),
    toInputString(student.rateCents ?? 0),
    toInputString(session.cents),
    student.rateCents === null ? 'NO' : 'yes',
    session.notes || ''
  ]))
]);

const billingReportPdf = async (bill, centerInfo) => {
  const { doc, table, room } = await startPdf('Weekly Tutoring Summary', weekText(bill));
  if (centerInfo?.name) {
    doc.setFontSize(10);
    doc.text(centerInfo.name, 14, 34);
  }

  let y = 45;
  doc.setFillColor(colors.page);
  doc.rect(14, y, 182, 25, 'F');
  doc.setFontSize(14);
  doc.setFont(undefined, 'bold');
  doc.text('Summary', 18, y + 8);
  doc.setFontSize(11);
  doc.setFont(undefined, 'normal');
  doc.text(`Total Students: ${bill.students.length}`, 18, y + 15);
  doc.text(`Total Hours: ${hoursText(bill.hours)}`, 18, y + 22);
  doc.text(`Total Billing: ${formatUsd(bill.cents)}`, 100, y + 15);
  y += 35;

  bill.students.forEach((student) => {
    y = room(y);
    doc.setFillColor(colors.brand);
    doc.setTextColor(colors.white);
    doc.rect(14, y, 182, 10, 'F');
    doc.setFontSize(12);
    doc.setFont(undefined, 'bold');
    doc.text(student.name, 18, y + 7);
    y += 15;

    doc.setTextColor(colors.text);
    doc.setFontSize(10);
    doc.setFont(undefined, 'normal');
    doc.text(`Total Hours: ${hoursText(student.hours)}`, 18, y);
    if (student.rateCents === null) {
      doc.setTextColor(colors.danger);
      doc.text('Rate: NOT SET - not billed', 80, y);
      doc.setTextColor(colors.text);
    } else {
      doc.text(`Rate: ${formatUsd(student.rateCents)}/hour`, 80, y);
      doc.text(`Total: ${formatUsd(student.cents)}`, 140, y);
    }
    y = table(y + 8, ['Date', 'Time', 'Tutor', 'Hours', 'Amount', 'Notes'], student.sessions.map((session) => [
      dayText(session.at, bill.zone),
      timeText(session.at, bill.zone),
      session.tutor,
      hoursText(session.hours),
      amountText(student, session),
      session.notes || '-'
    ]), 9);
  });
  return doc;
};

export const downloadBillingReportPdf = async (bill, centerInfo) => {
  (await billingReportPdf(bill, centerInfo)).save(billFileName(bill, 'pdf'));
};

const studentHtml = (bill, student) => `
  <div style="margin: 20px 0; padding: 16px; border: 1px solid ${colors.line}; border-radius: 6px;">
    <h3 style="margin: 0 0 8px;">${escapeHtml(student.name)}</h3>
    ${student.rateCents === null
      ? emailWarning(['No billing rate is set for this student, so these hours were not billed. Set a rate before forwarding this to parents.'])
      : ''}
    ${emailFacts([
      ['Total Hours', hoursText(student.hours)],
      ...(student.rateCents === null ? [] : [
        ['Rate', `${formatUsd(student.rateCents)}/hour`],
        ['Total Amount', formatUsd(student.cents)]
      ]),
      ...(student.parentEmail ? [['Parent Email', student.parentEmail]] : [])
    ])}
    ${emailTable(['Date', 'Tutor', 'Hours', 'Amount', 'Notes'], student.sessions.map((session) => [
      `${dayText(session.at, bill.zone)} ${timeText(session.at, bill.zone)}`,
      session.tutor,
      hoursText(session.hours),
      amountText(student, session),
      session.notes || '-'
    ]))}
  </div>`;

export const emailBillingReport = async (toEmail, bill, user, centerInfo) => emailReport({
  toEmail,
  user,
  title: 'Customer Billing Report',
  dateRange: weekText(bill),
  bodyHtml: `
    ${emailFacts([
      ['Total Students', bill.students.length],
      ['Total Tutoring Hours', `${hoursText(bill.hours)} hours`],
      ['Total Billing', formatUsd(bill.cents)]
    ])}
    <h2 style="font-size: 18px;">Student Breakdown</h2>
    ${bill.students.map((student) => studentHtml(bill, student)).join('')}
    <p style="color: ${colors.textSoft}; font-size: 14px;">See the attached PDF for the full details. You can forward one student's part to their parents.</p>`,
  doc: await billingReportPdf(bill, centerInfo),
  pdfFilename: billFileName(bill, 'pdf'),
  fromEmail: centerInfo?.fromEmail
});
