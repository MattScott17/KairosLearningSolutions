import { test, expect } from "@playwright/test";
import { defaultPrices, usd } from "../lib/prices";
import { priced } from "../lib/content";
import { priceOffer, programOffers } from "../lib/landing-variants";

// Program prices come from the kiosk (Admin > Website > Prices, settings/website). The test double
// saves APEX at $1,900, tutoring from $75, Early Learners at $625, Level A 24 hours at $540 and
// new-student registration at $160, so each test can tell the kiosk's prices from the built-in ones.

test("APEX page shows the kiosk tuition and the cost answer matches", async ({ page }) => {
  await page.goto("/apex");
  await expect(page.getByText("$1,900 a month", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("$1,800")).toHaveCount(0);
  const raw = await page.locator('script[type="application/ld+json"]').allTextContents();
  const faq = raw.map((r) => JSON.parse(r)).find((d) => d["@type"] === "FAQPage");
  const cost = faq.mainEntity.find((q: { name: string }) => q.name === "How much does APEX cost?");
  expect(cost.acceptedAnswer.text).toContain("$1,900 / month ($19,000 / year)");
  expect(cost.acceptedAnswer.text).toContain("$160 a year for a new student");
});

test("programs list and homeschool table use the kiosk prices", async ({ page }) => {
  await page.goto("/services");
  await expect(page.getByText("$75 to $120 an hour").first()).toBeVisible();
  await expect(page.getByText("From $540 a month").first()).toBeVisible();
  await expect(page.getByText("$625 a month").first()).toBeVisible();

  await page.goto("/services/homeschool-support");
  await expect(page.getByText("$540", { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("$160 / year").first()).toBeVisible();
});

test("Early Learners shows the kiosk price in the page and its description", async ({ page }) => {
  await page.goto("/early-learners");
  await expect(page.getByText("$625 a month").first()).toBeVisible();
  await expect(page.locator('meta[name="description"]')).toHaveAttribute("content", /\$625 a month/);
});

test("tutoring ad page quotes the kiosk hourly range", async ({ page }) => {
  await page.goto("/lp/tutoring/a");
  await expect(page.getByText("$75 to $120 an hour").first()).toBeVisible();
});

test.describe("price formatting", () => {
  // Pure functions: once is enough.
  test.beforeEach(({}, testInfo) => test.skip(testInfo.project.name !== "chromium"));

  test("built-in prices read the way the site always has", () => {
    const p = priced(defaultPrices);
    expect(p.tutoringRange).toBe("$70 to $120 an hour");
    expect(p.apex.tiers.map((t) => t.price)).toEqual(["$1,800 / month", "$1,450 / month", "$650 / month"]);
    expect(p.apex.tuition.annual).toBe("$18,000 / year");
    expect(p.registrationFees.map((f) => f.value)).toEqual(["$150 / year", "$75 / year", "$75 / semester"]);
    expect(p.earlyLearnersPricing[0].value).toBe("$600 / month");
    expect(p.programList[1].price).toBe("From $528 a month");
    expect(p.apexFaqs.find((f) => f.question === "How much does APEX cost?")!.answer).toBe(
      "The full program is $1,800 / month ($18,000 / year) over a 10-month program. Academics only is $1,450 / month, and workshops only is $650 / month. There is also a registration fee of $150 a year for a new student or $75 a year for a returning one."
    );
  });

  test("cents show only when a price has them", () => {
    expect(usd(1800)).toBe("$1,800");
    expect(usd(52.5)).toBe("$52.50");
  });

  test("ad pages rebuild only the priced lines", () => {
    const offer = priceOffer(programOffers.apex, { ...defaultPrices, apexMonthly: 1900, apexAnnual: 19000 });
    expect(offer.priceSentence).toBe("Full program: $1,900 a month for a 10-month program.");
    expect(offer.faqs.find((f) => f.q === "How much does APEX cost?")!.a).toContain("$1,900 a month");
    expect(offer.stack).toBe(programOffers.apex.stack);
    expect(priceOffer(programOffers.tutoring, defaultPrices)).toEqual(programOffers.tutoring);
  });
});
