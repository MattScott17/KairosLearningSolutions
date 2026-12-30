import { cache } from "react";

// The kiosk's public settings/website Firestore doc: what Jackie sets in the kiosk under
// Admin > Website (business hours, school calendar). Read on the server through the Firestore
// REST API (the doc is public-read in kiosk/firestore.rules), cached five minutes. Each section
// has its own built-in fallback, so a missing doc or a Firestore outage never blanks the site.

const PROJECT = "kairostimetracker";
const DEFAULT_DOCS = `https://firestore.googleapis.com/v1/projects/${PROJECT}/databases/(default)/documents`;

type FsValue = {
  stringValue?: string;
  nullValue?: null;
  booleanValue?: boolean;
  integerValue?: string;
  doubleValue?: number;
  timestampValue?: string;
  arrayValue?: { values?: FsValue[] };
  mapValue?: { fields?: Record<string, FsValue> };
};

/** Turns a Firestore REST value into plain JSON. */
export function fromFirestore(v: FsValue | undefined): unknown {
  if (!v) return undefined;
  if ("stringValue" in v) return v.stringValue;
  if ("nullValue" in v) return null;
  if ("booleanValue" in v) return v.booleanValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("timestampValue" in v) return v.timestampValue;
  if (v.arrayValue) return (v.arrayValue.values ?? []).map(fromFirestore);
  if (v.mapValue) {
    return Object.fromEntries(Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, fromFirestore(x)]));
  }
  return undefined;
}

/** The doc's fields as plain JSON, or null when it doesn't exist or can't be read. Once per render. */
export const getWebsiteDoc = cache(async (): Promise<Record<string, unknown> | null> => {
  const base = (process.env.KIOSK_FIRESTORE_URL || DEFAULT_DOCS).replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}/settings/website`, {
      cache: "force-cache",
      next: { revalidate: 300, tags: ["kiosk-website"] },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { fields?: Record<string, FsValue> };
    return (fromFirestore({ mapValue: { fields: body.fields ?? {} } }) as Record<string, unknown>) ?? null;
  } catch {
    return null;
  }
});
