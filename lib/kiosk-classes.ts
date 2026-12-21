import { kioskFunctionsBase } from "@/lib/kiosk-functions";

/** One class as the kiosk's public listOpenClasses callable describes it (classViews.publicClassView). */
export type OpenClass = {
  id: string;
  name: string;
  description: string;
  subject: string;
  grades: string;
  schedule: string;
  dates: string;
  price: string;
  billing: string;
  registrationFee: string | null;
  isFull: boolean;
};

export type OpenClassList = { classes: OpenClass[]; invoicing: boolean };

/** How long the server keeps a class list before asking the kiosk again, in seconds. */
export const CLASS_LIST_REVALIDATE = 300;

/**
 * The open classes, read on the server for the Classes page so the list is in the HTML.
 *
 * The answer is cached for CLASS_LIST_REVALIDATE seconds, so the kiosk sees about one call every
 * five minutes no matter how many people open the page, well under listOpenClasses' rate limit.
 * Only successful answers are cached. Returns null when the kiosk can't be reached or refuses, and
 * the page shows a "call us" fallback instead.
 *
 * KIOSK_FUNCTIONS_URL (server only) points the page somewhere else, e.g. a test double. It falls
 * back to the same base the browser uses.
 */
export async function fetchOpenClasses(): Promise<OpenClassList | null> {
  const base = (process.env.KIOSK_FUNCTIONS_URL || kioskFunctionsBase()).replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/listOpenClasses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data: {} }),
      cache: "force-cache",
      next: { revalidate: CLASS_LIST_REVALIDATE, tags: ["kiosk-classes"] },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { result?: Partial<OpenClassList> } | null;
    const classes = body?.result?.classes;
    if (!Array.isArray(classes)) return null;
    return { classes: classes.filter(isOpenClass), invoicing: Boolean(body?.result?.invoicing) };
  } catch {
    return null;
  }
}

function isOpenClass(c: unknown): c is OpenClass {
  const o = c as Record<string, unknown> | null;
  return Boolean(o) && typeof o!.id === "string" && typeof o!.name === "string";
}
