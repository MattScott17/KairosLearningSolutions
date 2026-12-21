import { test, expect } from "@playwright/test";
import { fallClassesAreOver, site } from "../lib/site";

// The fall session ended Dec 18, 2026. From then on /fall-classes shows the spring interest form
// and the registration form drops the fall classes, so these checks follow the same switch.
const fallOver = fallClassesAreOver();

// Last 4+ digits of the business phone, e.g. "500-2520".
const phoneDigits = site.phone.slice(-8);

const pages = [
  { path: "/", heading: /which kairos program/i, title: /Kairos Learning Solutions/ },
  { path: "/apex", heading: /APEX/, title: /APEX/ },
  { path: "/about", heading: /whole child/i, title: /About/ },
  { path: "/services", heading: /programs and prices/i, title: /Tutoring and Homeschool/ },
  { path: "/services/private-tutoring", heading: /Private Tutoring/, title: /Private Tutoring/ },
  { path: "/services/homeschool-support", heading: /Homeschool Support/, title: /Homeschool Support/ },
  { path: "/fall-classes", heading: fallOver ? /Spring classes are on the way/i : /Fall 2026 classes/i, title: /Classes/ },
  {
    path: "/fall-classes/register",
    heading: fallOver ? /Student registration/i : /Fall 2026 registration/i,
    title: /Registration/,
  },
  { path: "/summer", heading: /Summer 2027 at Kairos/i, title: /Summer/ },
  { path: "/contact", heading: /Call, email or visit/i, title: /Contact/ },
  { path: "/monterey", heading: /coming to Monterey/i, title: /Monterey/ },
];

test("homepage links to the Monterey page", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: /coming to Monterey/i }).first().click();
  await expect(page).toHaveURL(/\/monterey$/);
  await expect(page.locator("#enroll select#interest")).toHaveValue("Monterey enrollment");
});

for (const p of pages) {
  test(`page ${p.path} loads with heading, title, nav and footer`, async ({ page }) => {
    const response = await page.goto(p.path);
    expect(response?.status(), `status for ${p.path}`).toBeLessThan(400);

    await expect(page).toHaveTitle(p.title);
    await expect(page.locator("h1")).toContainText(p.heading);

    // Shared chrome present
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.getByRole("contentinfo")).toBeVisible();

    // Phone number appears somewhere on the page
    await expect(page.getByRole("link", { name: new RegExp(phoneDigits) }).first()).toBeVisible();
  });
}

test("old /testimonials URL lands on the About page reviews", async ({ page }) => {
  await page.goto("/testimonials");
  await expect(page).toHaveURL(/\/about#reviews$/);
  await expect(page.locator("#reviews h2")).toContainText(/what families say/i);
});

test("404 page renders for unknown route", async ({ page }) => {
  const res = await page.goto("/this-page-does-not-exist");
  expect(res?.status()).toBe(404);
  await expect(page.locator("h1")).toContainText(/isn.t here/i);
});

test("primary navigation links work", async ({ page }) => {
  await page.goto("/");
  // Desktop nav "About" link
  const aboutLink = page.getByRole("link", { name: "About", exact: true }).first();
  if (await aboutLink.isVisible()) {
    await aboutLink.click();
    await expect(page).toHaveURL(/\/about$/);
    await expect(page.locator("h1")).toContainText(/whole child/i);
  }
});

test("contact form validates required fields client-side", async ({ page }) => {
  await page.goto("/contact");
  await page.getByRole("button", { name: /send interest form/i }).click();
  // Validation error appears; no navigation happened
  await expect(page.getByText(/fix the highlighted fields/i)).toBeVisible();
  await expect(page.getByText(/please enter your name/i)).toBeVisible();
});

test("contact form submits and shows a response", async ({ page }) => {
  // Intercept the API so the test doesn't depend on email config.
  await page.route("**/api/contact", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ ok: true }),
    });
  });

  await page.goto("/contact");
  await page.getByLabel(/name/i).first().fill("Test Parent");
  await page.getByLabel(/email/i).first().fill("parent@example.com");
  await page.getByLabel(/message/i).fill("My 5th grader needs help with math this fall.");
  await page.getByRole("button", { name: /send interest form/i }).click();

  await expect(page.getByText(/interest form sent/i)).toBeVisible();
});

test("home exposes JSON-LD organization structured data", async ({ page }) => {
  await page.goto("/");
  const ld = await page.locator('script[type="application/ld+json"]').first().textContent();
  expect(ld).toContain("EducationalOrganization");
  expect(ld).toContain("Kairos Learning Solutions");
});

// Homepage concepts are noindex previews; each still needs one h1 and the shared chrome.
for (const slug of ["c"]) {
  test(`concept ${slug} loads with a single h1`, async ({ page }) => {
    const response = await page.goto(`/concepts/${slug}`);
    expect(response?.status()).toBeLessThan(400);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.getByRole("banner")).toBeVisible();
    await expect(page.getByRole("contentinfo")).toBeVisible();
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  });
}

// The original homepage stays up as a noindex alternate to the main homepage.
test("classic homepage loads as a noindex alternate", async ({ page }) => {
  const response = await page.goto("/classic");
  expect(response?.status()).toBeLessThan(400);
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
});

