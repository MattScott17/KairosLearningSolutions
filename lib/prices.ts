import { cache } from "react";
import { z } from "zod";
import { getWebsiteDoc } from "@/lib/website-doc";

// Program prices. Jackie edits them in the kiosk (Admin > Website > Prices), which saves them in
// cents to the public settings/website doc. The site falls back to `defaultPrices` (today's
// prices) when none are saved or the kiosk can't be reached. Class prices are separate: each
// class carries its own in the kiosk's Classes tab.

export type HomeschoolLevel = "A" | "B" | "C" | "D";

/** All in dollars. */
export type Prices = {
  tutoringHourlyLow: number;
  tutoringHourlyHigh: number;
  tutoringWeeklyMonthly: number;
  apexMonthly: number;
  apexAnnual: number;
  apexAcademics: number;
  apexWorkshops: number;
  earlyLearnersCore: number;
  earlyLearnersMonday: number;
  registrationNew: number;
  registrationReturning: number;
  registrationEnrichment: number;
  /** Monthly price by level, one per entry in homeschoolHours. */
  homeschool: Record<HomeschoolLevel, number[]>;
};

/** Hours-a-month packages for Homeschool Support (the table's columns). Fixed. */
export const homeschoolHours = [24, 32, 48, 64, 80, 100];

/** Keep in step with kiosk/src/services/websiteService.js DEFAULT_PRICES. */
export const defaultPrices: Prices = {
  tutoringHourlyLow: 70,
  tutoringHourlyHigh: 120,
  tutoringWeeklyMonthly: 360,
  apexMonthly: 1800,
  apexAnnual: 18000,
  apexAcademics: 1450,
  apexWorkshops: 650,
  earlyLearnersCore: 600,
  earlyLearnersMonday: 250,
  registrationNew: 150,
  registrationReturning: 75,
  registrationEnrichment: 75,
  homeschool: {
    A: [528, 690, 999, 1280, 1599, 1899],
    B: [816, 1050, 1399, 1728, 1999, 2550],
    C: [1320, 1760, 2400, 2990, 3680, 4500],
    D: [1968, 2560, 3800, 4990, 6160, 7600],
  },
};

const cents = z.number().int().positive().max(10_000_000);
const row = z.array(cents).length(homeschoolHours.length);
const pricesSchema = z.object({
  tutoringHourlyLow: cents,
  tutoringHourlyHigh: cents,
  tutoringWeeklyMonthly: cents,
  apexMonthly: cents,
  apexAnnual: cents,
  apexAcademics: cents,
  apexWorkshops: cents,
  earlyLearnersCore: cents,
  earlyLearnersMonday: cents,
  registrationNew: cents,
  registrationReturning: cents,
  registrationEnrichment: cents,
  homeschool: z.object({ A: row, B: row, C: row, D: row }),
});

/** The prices saved in the kiosk, in dollars, or null when there are none or they can't be read. */
export async function fetchKioskPrices(): Promise<Prices | null> {
  const parsed = pricesSchema.safeParse((await getWebsiteDoc())?.prices);
  if (!parsed.success) return null;
  const { homeschool, ...flat } = parsed.data;
  const dollars = (c: number) => c / 100;
  return {
    ...(Object.fromEntries(Object.entries(flat).map(([k, v]) => [k, dollars(v)])) as Omit<Prices, "homeschool">),
    homeschool: {
      A: homeschool.A.map(dollars),
      B: homeschool.B.map(dollars),
      C: homeschool.C.map(dollars),
      D: homeschool.D.map(dollars),
    },
  };
}

/** This year's prices, from the kiosk or the built-in ones. Once per render. */
export const getPrices = cache(async (): Promise<Prices> => (await fetchKioskPrices()) ?? defaultPrices);

/** 1800 -> "$1,800", 52.5 -> "$52.50". */
export function usd(n: number) {
  return Number.isInteger(n)
    ? `$${n.toLocaleString("en-US")}`
    : `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
