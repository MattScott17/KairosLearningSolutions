"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, CreditCard, ExternalLink, Loader2, Mail } from "lucide-react";
import { CallableError, callKiosk } from "@/lib/kiosk-functions";
import { finishPortalSignIn, isPortalLink, parentToken, rememberedEmail, sendPortalLink, signOutParent, watchParent } from "@/lib/parent-auth";
import { site } from "@/lib/site";
import { PortalSchedule } from "./PortalSchedule";
import { dateText, firstName, initialsOf, money, scheduleText, type Schedule } from "./format";

// The parent portal. Parents sign in with an emailed link (no passwords anywhere), then see one
// page: what needs paying, the schedule, their kids and classes, invoices, and card on file. All
// data comes from the kiosk's getParentOverview and getParentCalendar, which only ever return the
// signed-in parent's own family.

type Invoice = {
  id: string;
  number: string | null;
  kind: "registration" | "tuition";
  status: "unpaid" | "paid";
  totalCents: number;
  sentAt: string | null;
  paidAt: string | null;
  lines: { description: string; amountCents: number }[];
  payUrl: string | null;
};
type Child = {
  id: string;
  name: string;
  waiverSigned: boolean;
  classes: { name: string; schedule: Schedule; startDate: string | null; endDate: string | null; status: string }[];
};
export type Overview = {
  family: { contactName: string | null; signedInAs: string };
  children: Child[];
  invoices: Invoice[];
  card: { status: "on_file" | "requested" | "none" };
};
type Stage = "checking" | "signIn" | "confirmEmail" | "loading" | "overview" | "error";

const CLASS_STATUS: Record<string, string> = {
  pending_payment: "Starts once the registration fee is paid",
  waitlisted: "On the waitlist",
};
const CARD_STATUS = {
  on_file: "A card is on file.",
  requested: "We emailed you a link to add a card. Check your inbox, or give us a call.",
  none: "No card on file. Call us if you'd like to add one.",
};
const BAD_LINK = "That link didn't work. It may have expired or been used already. Send yourself a new one below.";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const billLabel = (inv: Invoice) => (inv.number ? `Invoice ${inv.number}` : inv.kind === "registration" ? "Registration fee" : "Invoice");

export function ParentPortal() {
  const [stage, setStage] = useState<Stage>("checking");
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setStage("loading");
    setError("");
    try {
      setData(await callKiosk<Overview>("getParentOverview", {}, await parentToken()));
      setStage("overview");
    } catch (err) {
      // permission-denied means this email isn't linked to a family yet.
      setError(
        err instanceof CallableError && err.code === "permission-denied"
          ? "We couldn't find a family for this email."
          : "We couldn't load your page. Please check your connection and try again."
      );
      setStage("error");
    }
  }, []);

  useEffect(() => {
    let waitingForEmail = false;
    let unsubscribe = () => {};
    let live = true;
    (async () => {
      if (isPortalLink()) {
        const email = rememberedEmail();
        if (!email) waitingForEmail = true;
        else {
          try {
            await finishPortalSignIn(email);
          } catch {
            setError(BAD_LINK);
            window.history.replaceState(null, "", "/portal");
          }
        }
      }
      if (!live) return;
      if (waitingForEmail) {
        setStage("confirmEmail");
        return;
      }
      unsubscribe = watchParent((user) => {
        if (user) void load();
        else setStage("signIn");
      });
    })();
    return () => {
      live = false;
      unsubscribe();
    };
  }, [load]);

  async function signOut() {
    await signOutParent();
    setData(null);
    setError("");
    setStage("signIn");
  }

  if (stage === "signIn") return <SignIn initialError={error} />;
  if (stage === "confirmEmail") return <ConfirmEmail onDone={load} />;
  if (stage === "overview" && data) return <Family data={data} onSignOut={signOut} />;
  if (stage === "error")
    return (
      <AuthFrame title="Something went wrong">
        <Alert>{error}</Alert>
        <p className="text-base text-ink/80">
          Call us at{" "}
          <a href={site.phoneHref} className="link-underline">
            {site.phone}
          </a>{" "}
          and we&apos;ll get your email linked.
        </p>
        <div className="flex flex-wrap gap-3">
          <button type="button" className="btn-primary" onClick={() => void load()}>
            Try again
          </button>
          <button type="button" className="btn-outline" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </AuthFrame>
    );
  return (
    <div className="container-page py-16">
      <p role="status" className="flex items-center gap-2 text-base text-ink/80">
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Loading…
      </p>
    </div>
  );
}

