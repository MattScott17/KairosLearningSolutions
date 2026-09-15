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
  await enterPin(page, pin);
};

export const signOut = async (page) => {
  await page.getByRole('button', { name: 'Sign Out' }).click();
};
