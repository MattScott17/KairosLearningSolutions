import { test, expect } from "@playwright/test";
import { matchProgram, lookPrograms } from "../lib/look";
import { site } from "../lib/site";

// The new homepage preview: live at its own address, hidden from everyone else.

test("/new-home is hidden from search and from the public site", async ({ page, request }) => {
  await page.goto("/new-home");
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  expect(await (await request.get("/sitemap.xml")).text()).not.toContain("new-home");
  for (const path of ["/", "/classic", "/services", "/about", "/contact"]) {
    expect(await (await request.get(path)).text(), path).not.toContain("/new-home");
  }
});

test("Jackie is not named in the page copy", async ({ page }) => {
  await page.goto("/new-home");
  await expect(page.locator("main")).not.toContainText("Jackie");
  await expect(page.locator('main img[alt*="Jackie"]')).toHaveCount(0);
});

test("the footer shows the operations email", async ({ page }) => {
  for (const path of ["/new-home", "/"]) {
    await page.goto(path);
    await expect(page.locator(`footer a[href="mailto:${site.footerEmail}"]:visible`)).toHaveCount(1);
    await expect(page.locator('footer a[href*="jackie@"]')).toHaveCount(0);
  }
});

test("the interest form is on the first screen", async ({ page }) => {
  await page.goto("/new-home");
  await expect(page.locator("h1")).toHaveText("Catch up. Get ahead.");
  await expect(page.getByRole("form", { name: "Interest form" })).toHaveCount(2);
  await expect(page.locator("#interest").getByLabel("Phone number")).toBeInViewport();
  await expect(page.getByRole("link", { name: new RegExp(site.phone.slice(-8)) }).first()).toBeVisible();
});

test("picking a grade and a need shows the program that fits", async ({ page }) => {
  await page.goto("/new-home");
  const form = page.locator("#interest");
  await form.getByLabel("Child's grade").selectOption("4th grade");
  await form.getByLabel("What they need").selectOption("Full-time school");
  await expect(form.getByText(/Sounds like APEX/)).toBeVisible();
  await expect(page.locator('#programs [data-match="true"]')).toHaveAttribute("href", "/apex");
  // The form at the bottom carries the same answers.
  await expect(page.locator("#interest-end").getByLabel("Child's grade")).toHaveValue("4th grade");
});

test("a reason to come opens the form with that answer picked", async ({ page }) => {
  await page.goto("/new-home");
  await page.getByRole("link", { name: "Help my child catch up" }).click();
  await expect(page.locator("#interest").getByLabel("What they need")).toHaveValue("Help catching up");
  await expect(page.locator("#interest").getByLabel("Child's grade")).toBeFocused();
});

test("scrolling the page leaves nothing hidden", async ({ page }) => {
  await page.goto("/new-home");
  await expect(page.locator('[data-motion="wait"]').first()).toBeAttached();
  for (const block of await page.locator("main section, main ul > li").all()) {
    await block.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
    await page.waitForTimeout(60);
  }
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
  await expect(page.locator('main [data-motion="wait"]:visible')).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /43rd to 78th/ })).toBeAttached();
});

test("the form asks for a name and phone, then sends every answer", async ({ page }) => {
  let sent: Record<string, string> | undefined;
  await page.route("**/api/lp-callback", async (route) => {
    sent = route.request().postDataJSON();
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto("/new-home");
  const form = page.locator("#interest");
  await form.getByRole("button", { name: "Call me back" }).click();
  await expect(form.getByRole("alert")).toContainText("enter your name");
  await expect(form.getByLabel("Your name")).toBeFocused();
  expect(sent).toBeUndefined();

  await form.getByLabel("Child's grade").selectOption("2nd grade");
  await form.getByLabel("What they need").selectOption("Homeschool help");
  await form.getByLabel("Your name").fill("Test Parent");
  await form.getByLabel("Phone number").fill("831 555 0100");
  await expect(form.getByRole("alert")).toHaveCount(0);
  await form.getByRole("button", { name: "Call me back" }).click();

  await expect(page.locator("#interest")).toContainText("Got it, Test");
  expect(sent).toMatchObject({
    name: "Test Parent",
    phone: "831 555 0100",
    grade: "2nd grade",
    need: "Homeschool help",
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
  await form.getByLabel("Phone number").fill("831 555 0100");
  await form.getByRole("button", { name: "Call me back" }).click();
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
  await expect(page.locator("#interest").getByLabel("Child's grade")).toBeFocused();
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
  // The longest answer is the widest.
  await page.locator("#interest").getByLabel("What they need").selectOption("Full-time school");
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
  expect(name("2nd grade", "Full-time school")).toBe(early);
  expect(name("3rd grade", "Full-time school")).toBe(apex);
  expect(name("9th grade", "Full-time school")).toBe(apex);
  expect(name("10th grade", "Full-time school")).toBe(homeschool);
  expect(name("7th grade", "A weekly class")).toBe(classes);
  expect(name("8th grade", "A weekly class")).toBe(tutoring);
  expect(name("TK", "A weekly class")).toBe(tutoring);
  expect(name("", "Help catching up")).toBe(tutoring);
  expect(matchProgram("4th grade", "Not sure yet")?.program).toBeNull();
  expect(matchProgram("4th grade", "")).toBeNull();
});
