// Switches for things that are built but not proven yet.

// The "add a payment method" page parents reach from an email. While this is
// false the kiosk never emails that link by itself. Turn it on once a real card
// has been saved through the page, then deploy the functions and the app.
// Families scheduled in the meantime stay "not asked", so the button in
// Settings can ask all of them at once.
export const CARD_PAGE_READY = false;
