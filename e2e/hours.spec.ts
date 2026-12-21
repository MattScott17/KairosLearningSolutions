import { test, expect } from "@playwright/test";
import { fromFirestore } from "../lib/website-doc";
import { defaultWeek, hoursLine, hoursRows, openSummary, openingHoursSpecification, shortHoursRows } from "../lib/hours";
import { websiteDoc } from "./kiosk-fixtures.mjs";

// Hours come from the kiosk (Admin > Website, settings/website). The test double saves
// Mon to Thu 9 to 6, Fri 10 to 2, weekends closed.

test("contact page shows the hours saved in the kiosk", async ({ page }) => {
  await page.goto("/contact");
  const hours = page.locator("dl").filter({ hasText: "Monday to Thursday" });
  await expect(hours).toContainText("9:00 AM to 6:00 PM");
  await expect(hours).toContainText("Friday");
  await expect(hours).toContainText("10:00 AM to 2:00 PM");
  await expect(hours).toContainText("Saturday to Sunday");
  await expect(page.getByText("Monday to Thursday, 9 AM to 6 PM").first()).toBeVisible();
});

test("Google sees the kiosk hours in the business data", async ({ page }) => {
  await page.goto("/");
  const raw = await page.locator('script[type="application/ld+json"]').allTextContents();
  const org = raw.map((r) => JSON.parse(r)).find((d) => d["@graph"]);
  const spec = org["@graph"][0].openingHoursSpecification;
  expect(spec).toEqual([
    { "@type": "OpeningHoursSpecification", dayOfWeek: ["Monday", "Tuesday", "Wednesday", "Thursday"], opens: "09:00", closes: "18:00" },
    { "@type": "OpeningHoursSpecification", dayOfWeek: ["Friday"], opens: "10:00", closes: "14:00" },
  ]);
});

test.describe("hour formatting", () => {
  // Pure functions: once is enough.
  test.beforeEach(({}, testInfo) => test.skip(testInfo.project.name !== "chromium"));

  test("the built-in week reads the way the site always has", () => {
    expect(hoursRows(defaultWeek)).toEqual([
      { day: "Monday – Thursday", time: "9:00 AM – 6:00 PM" },
      { day: "Friday", time: "By appointment" },
      { day: "Saturday – Sunday", time: "Closed" },
    ]);
    expect(shortHoursRows(defaultWeek)).toEqual([
      { day: "Mon to Thu", time: "9 AM to 6 PM" },
      { day: "Friday", time: "By appointment" },
      { day: "Sat and Sun", time: "Closed" },
    ]);
    expect(openSummary(defaultWeek)).toBe("Monday to Thursday, 9 AM to 6 PM");
    expect(openSummary(defaultWeek, { abbreviate: true })).toBe("Mon to Thu, 9 AM to 6 PM");
    expect(hoursLine(defaultWeek)).toBe("Monday – Thursday: 9:00 AM – 6:00 PM · Friday: By appointment");
    expect(openingHoursSpecification(defaultWeek)).toHaveLength(1);
  });

  test("half hours, noon and a week with no open days", () => {
    const week = defaultWeek.map((d) => (d.day === "sat" ? { ...d, status: "open" as const, opens: "12:00", closes: "13:30" } : d));
    expect(hoursRows(week)[2]).toEqual({ day: "Saturday", time: "12:00 PM – 1:30 PM" });
    const shut = defaultWeek.map((d) => ({ ...d, status: "closed" as const, opens: null, closes: null }));
    expect(openSummary(shut)).toBeNull();
    expect(openingHoursSpecification(shut)).toEqual([]);
  });

  test("reads the Firestore REST shape", () => {
    const hours = fromFirestore(websiteDoc.fields.hours) as { day: string; opens: string | null }[];
    expect(hours).toHaveLength(7);
    expect(hours[4]).toEqual({ day: "fri", status: "open", opens: "10:00", closes: "14:00" });
    expect(hours[6].opens).toBeNull();
  });
});
