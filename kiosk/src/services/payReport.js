import { AUTO_CLOCK_OUT_RULE } from '@shared/hours.mjs';
import { hoursText, periodText } from '@shared/format.mjs';
import { summarizeByEmployee, summarizeHours } from '@shared/payroll.mjs';
import { emailFacts, emailTable, emailWarning } from '@shared/email-layout.mjs';
import { colors } from '@shared/colors.mjs';
import { emailReport, startPdf, toCsv } from './reports';

// The pay period report: a spreadsheet, a PDF and an email with the same rows.

const HOUR_FIELDS = ['tutoringHours', 'teachingHours', 'adminHours', 'totalHours'];
const HOUR_HEADERS = ['Tutoring Hours', 'Teaching Hours', 'Admin Hours', 'Total Hours'];
const hoursOf = (person) => HOUR_FIELDS.map((field) => hoursText(person[field]));

const summaryFacts = (entries) => {
  const totals = summarizeHours(entries);
  return [
    ['Total Hours (All Employees)', `${hoursText(totals.totalHours)} hours`],
    ['Total Tutoring Hours', `${hoursText(totals.tutoringHours)} hours`],
    ['Total Teaching Hours', `${hoursText(totals.teachingHours)} hours`],
    ['Total Admin Hours', `${hoursText(totals.adminHours)} hours`]
  ];
};

export const payReportCsv = (entries) => toCsv([
  ['Employee', ...HOUR_HEADERS, 'Auto-Logout Notice'],
  ...summarizeByEmployee(entries).map((person) => [
    person.name, ...hoursOf(person), person.needsReview ? 'YES - Needs Review' : 'No'
  ])
]);

export const payReportPdf = async (entries, payPeriod) => {
  const { doc, table, room } = await startPdf('Pay Period Report', periodText(payPeriod, 'MM/dd/yyyy'));
  const people = summarizeByEmployee(entries);

  doc.setFillColor(colors.page);
  doc.rect(14, 35, 182, 40, 'F');
  doc.setFontSize(14);
  doc.setFont(undefined, 'bold');
  doc.text('Overall Summary', 18, 43);
  doc.setFontSize(11);
  doc.setFont(undefined, 'normal');
  summaryFacts(entries).forEach(([label, value], i) => doc.text(`${label}: ${value}`, 18, 51 + i * 7));

  let y = 85;
  const toReview = people.filter((person) => person.needsReview);
  if (toReview.length > 0) {
    doc.setFillColor(colors.warningTint);
    doc.rect(14, y, 182, 8, 'F');
    doc.setTextColor(colors.warning);
    doc.setFont(undefined, 'bold');
    doc.text(`AUTO-LOGOUT ALERTS (${toReview.length} employee${toReview.length > 1 ? 's' : ''})`, 18, y + 6);
    doc.setTextColor(colors.text);
    doc.setFont(undefined, 'normal');
    y += 14;
    doc.setFontSize(10);
    toReview.forEach((person) => {
      y = room(y, 270);
      doc.text(`• ${person.name} - was auto-clocked out ${AUTO_CLOCK_OUT_RULE} (needs review)`, 18, y, { maxWidth: 174 });
      y += 6;
    });
    y += 8;
  }

  y = room(y);
  doc.setFontSize(14);
  doc.setFont(undefined, 'bold');
  doc.text('Employee Hours Summary', 14, y);
  table(
    y + 6,
    ['Employee', 'Tutoring Hrs', 'Teaching Hrs', 'Admin Hrs', 'Total Hrs', 'Auto-Logout'],
    people.map((person) => [person.name, ...hoursOf(person), person.needsReview ? 'YES' : 'No'])
  );
  return doc;
};

export const emailPayReport = async (toEmail, entries, payPeriod, user) => {
  const people = summarizeByEmployee(entries);
  const edits = people.reduce((sum, person) => sum + person.editCount, 0);
  const toReview = people.filter((person) => person.needsReview);
  return emailReport({
    toEmail,
    user,
    title: 'Pay Period Report',
    dateRange: periodText(payPeriod, 'MM/dd/yyyy'),
    bodyHtml: `
      ${emailFacts(summaryFacts(entries))}
      ${edits > 0 ? emailWarning([`${edits} total edits made this period`]) : ''}
      ${toReview.length > 0 ? emailWarning([
        'AUTO-LOGOUT ALERTS:',
        ...toReview.map((person) => `${person.name} was auto-clocked out ${AUTO_CLOCK_OUT_RULE} and needs review`)
      ]) : ''}
      <h2 style="font-size: 18px;">Employee Summary</h2>
      ${emailTable(['Employee', ...HOUR_HEADERS], people.map((person) => [person.name, ...hoursOf(person)]))}
      <p style="color: ${colors.textSoft}; font-size: 14px;">See the attached PDF for the same summary.</p>`,
    doc: await payReportPdf(entries, payPeriod),
    pdfFilename: `pay-period-${payPeriod.id}.pdf`
  });
};
