import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase/config';
import { ownerAuthArgs } from './authService';
import { colors } from '@shared/colors.mjs';
import { brandedEmailHtml } from '@shared/email-layout.mjs';
import regularFont from '../../functions/assets/NotoSans-Regular.ttf?url';
import boldFont from '../../functions/assets/NotoSans-Bold.ttf?url';

// Shared by the pay period report and the customer billing report, so both
// PDFs, emails and spreadsheets are made the same way.

const sendReportEmailCallable = httpsCallable(functions, 'sendReportEmail');

// A PDF's built-in fonts turn letters like the "Ł" in "Łukasz" into others, so
// reports carry their own, the same one the signed waivers use.
const FONT = 'NotoSans';
const addFont = async (doc) => {
  const files = [['normal', regularFont], ['bold', boldFont]];
  const loaded = await Promise.all(files.map(async ([style, url]) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Could not load the report font (${response.status}).`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return [style, btoa(binary)];
  }));
  loaded.forEach(([style, data]) => {
    doc.addFileToVFS(`${FONT}-${style}.ttf`, data);
    doc.addFont(`${FONT}-${style}.ttf`, FONT, style);
  });
  doc.setFont(FONT, 'normal');
};

const PAGE_END = 250;
export const PAGE_TOP = 20;

// jsPDF is about 450 KB, so it loads only when a PDF is made.
export const startPdf = async (title, subtitle) => {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable')
  ]);
  const doc = new jsPDF({ compress: true });
  await addFont(doc);
  doc.setFontSize(20);
  doc.setTextColor(colors.brand);
  doc.text(title, 14, 20);
  doc.setFontSize(12);
  doc.setTextColor(colors.text);
  doc.text(subtitle, 14, 28);
  return {
    doc,
    // Draws a table and says where the next thing goes.
    table: (startY, head, body, fontSize = 10) => {
      autoTable(doc, {
        startY,
        head: [head],
        body,
        theme: 'striped',
        headStyles: { fillColor: colors.brand },
        margin: { left: 14, right: 14 },
        styles: { fontSize, font: FONT }
      });
      return doc.lastAutoTable.finalY + 10;
    },
    // Moves to a new page when the next thing would run off this one.
    room: (y, end = PAGE_END) => {
      if (y <= end) return y;
      doc.addPage();
      return PAGE_TOP;
    }
  };
};

export const emailReport = async ({ toEmail, title, dateRange, bodyHtml, doc, pdfFilename, fromEmail, user }) => {
  // Through our server: the email service can't be called from a browser.
  const response = await sendReportEmailCallable({
    toEmail,
    subject: `${title}: ${dateRange}`,
    htmlBody: brandedEmailHtml({
      variant: 'lighter',
      wide: true,
      bodyHtml: `<h1 style="font-size: 22px; margin: 0 0 4px;">${title}</h1><p style="margin: 0;">${dateRange}</p>${bodyHtml}`
    }),
    pdfBase64: doc.output('datauristring').split(',')[1],
    pdfFilename,
    fromEmail,
    ...ownerAuthArgs(user)
  });
  return response.data;
};

// Excel and Sheets run a cell starting with =, +, -, @, tab or return as a
// formula. Names and notes are typed by people, so those get a leading
// apostrophe, which shows them as plain text.
const csvCell = (cell) => {
  const text = String(cell);
  return `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
};
export const toCsv = (rows) => rows.map((row) => row.map(csvCell).join(',')).join('\n');

export const downloadCSV = (csvContent, filename) => {
  // The mark at the start makes Excel read accents correctly.
  const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = filename;
  link.style.visibility = 'hidden';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
};
