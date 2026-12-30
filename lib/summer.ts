import { cache } from "react";
import { z } from "zod";
import { getWebsiteDoc } from "@/lib/website-doc";

// Summer programs for /summer. Jackie lists them in the kiosk (Admin > Website > Summer programs),
// which saves them to the public settings/website doc. Until she saves some, or when the kiosk
// can't be reached, getSummer() returns null and the page shows its own "details coming soon".

const row = z.object({ label: z.string().min(1), value: z.string().min(1) });
const program = z.object({
  title: z.string().min(1),
  dates: z.string().min(1),
  description: z.string().default(""),
  times: z.array(row).default([]),
  prices: z.array(row).default([]),
  note: z.string().default(""),
});
const summerSchema = z.object({
  year: z.number().int(),
  intro: z.string().default(""),
  programs: z.array(program),
});

export type Summer = z.infer<typeof summerSchema>;
export type SummerProgramRow = z.infer<typeof program>;

/** The summer Jackie saved in the kiosk, or null when there is none (or no programs in it). */
export const getSummer = cache(async (): Promise<Summer | null> => {
  const parsed = summerSchema.safeParse((await getWebsiteDoc())?.summer);
  if (!parsed.success || parsed.data.programs.length === 0) return null;
  return parsed.data;
});

/** "Back-to-School Boot Camp and Music Camp", "A, B and C". */
export function listNames(names: string[]) {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}