function AuthFrame({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section className="bg-sand py-14 sm:py-20">
      <div className="container-page">
        <div className="mx-auto max-w-md rounded-lg bg-cream p-6 sm:p-8">
          <h1 className="text-3xl font-semibold">{title}</h1>
          {intro && <p className="mt-2 text-base text-ink/75">{intro}</p>}
          <div className="mt-6 space-y-5">{children}</div>
        </div>
        <p className="mx-auto mt-6 max-w-md text-center text-sm text-ink/70">
          Questions?{" "}
          <a href={site.phoneHref} className="link-underline">
            Call {site.phone}
          </a>
        </p>
      </div>
    </section>
  );
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-base text-red-800">
      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

const inputClass =
  "w-full rounded-lg border border-forest-300 bg-cream px-4 py-3 text-base text-ink outline-none transition-colors hover:border-forest-600 focus:border-forest-800 focus:ring-2 focus:ring-forest-600";

function EmailForm({ id, busy, button, busyText, onSubmit }: { id: string; busy: boolean; button: string; busyText: string; onSubmit: (email: string) => void }) {
  const [email, setEmail] = useState("");
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onSubmit(email);
      }}
      className="space-y-4"
    >
      <div>
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink/80">
          Email
        </label>
        <input
          id={id}
          type="email"
          inputMode="email"
          autoComplete="email"
          placeholder="The email you gave Kairos"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className={inputClass}
        />
      </div>
      <button type="submit" disabled={busy} className="btn-primary w-full py-3.5 text-base">
        {busy ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {busyText}
          </>
        ) : (
          button
        )}
      </button>
    </form>
  );
}

