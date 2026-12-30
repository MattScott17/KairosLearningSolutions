// Every color the kiosk uses: screens, emails, PDFs and the calendar. The same
// names are CSS variables in src/index.css; test/theme.test.js keeps the two
// equal and checks that text colors are readable.
export const colors = {
  brand: '#4e6b35',
  brandDark: '#3d5429',
  brandLight: '#8fbc3f', // on dark green only
  brandTint: '#f0f5e8',
  brandBorder: '#d9e4cc',

  text: '#111827',
  textBody: '#374151',
  textMuted: '#4b5563',
  textSoft: '#6b7280',
  textFaint: '#9ca3af', // crossed out or decorative only

  white: '#ffffff',
  panel: '#f9fafb',
  page: '#f3f4f6',
  line: '#e5e7eb',
  border: '#d1d5db',

  danger: '#b91c1c',
  dangerTint: '#fef2f2',
  dangerBorder: '#fecaca',
  success: '#166534',
  successTint: '#f0fdf4',
  successBorder: '#bbf7d0',
  warning: '#92400e',
  warningTint: '#fffbeb',
  warningBorder: '#fde68a',
  info: '#1d4ed8',
  infoTint: '#eff6ff',
  infoBorder: '#bfdbfe',
  accent: '#7c3aed'
};

// Saved on each calendar event, so changing one leaves old events as they were.
export const EVENT_COLORS = {
  green: colors.brand,
  blue: '#2563eb',
  purple: '#7c3aed',
  orange: '#d97706',
  red: '#dc2626'
};
export const EVENT_TYPE_COLORS = { session: EVENT_COLORS.green, tour: EVENT_COLORS.blue, freeform: EVENT_COLORS.purple };
