/**
 * Calls the TimeKiosk Firebase callables (kiosk/functions) from the browser.
 *
 * Parent pages on this site use the same backend as the kiosk app. A callable is a plain HTTPS
 * POST of `{ data }` that answers `{ result }` or `{ error: { status, message } }`, so this talks
 * to it with fetch instead of pulling in the Firebase SDK. Calls go straight from the visitor's
 * browser, never through a Next route, because the public callables rate limit by caller IP.
 *
 * NEXT_PUBLIC_KIOSK_FUNCTIONS_URL points somewhere else, e.g. the local emulator at
 * http://127.0.0.1:5001/demo-kairos/us-central1.
 */
const DEFAULT_BASE = "https://us-central1-kairostimetracker.cloudfunctions.net";

export function kioskFunctionsBase() {
  return (process.env.NEXT_PUBLIC_KIOSK_FUNCTIONS_URL || DEFAULT_BASE).replace(/\/+$/, "");
}

/** A refusal from a callable. `code` matches the server's HttpsError code, e.g. "not-found". */
export class CallableError extends Error {
  constructor(
    public code: string,
    message: string,
    /** Extra data the server attached, e.g. `{ fields: { email: "..." } }` for a form refusal. */
    public details: unknown = undefined
  ) {
    super(message);
    this.name = "CallableError";
  }

  /** Per-field messages a callable sent with an invalid-argument refusal. */
  get fields(): Record<string, string> {
    const fields = (this.details as { fields?: unknown } | undefined)?.fields;
    if (!fields || typeof fields !== "object") return {};
    return Object.fromEntries(Object.entries(fields).filter(([, v]) => typeof v === "string")) as Record<string, string>;
  }
}

/** `idToken` signs the call in as a Firebase Auth user (the parent portal); public pages leave it out. */
export async function callKiosk<T>(name: string, data: unknown, idToken?: string | null): Promise<T> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  let res: Response;
  try {
    res = await fetch(`${kioskFunctionsBase()}/${name}`, {
      method: "POST",
      headers,
      body: JSON.stringify({ data }),
    });
  } catch {
    throw new CallableError("unavailable", "Network error");
  }

  const body = (await res.json().catch(() => null)) as {
    result?: T;
    error?: { status?: string; message?: string; details?: unknown };
  } | null;

  if (res.ok && body && "result" in body) return body.result as T;

  const status = body?.error?.status || (res.status === 429 ? "RESOURCE_EXHAUSTED" : "INTERNAL");
  throw new CallableError(status.toLowerCase().replace(/_/g, "-"), body?.error?.message || "", body?.error?.details);
}
