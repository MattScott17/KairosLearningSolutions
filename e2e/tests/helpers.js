// Shared helpers for the PIN-pad-driven flows every spec touches.

export const enterPin = async (page, pin) => {
  for (const digit of pin) {
    await page.getByRole('button', { name: digit, exact: true }).click();
  }
};

// Creates a brand-new employee account through the app's own signup flow
// (there's no API shortcut for this — createAccount is a Cloud Function,
// and going through the real UI is exactly what's worth testing here) and
// leaves the browser logged in as that account afterward.
export const createEmployeeAccount = async (page, { name, pin }) => {
  await page.getByRole('button', { name: 'Create New Account' }).click();
  await page.getByRole('textbox', { name: 'First and Last Name' }).fill(name);
  await page.getByRole('button', { name: 'Continue' }).click();
  await enterPin(page, pin);
  // CreateAccount.jsx auto-advances from the "create PIN" step to "confirm
  // PIN" via a 150ms setTimeout after the 4th digit, not instantly — firing
  // the second enterPin() right after the first races that timeout, so
  // some of the confirm-PIN clicks land on the still-showing first screen
  // (where they're silently ignored) and the flow hangs forever with an
  // incomplete confirm PIN. Wait for the confirm screen to actually be up
  // before entering the second PIN.
  await page.getByRole('heading', { name: 'Confirm your PIN' }).waitFor();
  await enterPin(page, pin);
};

export const signOut = async (page) => {
  await page.getByRole('button', { name: 'Sign Out' }).click();
};
