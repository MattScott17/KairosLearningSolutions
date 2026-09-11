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
