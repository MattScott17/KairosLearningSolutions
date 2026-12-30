import { test, expect } from "@playwright/test";
import { listNames } from "../lib/summer";

// Summer programs come from the kiosk (Admin > Website > Summer programs, settings/website). The
// test double lists a Back-to-School Boot Camp with times and prices, and a Robotics Week with
// neither.

test("summer page lists the kiosk's programs with their times and prices", async ({ page }) => {
  await page.goto("/summer");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(/Summer 2027 at Kairos/);
  await expect(page.getByText("Back-to-School Boot Camp and Robotics Week. Dates, times and prices are below.")).toBeVisible();

  const camp = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Back-to-School Boot Camp" }) });
  await expect(camp).toContainText("July 19 to 23 and July 26 to 30");
  await expect(camp).toContainText("Morning session");
  await expect(camp).toContainText("9:30 AM to noon");
  await expect(camp).toContainText("Both weeks");
  await expect(camp).toContainText("$360");
  await expect(camp).toContainText("Spots are limited.");

  const robotics = page.getByRole("article").filter({ has: page.getByRole("heading", { name: "Robotics Week" }) });
  await expect(robotics).toContainText("June 21 to 25");
  await expect(robotics).toContainText("Prices are not set yet.");
  await expect(robotics.getByRole("link", { name: "Reserve a spot" })).toHaveAttribute("href", "/contact");

  await expect(page.locator('meta[name="description"]')).toHaveAttribute(
    "content",
    "Summer 2027 at Kairos in Salinas, CA: Back-to-School Boot Camp and Robotics Week. Dates, times and prices."
  );
});

test.describe("summer helpers", () => {
  test.beforeEach(({}, testInfo) => test.skip(testInfo.project.name !== "chromium"));

  test("program names read as a plain list", () => {
    expect(listNames(["A"])).toBe("A");
    expect(listNames(["A", "B"])).toBe("A and B");
    expect(listNames(["A", "B", "C"])).toBe("A, B and C");
  });
});
