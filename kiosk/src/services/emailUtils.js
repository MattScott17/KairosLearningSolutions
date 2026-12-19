// Stable, unhashed URL for the branded-email logo (functions/index.js's
// buildBrandedEmailHtml uses the same file, copied to public/kairos-logo.png
// — see that file's own comment for why it can't be the bundler-hashed
// src/assets/ copy). Shared here so the report-email builders below don't
// each hardcode the same URL string.
//
// KEEP IN SYNC with APP_BASE_URL in functions/index.js — this file is a
// separate client-side package with no import access to that constant, so
// this domain has to be updated by hand if the app ever moves again (it
// already has once: kairostimetracker.web.app -> time-kiosk.vercel.app).
export const EMAIL_LOGO_URL = 'https://time-kiosk.vercel.app/kairos-logo.png';

// Free-text fields (names, notes, reasons) end up interpolated into HTML
// email bodies; escape them so a value can't inject markup/attributes.
export const escapeHtml = (value) => String(value)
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
export const escapeCsvCell = (cell) => {
  let value = String(cell);
  if (/^[=+\-@\t\r]/.test(value)) {
    value = `'${value}`;
  }
  return `"${value.replace(/"/g, '""')}"`;
};

// jsPDF (+ html2canvas/dompurify it pulls in) is ~450 KB — loaded only when a
// PDF is actually generated so it isn't part of the admin panel's initial load.
export const loadPdfLibs = async () => {
  const [{ default: jsPDF }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable')
  ]);
  return { jsPDF, autoTable };
};
