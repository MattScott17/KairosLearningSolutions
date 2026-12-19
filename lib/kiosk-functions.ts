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
    message: string
  ) {
    super(message);
    this.name = "CallableError";
  }
}

export async function callKiosk<T>(name: string, data: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${kioskFunctionsBase()}/${name}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ data }),
    });
  } catch {
    throw new CallableError("unavailable", "Network error");
  }

  const body = (await res.json().catch(() => null)) as {
    result?: T;
    error?: { status?: string; message?: string };
  } | null;

  if (res.ok && body && "result" in body) return body.result as T;

  const status = body?.error?.status || (res.status === 429 ? "RESOURCE_EXHAUSTED" : "INTERNAL");
  throw new CallableError(status.toLowerCase().replace(/_/g, "-"), body?.error?.message || "");
}
