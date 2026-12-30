// The one look every email from the kiosk has: green bar, logo, message, and
// the office's sign-off. Reports leave the sign-off out (`variant: 'lighter'`)
// and use the wider page their tables need.
import { colors } from './colors.mjs';
import { EMAIL_LOGO_URL, OFFICE } from './contact.mjs';

// Names and notes are typed by people; escape them before they go in an email.
export const escapeHtml = (value) => String(value)
  .replace(/&/g, '&amp;')
  .replace(/</g, '&lt;')
  .replace(/>/g, '&gt;')
  .replace(/"/g, '&quot;')
  .replace(/'/g, '&#39;');

export const brandedEmailHtml = ({ bodyHtml, variant = 'full', wide = false, ctaText, ctaUrl }) => {
  const ctaHtml = (ctaText && ctaUrl)
    ? `
      <table role="presentation" cellpadding="0" cellspacing="0" style="margin: 28px 0;">
        <tr>
          <td style="border-radius: 6px; background-color: ${colors.brand};">
            <a href="${ctaUrl}" style="display: inline-block; padding: 12px 28px; font-size: 16px; font-weight: 600; color: ${colors.white}; text-decoration: none; border-radius: 6px;">${ctaText}</a>
          </td>
        </tr>
      </table>
    `
    : '';

  // A closing signature within the message itself — "Best, The Kairos Team"
  // plus contact info — not a separate grey/bordered footer block set apart
  // from the message. Matches the reference marketing email's sign-off
  // style: same white background and body copy as the rest of the message,
  // just visually separated by a thin rule. Each line is its own <p> (not
  // <br />-joined) so the 1.6 line-height applies with real paragraph
  // spacing between them — a single <br/>-joined block came out visually
  // cramped, all four lines packed tight with no breathing room.
  const signOffHtml = variant === 'full'
    ? `
      <div style="margin-top: 32px; padding-top: 24px; border-top: 1px solid ${colors.line};">
        <p style="margin: 0 0 8px;">The ${OFFICE.name} Team</p>
        <p style="margin: 0 0 4px;">${OFFICE.email}</p>
        <p style="margin: 0 0 4px;">${OFFICE.phone}</p>
        <p style="margin: 0;">${OFFICE.address}</p>
      </div>
    `
    : '';

  return `
    <html>
      <head><meta charset="utf-8" /></head>
      <body style="margin: 0; padding: 24px 16px; background-color: ${colors.page}; font-family: Arial, sans-serif; color: ${colors.textBody}; line-height: 1.6;">
        <table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="max-width: ${wide ? 720 : 560}px; margin: 0 auto; background-color: ${colors.white}; border-radius: 8px; overflow: hidden; border: 1px solid ${colors.line};">
          <tr>
            <td style="height: 6px; background-color: ${colors.brand}; font-size: 0; line-height: 0;">&nbsp;</td>
          </tr>
          <tr>
            <td style="padding: 24px 32px 20px; background-color: ${colors.white}; text-align: center;">
              <img src="${EMAIL_LOGO_URL}" alt="${OFFICE.name}" style="height: 40px; width: auto;" />
            </td>
          </tr>
          <tr>
            <td style="padding: 8px 32px 32px;">
              ${bodyHtml}
              ${ctaHtml}
              ${signOffHtml}
            </td>
          </tr>
        </table>
      </body>
    </html>
  `;
};

const cell = `padding: 8px; text-align: left; border-bottom: 1px solid ${colors.line};`;

// `rows` hold finished text; every cell is escaped here.
export const emailTable = (headers, rows) => `
  <table style="width: 100%; border-collapse: collapse; margin: 10px 0; font-size: 14px;">
    <tr>${headers.map((header) => `<th style="${cell} background-color: ${colors.brand}; color: ${colors.white};">${escapeHtml(header)}</th>`).join('')}</tr>
    ${rows.map((row) => `<tr>${row.map((value) => `<td style="${cell}">${escapeHtml(value)}</td>`).join('')}</tr>`).join('')}
  </table>`;

// Lines of "Total Hours: 12.50".
export const emailFacts = (facts) => `
  <div style="background-color: ${colors.page}; padding: 16px; margin: 16px 0; border-radius: 6px;">
    ${facts.map(([label, value]) => `<p style="margin: 0 0 4px;"><strong>${escapeHtml(label)}:</strong> ${escapeHtml(value)}</p>`).join('')}
  </div>`;

export const emailWarning = (lines) => `
  <div style="background-color: ${colors.warningTint}; color: ${colors.warning}; border-left: 4px solid ${colors.warning}; padding: 10px 14px; margin: 12px 0; font-weight: bold;">
    ${lines.map(escapeHtml).join('<br/>')}
  </div>`;
