import { test, expect } from "@playwright/test";
import { breaksAnswer, defaultCalendar, type SchoolCalendar } from "../lib/calendar";

// The school calendar comes from the kiosk (Admin > Website > School calendar). The test double
// saves a 2027 to 2028 year with a first day, Veterans Day, winter break and a last day.

test("contact page shows the school calendar saved in the kiosk", async ({ page }) => {
  await page.goto("/contact");
  const section = page.locator("#school-calendar");
  await expect(section.getByRole("heading", { name: "2027 to 2028 school calendar" })).toBeVisible();
  // The built-in year's PDF would be out of date, so it's not offered.
  await expect(section.getByText("Download the printable calendar")).toHaveCount(0);
  if (page.viewportSize()!.width >= 640) {
    await expect(section.getByRole("heading", { name: /August\s*2027/ })).toBeVisible();
    await expect(section.getByLabel("December 20: Winter break")).toBeVisible();
  } else {
    await expect(section.getByText("Winter break")).toBeVisible();
    await expect(section.getByText("December 20 to January 3")).toBeVisible();
  }
});

test("APEX breaks answer follows the kiosk calendar", async ({ page }) => {
  await page.goto("/apex");
  await expect(
    page.getByText(
      "School starts August 4 and the last day is May 26. Winter break is December 20 to January 3. We're also closed for a few holidays"
    )
  ).toBeAttached();
});

test.describe("breaks answer", () => {
  // Pure functions: once is enough.
  test.beforeEach(({}, testInfo) => test.skip(testInfo.project.name !== "chromium"));

  test("the built-in calendar reads exactly as before", () => {
    expect(breaksAnswer(defaultCalendar)).toBe(
      "School starts August 5 and the last day is May 27. Winter break is December 18 to January 4 and spring break is March 22 to 26. We're also closed for a few holidays, which are all on the school calendar."
    );
  });

  test("an empty calendar still gives a sensible answer", () => {
    const empty: SchoolCalendar = { ...defaultCalendar, pdf: null, events: [] };
    expect(breaksAnswer(empty)).toBe("Our first day, breaks and holidays are all on the school calendar.");
  });
});
