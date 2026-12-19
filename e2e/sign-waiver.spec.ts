import { test, expect, type Page, type Route } from "@playwright/test";

// The page calls the kiosk's Firebase callables straight from the browser. These tests answer
// those calls in the browser, the way a callable does ({ result } or { error }), so they cover the
// page without touching Firebase. The real callables have their own tests in kiosk/functions.

const context = {
  status: "ok",
  studentName: "Maya Lopez",
  studentDob: "2016-04-02",
  studentGrade: "4",
  contactName: "Ana Lopez",
  contactEmail: "ana@example.com",
  contactPhone: "(831) 555-0101",
};

const ok = (route: Route, result: unknown) =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result }) });
const refuse = (route: Route, status: string, message: string, http = 400) =>
  route.fulfill({ status: http, contentType: "application/json", body: JSON.stringify({ error: { status, message } }) });

async function answerContext(page: Page, answer: (route: Route) => Promise<void>) {
  await page.route("**/getWaiverSigningContext", answer);
}

async function fillAll(page: Page) {
  await page.getByLabel("Health insurance company").fill("Blue Shield");
  await page.getByLabel("Policy number").fill("XYZ123");
  await page.locator("#waiver-liability-signature").fill("Ana Lopez");
  await page.getByLabel(/^Yes, I grant permission/).check();
  await page.locator("#waiver-photo-consent-signature").fill("Ana Lopez");
}

test("signs both forms and sends exactly what the parent typed", async ({ page }) => {
  let sent: Record<string, unknown> | null = null;
  await answerContext(page, async (route) => {
    expect(route.request().postDataJSON()).toEqual({ data: { token: "abc-123" } });
    await ok(route, context);
  });
  await page.route("**/signWaiverByToken", async (route) => {
    sent = route.request().postDataJSON().data;
    await ok(route, { success: true });
  });

  await page.goto("/sign-waiver?token=abc-123");
  await expect(page.getByText("Maya Lopez").first()).toBeVisible();
  await expect(page.getByText("April 2, 2016")).toBeVisible();
  // The phone on file is filled in for them.
  await expect(page.getByLabel("Best phone number in an emergency")).toHaveValue("(831) 555-0101");

  await fillAll(page);
  await page.getByRole("button", { name: "Sign and send both forms" }).click();

  await expect(page.getByRole("heading", { name: /you're all set/i })).toBeVisible();
  expect(sent).toEqual({
    token: "abc-123",
    healthInsuranceCompany: "Blue Shield",
    healthInsurancePolicyNumber: "XYZ123",
    emergencyPhone: "(831) 555-0101",
    photoVideoConsent: true,
    liabilitySignedName: "Ana Lopez",
    photoConsentSignedName: "Ana Lopez",
  });
});

test("an empty form names every missing answer and sends nothing", async ({ page }) => {
  let calls = 0;
  await answerContext(page, (route) => ok(route, { ...context, contactPhone: "" }));
  await page.route("**/signWaiverByToken", async (route) => {
    calls++;
    await ok(route, { success: true });
  });

  await page.goto("/sign-waiver?token=abc-123");
  await page.getByRole("button", { name: "Sign and send both forms" }).click();

  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toContainText("6 things still need your attention");
  await expect(page.getByLabel("Health insurance company")).toBeFocused();
  await expect(page.getByText("Please choose yes or no for photos and videos.")).toBeVisible();
  expect(calls).toBe(0);
});

test("a phone number with no digits is refused before sending", async ({ page }) => {
  await answerContext(page, (route) => ok(route, context));
  await page.goto("/sign-waiver?token=abc-123");
  await fillAll(page);
  await page.getByLabel("Best phone number in an emergency").fill("n/a");
  await page.getByRole("button", { name: "Sign and send both forms" }).click();
  await expect(page.getByText("Please enter a valid emergency phone number.")).toBeVisible();
});

test("no token shows the bad link message without calling the server", async ({ page }) => {
  let calls = 0;
  await answerContext(page, async (route) => {
    calls++;
    await ok(route, context);
  });
  await page.goto("/sign-waiver");
  await expect(page.getByRole("heading", { name: "This link can't be used" })).toBeVisible();
  expect(calls).toBe(0);
});

for (const [status, heading] of [
  ["not_found", "This link can't be used"],
  ["expired", "This link has expired"],
  ["already_signed", "Already signed"],
] as const) {
  test(`a ${status} link shows "${heading}"`, async ({ page }) => {
    await answerContext(page, (route) => ok(route, { status }));
    await page.goto("/sign-waiver?token=abc-123");
    await expect(page.getByRole("heading", { name: heading })).toBeVisible();
  });
}

test("a lockout says wait, and Try again loads the forms", async ({ page }) => {
  let n = 0;
  await answerContext(page, (route) =>
    n++ === 0 ? refuse(route, "RESOURCE_EXHAUSTED", "Too many attempts", 429) : ok(route, context)
  );
  await page.goto("/sign-waiver?token=abc-123");
  await expect(page.getByText(/wait a few minutes/)).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByLabel("Health insurance company")).toBeVisible();
});

test("signed in another tab meanwhile shows Already signed, not try again", async ({ page }) => {
  await answerContext(page, (route) => ok(route, context));
  await page.route("**/signWaiverByToken", (route) =>
    refuse(route, "FAILED_PRECONDITION", "This waiver has already been signed.")
  );
  await page.goto("/sign-waiver?token=abc-123");
  await fillAll(page);
  await page.getByRole("button", { name: "Sign and send both forms" }).click();
  await expect(page.getByRole("heading", { name: "Already signed" })).toBeVisible();
});

test("a server failure keeps the answers and says nothing was sent", async ({ page }) => {
  await answerContext(page, (route) => ok(route, context));
  await page.route("**/signWaiverByToken", (route) => refuse(route, "INTERNAL", "internal", 500));
  await page.goto("/sign-waiver?token=abc-123");
  await fillAll(page);
  await page.getByRole("button", { name: "Sign and send both forms" }).click();
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toContainText("Your forms were not sent");
  await expect(page.getByLabel("Policy number")).toHaveValue("XYZ123");
});

test("the page is kept out of search and sends no referrer", async ({ page }) => {
  await answerContext(page, (route) => ok(route, { status: "not_found" }));
  await page.goto("/sign-waiver?token=abc-123");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  await expect(page.locator('meta[name="referrer"]')).toHaveAttribute("content", "no-referrer");
});