function SignIn({ initialError }: { initialError: string }) {
  const [sentTo, setSentTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(initialError);

  async function send(email: string) {
    if (!EMAIL_RE.test(email.trim())) {
      setError("Enter the email address you gave us.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await sendPortalLink(email);
      setSentTo(email.trim());
    } catch {
      setError("We couldn't send the link. Please try again, or give us a call.");
    } finally {
      setBusy(false);
    }
  }

  if (sentTo)
    return (
      <AuthFrame title="Check your email">
        <div className="flex items-start gap-3 rounded-lg bg-forest-50 p-4">
          <Mail className="mt-0.5 h-5 w-5 shrink-0 text-forest-700" aria-hidden="true" />
          <p className="text-base">
            We sent a sign-in link to <span className="font-semibold">{sentTo}</span>. Open it on this device to see your family&apos;s page.
          </p>
        </div>
        <p className="text-sm text-ink/70">The link works once. Not there in a minute? Check spam, or send a new one.</p>
        <button type="button" className="btn-outline w-full" onClick={() => setSentTo("")}>
          Use a different email
        </button>
      </AuthFrame>
    );

  return (
    <AuthFrame title="Parent sign in" intro="See your kids' classes and the schedule, and pay invoices.">
      {error && <Alert>{error}</Alert>}
      <EmailForm id="portal-email" busy={busy} button="Email me a sign-in link" busyText="Sending…" onSubmit={(e) => void send(e)} />
      <p className="text-sm text-ink/70">No password. We email you a fresh link each time you sign in.</p>
    </AuthFrame>
  );
}

function ConfirmEmail({ onDone }: { onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function finish(email: string) {
    setBusy(true);
    setError("");
    try {
      await finishPortalSignIn(email);
      onDone();
    } catch {
      setError(BAD_LINK);
      setBusy(false);
    }
  }
  return (
    <AuthFrame title="Confirm your email" intro="You opened the link on a different device. Enter the same email to finish signing in.">
      {error && <Alert>{error}</Alert>}
      <EmailForm id="portal-confirm-email" busy={busy} button="Sign in" busyText="Signing in…" onSubmit={(e) => void finish(e)} />
    </AuthFrame>
  );
}

function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-lg border border-forest-100 ${className}`}>{children}</div>;
}

function Family({ data, onSignOut }: { data: Overview; onSignOut: () => void }) {
  const unpaid = data.invoices.filter((i) => i.status === "unpaid");
  const name = firstName(data.family.contactName);
  const owed = unpaid.reduce((sum, i) => sum + i.totalCents, 0);

  return (
    <>
      <section className="bg-sand py-10 sm:py-14">
        <div className="container-page flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-4xl font-semibold sm:text-5xl">{name ? `Hi, ${name}` : "Your family"}</h1>
            <p className="mt-2 text-base text-ink/70">Signed in as {data.family.signedInAs}</p>
          </div>
          <button type="button" className="btn-outline" onClick={onSignOut}>
            Sign out
          </button>
        </div>
      </section>

      <div className="container-page grid gap-10 py-10 sm:py-14 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-14">
        <div className="min-w-0 space-y-12">
          <section aria-labelledby="portal-pay">
            <h2 id="portal-pay" className="text-2xl font-semibold">
              {unpaid.length ? "Needs your attention" : "Payments"}
            </h2>
            {unpaid.length === 0 ? (
              <Card className="mt-4 flex items-center gap-3 bg-forest-50 p-5">
                <CheckCircle2 className="h-6 w-6 shrink-0 text-forest-600" aria-hidden="true" />
                <p className="text-base font-medium">You&apos;re all paid up.</p>
              </Card>
            ) : (
              <>
                <p className="mt-1 text-base text-ink/75">
                  {money(owed)} due across {unpaid.length} {unpaid.length === 1 ? "invoice" : "invoices"}.
                </p>
                <ul className="mt-4 space-y-4">
                  {unpaid.map((inv) => (
                    <li key={inv.id}>
                      <Card className="border-2 border-gold-400 p-5 sm:p-6">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <h3 className="font-display text-xl font-semibold">{billLabel(inv)}</h3>
                          <span className="font-display text-2xl font-semibold text-forest-900">{money(inv.totalCents)}</span>
                        </div>
                        {inv.sentAt && <p className="mt-0.5 text-sm text-ink/70">Sent {dateText(inv.sentAt)}</p>}
                        {inv.lines.length > 0 && (
                          <ul className="mt-4 divide-y divide-forest-100 border-y border-forest-100 text-sm">
                            {inv.lines.map((line, i) => (
                              <li key={i} className="flex justify-between gap-4 py-2">
                                <span className="text-ink/80">{line.description}</span>
                                <span className="shrink-0">{money(line.amountCents)}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                        <div className="mt-5">
                          {inv.payUrl ? (
                            <a
                              href={inv.payUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="btn-primary w-full py-3.5 text-base sm:w-auto"
                              aria-label={`Pay ${billLabel(inv)}, ${money(inv.totalCents)} (opens in a new tab)`}
                            >
                              Pay {money(inv.totalCents)}
                              <ExternalLink className="h-4 w-4" aria-hidden="true" />
                            </a>
                          ) : (
                            <p className="text-sm text-ink/70">Pay from the invoice email, or give us a call.</p>
                          )}
                        </div>
                      </Card>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-sm text-ink/70">Pay opens QuickBooks&apos; secure checkout in a new tab. It can take a few minutes to show as paid here.</p>
              </>
            )}
          </section>

          <PortalSchedule />

          <section aria-labelledby="portal-invoices">
            <h2 id="portal-invoices" className="text-2xl font-semibold">
              Invoices
            </h2>
            <Card className="mt-4">
              {data.invoices.length === 0 ? (
                <p className="p-5 text-base text-ink/70">No invoices yet.</p>
              ) : (
                <ul className="divide-y divide-forest-100">
                  {data.invoices.map((inv) => (
                    <li key={inv.id} className="flex items-center justify-between gap-4 px-5 py-4">
                      <span>
                        <span className="block font-medium">{billLabel(inv)}</span>
                        <span className="block text-sm text-ink/70">
                          {inv.status === "paid" ? `Paid${inv.paidAt ? ` ${dateText(inv.paidAt)}` : ""}` : `Sent ${dateText(inv.sentAt)}`}
                        </span>
                      </span>
                      <span className="text-right">
                        <span className="block font-semibold">{money(inv.totalCents)}</span>
                        <span className={`block text-sm font-medium ${inv.status === "paid" ? "text-forest-700" : "text-gold-600"}`}>
                          {inv.status === "paid" ? "Paid" : "Due"}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </section>
        </div>

        <aside className="space-y-10" aria-label="Your family">
          <section aria-labelledby="portal-kids">
            <h2 id="portal-kids" className="text-2xl font-semibold">
              Your kids
            </h2>
            <div className="mt-4 space-y-4">
              {data.children.length === 0 && (
                <Card className="p-5">
                  <p className="text-base text-ink/70">We don&apos;t have any students on file for this email yet.</p>
                </Card>
              )}
              {data.children.map((child) => (
                <Card key={child.id} className="bg-sand/60 p-5">
                  <div className="flex items-center gap-3">
                    <span aria-hidden="true" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-forest-800 font-display text-lg font-semibold text-cream">
                      {initialsOf(child.name)}
                    </span>
                    <span>
                      <span className="block font-display text-lg font-semibold">{child.name}</span>
                      {child.waiverSigned ? (
                        <span className="flex items-center gap-1 text-sm text-forest-700">
                          <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Waiver signed
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-sm font-medium text-gold-600">
                          <AlertCircle className="h-4 w-4" aria-hidden="true" /> Waiver not signed yet
                        </span>
                      )}
                    </span>
                  </div>
                  {child.classes.length === 0 ? (
                    <p className="mt-3 text-sm text-ink/70">No current classes.</p>
                  ) : (
                    <ul className="mt-4 space-y-3 border-t border-forest-200/70 pt-3">
                      {child.classes.map((cls, i) => (
                        <li key={`${cls.name}-${i}`}>
                          <span className="block font-medium">{cls.name}</span>
                          {scheduleText(cls.schedule) && <span className="block text-sm text-ink/70">{scheduleText(cls.schedule)}</span>}
                          {CLASS_STATUS[cls.status] && <span className="block text-sm font-medium text-gold-600">{CLASS_STATUS[cls.status]}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              ))}
            </div>
          </section>

          <section aria-labelledby="portal-card">
            <h2 id="portal-card" className="text-2xl font-semibold">
              Card on file
            </h2>
            <Card className="mt-4 flex items-start gap-3 p-5">
              <CreditCard className="mt-0.5 h-5 w-5 shrink-0 text-forest-700" aria-hidden="true" />
              <p className="text-base">{CARD_STATUS[data.card.status] ?? CARD_STATUS.none}</p>
            </Card>
          </section>

          <p className="text-sm text-ink/70">
            Something look wrong?{" "}
            <a href={site.phoneHref} className="link-underline">
              Call {site.phone}
            </a>{" "}
            or{" "}
            <a href={site.emailHref} className="link-underline">
              email us
            </a>
            .
          </p>
        </aside>
      </div>
    </>
  );
}
