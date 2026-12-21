import { test, expect, type Page, type Route } from "@playwright/test";

// The page lists classes from the kiosk and sends sign-ups to its inbox. These tests answer those
// callables in the browser ({ result } or { error }); the callables have their own tests in
// kiosk/functions.

const art = {
  id: "art1",
  name: "Art Studio",
  description: "Painting and drawing.",
  subject: "Art",
  grades: "Grades 2 to 5",
  schedule: "Tuesdays 1:00 to 2:30 PM",
  dates: "Jan 6 to Mar 10",
  price: "$25 per class",
  billing: "Billed monthly",
  registrationFee: "$50.00",
  isFull: false,
};
const lego = { ...art, id: "lego2", name: "Lego Robotics", registrationFee: null, isFull: true };

const ok = (route: Route, result: unknown) =>
  route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ result }) });
const refuse = (route: Route, status: string, message: string, details?: unknown, http = 400) =>
  route.fulfill({ status: http, contentType: "application/json", body: JSON.stringify({ error: { status, message, details } }) });

async function classes(page: Page, list: unknown[], invoicing = true) {
  await page.route("**/listOpenClasses", (route) => ok(route, { classes: list, invoicing }));
}
const alert = (page: Page) => page.getByRole("alert").filter({ hasText: /\S/ });

async function fillParent(page: Page) {
  await page.getByLabel("Your full name").fill("Ana Lopez");
  await page.getByLabel("Email").fill("ana@example.com");
  await page.getByLabel("Phone").fill("831 555 0101");
}

test("signs up for two classes and can sign up a second child", async ({ page }) => {
  const sent: unknown[] = [];
  await classes(page, [art, lego]);
  await page.route("**/submitRegistration", async (route) => {
    sent.push(route.request().postDataJSON().data);
    await ok(route, { ok: true });
  });

  await page.goto("/register");
  await expect(page.getByText("Full, so you'll join the waitlist")).toBeVisible();

  await page.getByLabel(/Art Studio/).check();
  await page.getByLabel(/Lego Robotics/).check();
  // The summary lists the picks; on a phone only the count shows.
  if (page.viewportSize()!.width >= 1024) {
    await expect(page.getByRole("complementary", { name: "Your sign-up" })).toContainText("Lego Robotics");
    await expect(page.getByText("Plus a $50.00 registration fee, once per school year.")).toBeVisible();
  } else {
    await expect(page.getByText("2 classes picked")).toBeVisible();
  }
  await fillParent(page);
  await page.getByLabel("Your child's full name").fill("Maya Lopez");
  await page.getByRole("button", { name: "Send sign-up" }).click();

  await expect(page.getByRole("heading", { name: /We got your sign-up/ })).toBeVisible();
  expect(sent[0]).toEqual({
    email: "ana@example.com",
    contactName: "Ana Lopez",
    contactPhone: "831 555 0101",
    studentName: "Maya Lopez",
    classIds: ["art1", "lego2"],
    website: "",
  });

  await page.getByRole("button", { name: "Sign up another child" }).click();
  await expect(page.getByLabel("Email")).toHaveValue("ana@example.com");
  await expect(page.getByLabel("Your child's full name")).toHaveValue("");
  await expect(page.getByLabel(/Art Studio/)).not.toBeChecked();
});

test("an empty form names what's missing and sends nothing", async ({ page }) => {
  let calls = 0;
  await classes(page, [art]);
  await page.route("**/submitRegistration", async (route) => {
    calls++;
    await ok(route, { ok: true });
  });
  await page.goto("/register");
  await page.getByRole("button", { name: "Send sign-up" }).click();
  await expect(alert(page)).toContainText("Please check the highlighted answers");
  await expect(page.getByText("Choose at least one class.")).toBeVisible();
  await expect(page.getByText("Enter a valid email address.")).toBeVisible();
  await expect(page.getByLabel(/Art Studio/)).toBeFocused();
  expect(calls).toBe(0);
});

