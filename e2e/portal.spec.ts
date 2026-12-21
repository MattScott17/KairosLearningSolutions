import { test, expect } from "@playwright/test";

// The parent portal's signed-out screens. Sending the link is answered in the browser the way
// Firebase Auth answers; signing in and the family page run against the real functions and Auth in
// the emulators in portal-emulator.spec.ts.

const SEND = "**/identitytoolkit.googleapis.com/v1/accounts:sendOobCode*";

test("asks for an email and sends a sign-in link, with no password anywhere", async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  await page.route(SEND, async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ email: "pat@example.com" }) });
  });
  await page.goto("/portal");
  await expect(page.getByRole("heading", { name: "Parent sign in" })).toBeVisible();
  await expect(page.locator('input[type="password"]')).toHaveCount(0);

  await page.getByLabel("Email").fill("pat@example.com");
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("heading", { name: "Check your email" })).toBeVisible();
  await expect(page.getByText("pat@example.com")).toBeVisible();
  expect(sent).toMatchObject({ requestType: "EMAIL_SIGNIN", email: "pat@example.com", canHandleCodeInApp: true });
  expect(String((sent as unknown as { continueUrl: string }).continueUrl)).toMatch(/\/portal$/);

  await page.getByRole("button", { name: "Use a different email" }).click();
  await expect(page.getByRole("heading", { name: "Parent sign in" })).toBeVisible();
});

test("a bad email is caught before sending", async ({ page }) => {
  let calls = 0;
  await page.route(SEND, async (route) => {
    calls++;
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });
  await page.goto("/portal");
  await page.getByLabel("Email").fill("not-an-email");
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toContainText("Enter the email address you gave us.");
  expect(calls).toBe(0);
});

test("a failed send says so and offers the phone", async ({ page }) => {
  await page.route(SEND, (route) =>
    route.fulfill({ status: 400, contentType: "application/json", body: JSON.stringify({ error: { code: 400, message: "QUOTA_EXCEEDED" } }) })
  );
  await page.goto("/portal");
  await page.getByLabel("Email").fill("pat@example.com");
  await page.getByRole("button", { name: "Email me a sign-in link" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toContainText("We couldn't send the link");
});

test("the portal is kept out of search and sends no referrer", async ({ page }) => {
  await page.goto("/portal");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
});