// Marquees, swipe rows and galleries must never make phones scroll sideways.
for (const path of [
  "/",
  "/about",
  "/apex",
  "/contact",
  "/early-learners",
  "/fall-classes",
  "/fall-classes/register",
  "/services",
  "/services/private-tutoring",
  "/summer",
  "/classic",
  "/concepts/c",
]) {
  test(`no horizontal scroll at 360px on ${path}`, async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test("review marquee can be paused with its button", async ({ page }) => {
  await page.goto("/classic");
  const button = page.getByRole("button", { name: /pause reviews/i });
  await button.scrollIntoViewIfNeeded();
  const box = await button.boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  await button.click();
  await expect(page.getByRole("button", { name: /play reviews/i })).toBeVisible();
});

test("path-finder tabs switch the recommended program", async ({ page }) => {
  await page.goto("/");
  const tab = page.getByRole("tab", { name: /full-time school/i });
  await tab.click();
  await expect(tab).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tabpanel").getByRole("heading", { name: "APEX" })).toBeVisible();
  // Arrow keys move between tabs
  await tab.press("ArrowLeft");
  await expect(page.getByRole("tab", { name: /TK.2nd/i })).toHaveAttribute("aria-selected", "true");
});

test("landing pages hub has the banner editor behind a PIN", async ({ page }) => {
  await page.goto("/landingpages");
  await expect(page.getByRole("heading", { name: "Announcement banner" })).toBeVisible();
  await expect(page.getByLabel("PIN")).toHaveAttribute("pattern", "\\d{4}");
  await expect(page.getByLabel("Headline")).not.toHaveValue("");
});

test("fall registration form flags missing answers and supports more students", async ({ page }) => {
  const preset = fallOver ? { id: "homeschool-support", name: /Homeschool Support/ } : { id: "writing-lab-a", name: /Writing Lab A/ };
  await page.goto(`/fall-classes/register?class=${preset.id}`);
  await expect(page.getByRole("checkbox", { name: preset.name })).toBeChecked();
  if (fallOver) await expect(page.getByRole("checkbox", { name: /Writing Lab A/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Add another child" }).click();
  await expect(page.getByRole("heading", { name: "Student 2" })).toBeVisible();
  await page.getByRole("button", { name: "Submit registration" }).click();
  await expect(page.locator('[id="parent.firstName-error"]')).toContainText("Enter your first name");
  await expect(page.locator('[id="children.1.classes-error"]')).toContainText("Pick at least one class or program");
  // The summary at the top takes focus and links to the first problem.
  await expect(page.getByRole("heading", { name: /answers need fixing/ })).toBeVisible();
  await expect(page.locator("#error-summary-title")).toBeVisible();
  await expect(page.getByLabel("First name").first()).toHaveAttribute("aria-invalid", "true");
});

test("fall registration keeps a draft for this tab and copies last name and school to the next student", async ({ page }) => {
  await page.goto("/fall-classes/register");
  await page.getByLabel("First name").first().fill("Test");
  await page.locator('[id="children.0.lastName"]').fill("Tester");
  await page.locator('[id="children.0.school"]').fill("Home");
  await page.getByRole("button", { name: /Add another child/ }).click();
  await expect(page.locator('[id="children.1.lastName"]')).toHaveValue("Tester");
  await expect(page.locator('[id="children.1.school"]')).toHaveValue("Home");
  await page.reload();
  await expect(page.getByRole("region", { name: "Saved answers" })).toBeVisible();
  await page.getByRole("button", { name: "Put them back" }).click();
  await expect(page.locator('[id="parent.firstName"]')).toHaveValue("Test");
  await expect(page.getByRole("heading", { name: "Student 2" })).toBeVisible();
});

test("retired homepage drafts redirect to the live homepage", async ({ page }) => {
  for (const slug of ["a", "b", "d"]) {
    await page.goto(`/concepts/${slug}`);
    await expect(page).toHaveURL(/\/$/);
  }
});

test("fall class finder shows only the classes that fit the chosen grade", async ({ page }) => {
  await page.goto("/fall-classes");
  if (fallOver) {
    // The finder is gone with the fall schedule; the page asks families about spring instead.
    await expect(page.getByLabel("My student is in")).toHaveCount(0);
    await expect(page.locator("h1")).toContainText(/Spring classes are on the way/i);
    return;
  }
  await page.getByLabel("My student is in").selectOption({ label: "4th grade" });
  await expect(page.getByText("4 classes fit 4th grade")).toBeVisible();
  await expect(page.getByRole("link", { name: /Writing Lab A/ }).first()).toBeVisible();
  await page.getByLabel("My student is in").selectOption({ label: "Kindergarten" });
  await expect(page.getByText("2 classes fit Kindergarten")).toBeVisible();
  // Two students: the classes that fit either grade.
  await page.getByRole("button", { name: "Add a second student" }).click();
  await page.getByLabel("My other student is in").selectOption({ label: "7th grade" });
  await expect(page.getByText("3 classes fit Kindergarten or 7th grade")).toBeVisible();
});

// The parent portal links stay hidden until NEXT_PUBLIC_PARENT_PORTAL_ENABLED=true, so families
// never land on a portal that isn't open yet.
test("parent login links match the portal setting", async ({ page }) => {
  await page.goto("/");
  // Plain locator, not getByRole: on phones the footer copy sits inside a closed <details>.
  const links = page.locator("a", { hasText: "Parent login" });
  if (site.parentPortalUrl) {
    await expect(links.first()).toHaveAttribute("href", "/portal");
  } else {
    await expect(links).toHaveCount(0);
    const res = await page.goto("/portal");
    expect(res?.status()).toBe(404);
  }
});
