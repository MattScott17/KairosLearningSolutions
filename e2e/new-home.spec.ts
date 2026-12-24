import { test, expect } from "@playwright/test";
import { matchProgram, lookPrograms } from "../lib/look";
import { site } from "../lib/site";

// The "Look what I made" homepage preview: live at its own address, hidden from everyone else.

test("/new-home is hidden from search and from the public site", async ({ page, request }) => {
  await page.goto("/new-home");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("new-home");
  for (const path of ["/", "/classic", "/services", "/about", "/contact"]) {
    expect(await (await request.get(path)).text(), path).not.toContain("/new-home");
  }
});

test("the interest form is on the first screen", async ({ page }) => {
  await page.goto("/new-home");
  await expect(page.locator("h1")).toHaveText("Look what I made.");
  await expect(page.getByRole("form", { name: "Interest form" })).toHaveCount(2);
  await expect(page.locator("#interest").getByLabel("Your phone number")).toBeInViewport();
  await expect(page.getByRole("link", { name: new RegExp(site.phone.slice(-8)) }).first()).toBeVisible();
});

test("picking a grade and a need shows the program that fits", async ({ page }) => {
  await page.goto("/new-home");
  const form = page.locator("#interest");
  await form.getByLabel("Your child's grade").selectOption("4th grade");
  await form.getByLabel("What your child needs").selectOption("a different kind of school");
  await expect(form.getByText(/Sounds like APEX/)).toBeVisible();
  await expect(page.locator('#programs [data-match="true"]')).toHaveAttribute("href", "/apex");
  // The form at the bottom carries the same answers.
  await expect(page.locator("#interest-end").getByLabel("Your child's grade")).toHaveValue("4th grade");
});

test("the form asks for a name and phone, then sends every answer", async ({ page }) => {
  let sent: Record<string, string> | undefined;
  await page.route("**/api/lp-callback", async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/new-home");
  const form = page.locator("#interest");
  await form.getByRole("button", { name: "Have Jackie call me" }).click();
  await expect(form.getByRole("alert")).toContainText("enter your name");
  await expect(form.getByLabel("Your name")).toBeFocused();
  expect(sent).toBeUndefined();

  await form.getByLabel("Your child's grade").selectOption("2nd grade");
  await form.getByLabel("What your child needs").selectOption("a homeschool partner");
  await form.getByLabel("Your name").fill("Test Parent");
  await form.getByLabel("Your phone number").fill("831 555 0100");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await form.getByRole("button", { name: "Have Jackie call me" }).click();

  await expect(page.locator("#interest")).toContainText("Got it, Test");
  expect(sent).toMatchObject({
    name: "Test Parent",
    phone: "831 555 0100",
    grade: "2nd grade",
    need: "a homeschool partner",
    program: "Homeschool Support",
    page: "/new-home",
  });
});

test("a failed send tells the parent to call", async ({ page }) => {
  await page.route("**/api/lp-callback", (route) =>
    route.fulfill({ status: 502, json: { error: "We couldn't send your request. Please call us directly." } })
  );
  await page.goto("/new-home");
  const form = page.locator("#interest");
  await form.getByLabel("Your name").fill("Test Parent");
  await form.getByLabel("Your phone number").fill("831 555 0100");
  await form.getByRole("button", { name: "Have Jackie call me" }).click();
  await expect(form.getByRole("alert")).toContainText("Please call us directly");
});

test("phones get a call and form bar once the form is off screen", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone only");
  await page.goto("/new-home");
  const bar = page.locator(".sticky-call-bar");
  await expect(bar).toBeHidden();
  await page.locator("#programs li").nth(3).scrollIntoViewIfNeeded();
  await expect(bar).toBeVisible();
  await bar.getByRole("link", { name: "Interest form" }).click();
  await expect(page.locator("#interest").getByLabel("Your child's grade")).toBeFocused();
  await expect(bar).toBeHidden();
});

test("the phone menu opens and closes with Escape", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone only");
  await page.goto("/new-home");
  await page.getByRole("button", { name: "Menu" }).click();
  await expect(page.locator("#look-menu").getByRole("link", { name: "Monterey" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#look-menu")).toHaveCount(0);
});

test("never scrolls sideways", async ({ page }) => {
  await page.goto("/new-home");
  // The longest answer makes the widest blank.
  await page.locator("#interest").getByLabel("What your child needs").selectOption("a different kind of school");
  for (const width of [320, 360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow, `overflow at ${width}px`).toBeLessThanOrEqual(0);
  }
});

test("the matcher respects each program's grades", () => {
  const name = (grade: string, need: string) => matchProgram(grade, need)?.program?.name;
  const [tutoring, homeschool, early, apex, classes] = lookPrograms.map((p) => p.name);
  expect(name("2nd grade", "a different kind of school")).toBe(early);
  expect(name("3rd grade", "a different kind of school")).toBe(apex);
  expect(name("9th grade", "a different kind of school")).toBe(apex);
  expect(name("10th grade", "a different kind of school")).toBe(homeschool);
  expect(name("7th grade", "a weekly class")).toBe(classes);
  expect(name("8th grade", "a weekly class")).toBe(tutoring);
  expect(name("TK", "a weekly class")).toBe(tutoring);
  expect(name("", "help catching up")).toBe(tutoring);
  expect(matchProgram("4th grade", "help, not sure what kind")?.program).toBeNull();
  expect(matchProgram("4th grade", "")).toBeNull();
});
