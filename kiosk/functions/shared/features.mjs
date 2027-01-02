// Switches for things that are built but not proven yet.

// The "add a payment method" page parents reach from an email. While this is
// false the kiosk never emails that link by itself. Turn it on once a real card
// has been saved through the page, then deploy the functions and the app.
// Families scheduled in the meantime stay "not asked", so the button in
// Settings can ask all of them at once.
export const CARD_PAGE_READY = false;

// The steps that run by themselves on a family who hasn't signed the waiver:
// reminder emails, then marking the lead lost or canceling a confirmed session.
// Off since 2027-01-01, while kiosk emails don't reach families: nobody should
// lose a spot over an email they never got. Turning it on is enough: every
// family still waiting starts over with a full day and their reminders.
export const AUTOMATIC_WAIVER_STEPS = false;