test("no more than five classes can be picked", async ({ page }) => {
  const six = Array.from({ length: 6 }, (_, i) => ({ ...art, id: `c${i}`, name: `Class ${i}` }));
  await classes(page, six);
  await page.goto("/register");
  for (let i = 0; i < 5; i++) await page.getByLabel(new RegExp(`Class ${i}`)).check();
  await expect(page.getByLabel(/Class 5/)).toBeDisabled();
  await expect(page.getByText(/the most for one sign-up/)).toBeVisible();
});

test("the server's field messages show next to the field", async ({ page }) => {
  await classes(page, [art]);
  await page.route("**/submitRegistration", (route) =>
    refuse(route, "INVALID_ARGUMENT", "Please check the form and try again.", { fields: { studentName: "Enter the student's name." } })
  );
  await page.goto("/register");
  await page.getByLabel(/Art Studio/).check();
  await fillParent(page);
  await page.getByLabel("Your child's full name").fill("///");
  await page.getByRole("button", { name: "Send sign-up" }).click();
  await expect(alert(page)).toContainText("Please check the form and try again.");
  await expect(page.getByText("Enter the student's name.")).toBeVisible();
  await expect(page.getByLabel("Your child's full name")).toBeFocused();
});

test("a server failure keeps the answers and offers the phone", async ({ page }) => {
  await classes(page, [art]);
  await page.route("**/submitRegistration", (route) => refuse(route, "INTERNAL", "internal", undefined, 500));
  await page.goto("/register");
  await page.getByLabel(/Art Studio/).check();
  await fillParent(page);
  await page.getByLabel("Your child's full name").fill("Maya Lopez");
  await page.getByRole("button", { name: "Send sign-up" }).click();
  await expect(alert(page)).toContainText("We couldn't send your sign-up");
  await expect(page.getByLabel("Your child's full name")).toHaveValue("Maya Lopez");
});

test("no open classes says so and points to programs", async ({ page }) => {
  await classes(page, []);
  await page.goto("/register");
  await expect(page.getByRole("heading", { name: "No classes are open for sign-up right now" })).toBeVisible();
  await expect(page.getByRole("link", { name: "See all programs" }).last()).toBeVisible();
});

test("a failed class list can be retried", async ({ page }) => {
  let n = 0;
  await page.route("**/listOpenClasses", (route) =>
    n++ === 0 ? refuse(route, "RESOURCE_EXHAUSTED", "Too many", undefined, 429) : ok(route, { classes: [art], invoicing: false })
  );
  await page.goto("/register");
  await expect(page.getByText(/wait a few minutes/)).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByLabel(/Art Studio/)).toBeVisible();
  await expect(page.getByText("We'll reach you here about your spot.")).toBeVisible();
});

test("on a phone a card opens for details without picking the class", async ({ page }) => {
  test.skip(page.viewportSize()!.width >= 768, "cards are always open on wider screens");
  await classes(page, [art]);
  await page.goto("/register");
  await expect(page.getByText("Painting and drawing.")).toBeHidden();
  const details = page.getByRole("button", { name: "Details about Art Studio" });
  await expect(details).toHaveAttribute("aria-expanded", "false");
  await details.click();
  await expect(page.getByText("Painting and drawing.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Less about Art Studio" })).toHaveAttribute("aria-expanded", "true");
  await expect(page.getByLabel(/Art Studio/)).not.toBeChecked();
});

test("a class link from the Classes page starts with that class picked", async ({ page }) => {
  await classes(page, [art, lego]);
  await page.goto("/register?class=lego2");
  await expect(page.getByLabel(/Lego Robotics/)).toBeChecked();
  await expect(page.getByLabel(/Art Studio/)).not.toBeChecked();
});

test("an unknown class in the link picks nothing", async ({ page }) => {
  await classes(page, [art]);
  await page.goto("/register?class=gone");
  await expect(page.getByLabel(/Art Studio/)).not.toBeChecked();
});
