// One vocabulary for class / enrollment / invoice states, used by every
// screen (and mirrored in the public copy). Internal enum values never reach
// the UI — only these labels do — and status is always conveyed by text, not
// colour alone. `tone` maps to ui/Badge tones.

export const ENROLLMENT_STATUS = {
  active: { label: 'Enrolled', tone: 'success' },
  pending_payment: { label: 'Awaiting registration fee', tone: 'warning' },
  waitlisted: { label: 'On waitlist', tone: 'info' },
  dropped: { label: 'Dropped', tone: 'neutral' }
};

export const CLASS_STATUS = {
  draft: { label: 'Draft', tone: 'neutral' },
  open: { label: 'Open for registration', tone: 'success' },
  closed: { label: 'Closed', tone: 'warning' },
  archived: { label: 'Archived', tone: 'neutral' }
};

export const INVOICE_STATUS = {
  pending: { label: 'Queued', tone: 'neutral' },
  syncing: { label: 'Sending…', tone: 'info' },
  created: { label: 'Created, not emailed yet', tone: 'warning' },
  sent: { label: 'Sent', tone: 'info' },
  paid: { label: 'Paid', tone: 'success' },
  void: { label: 'Void', tone: 'neutral' },
  failed: { label: 'Needs attention', tone: 'danger' }
};

export const INVOICE_KIND = {
  registration: 'Registration fee',
  tuition: 'Tuition'
};

export const WEEKDAYS = [
  { value: 1, short: 'Mon', long: 'Monday' },
  { value: 2, short: 'Tue', long: 'Tuesday' },
  { value: 3, short: 'Wed', long: 'Wednesday' },
  { value: 4, short: 'Thu', long: 'Thursday' },
  { value: 5, short: 'Fri', long: 'Friday' },
  { value: 6, short: 'Sat', long: 'Saturday' },
  { value: 7, short: 'Sun', long: 'Sunday' }
];

// Statuses that count as "needs attention" in the Invoices tab.
export const INVOICE_NEEDS_ATTENTION = ['failed', 'created'];

// Plain-language options for "when to invoice", per price model. Values are
// what the server stores; labels are what staff read.
export const BILLING_TIMING_OPTIONS = {
  flat: [
    { value: 'advance', label: 'When the student enrolls' },
    { value: 'arrears', label: 'After the class ends' }
  ],
  monthly: [
    { value: 'advance', label: 'At the start of each month' },
    { value: 'arrears', label: 'At the end of each month' }
  ],
  per_session: [
    { value: 'advance', label: 'In advance' },
    { value: 'arrears', label: 'After the class' }
  ]
};

export const PER_SESSION_FREQUENCY_OPTIONS = [
  { value: 'per_session', label: 'Each class' },
  { value: 'weekly', label: 'Every week' },
  { value: 'biweekly', label: 'Every two weeks' }
];
