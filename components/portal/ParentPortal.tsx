"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  AlertCircle,
  CalendarDays,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  GraduationCap,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Phone,
  Receipt,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import { CallableError, callKiosk } from "@/lib/kiosk-functions";
import {
  finishPortalSignIn,
  isPortalLink,
  parentToken,
  rememberedEmail,
  sendPortalLink,
  signOutParent,
  watchParent,
} from "@/lib/parent-auth";
import { site } from "@/lib/site";
import { PortalSchedule, type Item as ScheduleItem } from "./PortalSchedule";
import {
  dateText,
  dayHeading,
  firstName,
  initialsOf,
  money,
  scheduleText,
  timeText,
  toIso,
  type Schedule,
} from "./format";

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
  // What is still owed. Missing until the kiosk functions that send it are deployed.
  balanceCents?: number;
  sentAt: string | null;
  paidAt: string | null;
  lines: { description: string; amountCents: number }[];
  payUrl: string | null;
};
type Child = {
  id: string;
  name: string;
  waiverSigned: boolean;
  classes: {
    name: string;
    schedule: Schedule;
    startDate: string | null;
    endDate: string | null;
    status: string;
  }[];
};
export type Overview = {
  family: { contactName: string | null; signedInAs: string };
  children: Child[];
  invoices: Invoice[];
  card: { status: "on_file" | "requested" | "none" };
};
type Stage =
  | "checking"
  | "signIn"
  | "confirmEmail"
  | "loading"
  | "overview"
  | "error";

const CLASS_STATUS: Record<string, string> = {
  pending_payment: "Starts once the registration fee is paid",
  waitlisted: "On the waitlist",
};
const CARD_STATUS = {
  on_file: "A card is on file.",
  requested:
    "We emailed you a link to add a card. Check your inbox, or give us a call.",
  none: "No card on file. Call us if you'd like to add one.",
};
const BAD_LINK =
  "That link didn't work. It may have expired or been used already. Send yourself a new one below.";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const owedOn = (inv: Invoice) =>
  inv.status === "paid" ? 0 : (inv.balanceCents ?? inv.totalCents);
// What was already paid on an invoice that is still open.
const paidOn = (inv: Invoice) =>
  inv.status === "paid" ? 0 : inv.totalCents - owedOn(inv);

const billLabel = (inv: Invoice) =>
  inv.number
    ? `Invoice ${inv.number}`
    : inv.kind === "registration"
      ? "Registration fee"
      : "Invoice";

export function ParentPortal() {
  const [stage, setStage] = useState<Stage>("checking");
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setStage("loading");
    setError("");
    try {
      setData(
        await callKiosk<Overview>("getParentOverview", {}, await parentToken()),
      );
      setStage("overview");
    } catch (err) {
      // permission-denied means this email isn't linked to a family yet.
      setError(
        err instanceof CallableError && err.code === "permission-denied"
          ? "We couldn't find a family for this email."
          : "We couldn't load your page. Please check your connection and try again.",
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
  if (stage === "overview" && data)
    return <Family data={data} onSignOut={signOut} />;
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
          <button
            type="button"
            className="btn-primary"
            onClick={() => void load()}
          >
            Try again
          </button>
          <button
            type="button"
            className="btn-outline"
            onClick={() => void signOut()}
          >
            Sign out
          </button>
        </div>
      </AuthFrame>
    );
  return (
    <div className="container-page pb-16 pt-28 sm:pt-36">
      <p
        role="status"
        className="flex items-center gap-2 text-base text-ink/80"
      >
        <Loader2
          className="h-4 w-4 animate-spin motion-reduce:animate-none"
          aria-hidden="true"
        />
        Loading…
      </p>
    </div>
  );
}

function AuthFrame({
  title,
  intro,
  side,
  children,
}: {
  title: string;
  intro?: ReactNode;
  side?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="bg-sand pb-16 pt-28 sm:pb-24 sm:pt-36">
      <div className="container-page grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_440px] lg:gap-x-16">
        <div className="lg:pt-6">
          <h1 className="text-4xl font-semibold sm:text-5xl">{title}</h1>
          {intro && (
            <p className="mt-3 max-w-lg text-lg text-ink/75">{intro}</p>
          )}
        </div>
        <div className="space-y-5 rounded-lg bg-cream p-6 sm:p-8 lg:row-span-2">
          {children}
        </div>
        <div className="space-y-8">
          {side}
          <p className="text-base text-ink/70">
            Questions?{" "}
            <a href={site.phoneHref} className="link-underline">
              Call {site.phone}
            </a>
          </p>
        </div>
      </div>
    </section>
  );
}

const PORTAL_HAS = [
  {
    icon: CalendarDays,
    title: "The schedule",
    text: "Each kid's classes, days off and Kairos events.",
  },
  { icon: Receipt, title: "Invoices", text: "See what's due and pay online." },
  {
    icon: GraduationCap,
    title: "Classes and waivers",
    text: "What each kid is signed up for.",
  },
];

function PortalHas() {
  return (
    <ul className="max-w-lg space-y-5">
      {PORTAL_HAS.map(({ icon: Icon, title, text }) => (
        <li key={title} className="flex gap-4">
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-cream text-forest-700"
          >
            <Icon className="h-5 w-5" />
          </span>
          <span>
            <span className="block font-semibold text-forest-900">{title}</span>
            <span className="block text-base text-ink/75">{text}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <div
      role="alert"
      className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-base text-red-800"
    >
      <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

const inputClass =
  "w-full rounded-lg border border-forest-300 bg-cream px-4 py-3 text-base text-ink outline-none transition-colors hover:border-forest-600 focus:border-forest-800 focus:ring-2 focus:ring-forest-600";

function EmailForm({
  id,
  busy,
  button,
  busyText,
  onSubmit,
}: {
  id: string;
  busy: boolean;
  button: string;
  busyText: string;
  onSubmit: (email: string) => void;
}) {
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
        <label
          htmlFor={id}
          className="mb-1.5 block text-sm font-medium text-ink/80"
        >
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
      <button
        type="submit"
        disabled={busy}
        className="btn-primary w-full py-3.5 text-base"
      >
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
      setError(
        "We couldn't send the link. Please try again, or give us a call.",
      );
    } finally {
      setBusy(false);
    }
  }

  if (sentTo)
    return (
      <AuthFrame
        title="Check your email"
        intro="Your sign-in link is on its way."
      >
        <div className="flex items-start gap-3 rounded-lg bg-forest-50 p-4">
          <Mail
            className="mt-0.5 h-5 w-5 shrink-0 text-forest-700"
            aria-hidden="true"
          />
          <p className="text-base">
            We sent a sign-in link to{" "}
            <span className="font-semibold">{sentTo}</span>. Open it on this
            device to see your family&apos;s page.
          </p>
        </div>
        <p className="text-sm text-ink/70">
          The link works once. Not there in a minute? Check spam, or send a new
          one.
        </p>
        <button
          type="button"
          className="btn-outline w-full"
          onClick={() => setSentTo("")}
        >
          Use a different email
        </button>
      </AuthFrame>
    );

  return (
    <AuthFrame
      title="Parent sign in"
      intro="Your family's page at Kairos: the schedule, your kids' classes, and invoices you can pay online."
      side={<PortalHas />}
    >
      {error && <Alert>{error}</Alert>}
      <EmailForm
        id="portal-email"
        busy={busy}
        button="Email me a sign-in link"
        busyText="Sending…"
        onSubmit={(e) => void send(e)}
      />
      <p className="text-sm text-ink/70">
        No password. We email you a fresh link each time you sign in.
      </p>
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
    <AuthFrame
      title="Confirm your email"
      intro="You opened the link on a different device. Enter the same email to finish signing in."
    >
      {error && <Alert>{error}</Alert>}
      <EmailForm
        id="portal-confirm-email"
        busy={busy}
        button="Sign in"
        busyText="Signing in…"
        onSubmit={(e) => void finish(e)}
      />
    </AuthFrame>
  );
}

function Card({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-lg border border-forest-100 bg-cream ${className}`}
    >
      {children}
    </div>
  );
}

function Summary({
  icon: Icon,
  label,
  value,
  note,
  noteTone = "muted",
  href,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  note?: string;
  noteTone?: "muted" | "due" | "ok";
  href?: string;
}) {
  const body = (
    <>
      <dt className="flex items-center gap-2 text-sm font-medium text-ink/70">
        <Icon className="h-4 w-4 text-forest-700" aria-hidden="true" />
        {label}
      </dt>
      <dd className="mt-1.5 truncate font-display text-xl font-semibold text-forest-900 sm:mt-2 sm:text-2xl">
        {value}
      </dd>
      {note && (
        <dd
          className={`mt-0.5 truncate text-sm ${noteTone === "due" ? "font-medium text-gold-600" : noteTone === "ok" ? "text-forest-700" : "text-ink/70"}`}
        >
          {note}
        </dd>
      )}
    </>
  );
  return href ? (
    <a
      href={href}
      className="block min-w-0 rounded-lg bg-cream p-4 transition-colors hover:bg-forest-50 sm:p-5"
    >
      {body}
    </a>
  ) : (
    <div className="min-w-0 rounded-lg bg-cream p-4 sm:p-5">{body}</div>
  );
}

const namesText = (names: string[]) =>
  names.length <= 2
    ? names.join(" and ")
    : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;

function nextUpSummary(next: ScheduleItem | null | false | undefined) {
  if (next === undefined) return { value: "Loading…", note: "" };
  if (next === false)
    return { value: "See below", note: "The schedule didn't load" };
  if (next === null)
    return { value: "Nothing yet", note: "Nothing in the next two weeks" };
  const when = [
    dayHeading(next.date, toIso(new Date())),
    next.startTime && timeText(next.startTime),
  ]
    .filter(Boolean)
    .join(", ");
  return {
    value: next.title,
    note:
      next.kind === "event"
        ? when
        : [when, next.childName].filter(Boolean).join(" · "),
  };
}

function Family({
  data,
  onSignOut,
}: {
  data: Overview;
  onSignOut: () => void;
}) {
  const [nextUp, setNextUp] = useState<ScheduleItem | null | false | undefined>(
    undefined,
  );
  const unpaid = data.invoices.filter((i) => i.status === "unpaid");
  const name = firstName(data.family.contactName);
  const owed = unpaid.reduce((sum, i) => sum + owedOn(i), 0);
  const kids = data.children.map((c) => firstName(c.name) || c.name);
  const classCount = data.children.reduce((n, c) => n + c.classes.length, 0);
  const toSign = data.children.filter((c) => !c.waiverSigned).length;
  const next = nextUpSummary(nextUp);

  return (
    <>
      <section className="bg-sand pb-10 pt-28 sm:pb-14 sm:pt-36">
        <div className="container-page">
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              <h1 className="text-4xl font-semibold sm:text-5xl">
                {name ? `Hi, ${name}` : "Your family"}
              </h1>
              <p className="mt-2 text-lg text-ink/75">
                {kids.length
                  ? `Here's everything for ${namesText(kids)} in one place.`
                  : "Here's your family's page."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 text-sm text-ink/70">
              <span className="break-all">
                Signed in as {data.family.signedInAs}
              </span>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex min-h-11 items-center gap-1.5 font-semibold text-forest-800 hover:text-forest-950 hover:underline"
              >
                <LogOut className="h-4 w-4" aria-hidden="true" />
                Sign out
              </button>
            </div>
          </div>
          <dl className="mt-8 grid gap-3 sm:grid-cols-3">
            <Summary
              icon={Wallet}
              label="Balance due"
              value={money(owed)}
              note={
                owed
                  ? `${unpaid.length} ${unpaid.length === 1 ? "invoice" : "invoices"} to pay`
                  : "You're all paid up"
              }
              noteTone={owed ? "due" : "ok"}
              href={owed ? "#portal-pay" : undefined}
            />
            <Summary
              icon={CalendarDays}
              label="Next up"
              value={next.value}
              note={next.note}
              href={nextUp ? "#portal-schedule" : undefined}
            />
            <Summary
              icon={Users}
              label={kids.length === 1 ? "Your student" : "Your kids"}
              value={kids.length ? namesText(kids) : "None yet"}
              note={
                toSign
                  ? `${toSign} ${toSign === 1 ? "waiver" : "waivers"} still to sign`
                  : `${classCount} ${classCount === 1 ? "class" : "classes"}`
              }
              noteTone={toSign ? "due" : "muted"}
              href={kids.length ? "#portal-kids" : undefined}
            />
          </dl>
        </div>
      </section>

      <div className="container-page grid gap-12 py-10 sm:py-14 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-14">
        <div className="min-w-0 space-y-12">
          <section aria-labelledby="portal-pay" className="scroll-mt-28">
            <h2 id="portal-pay" className="text-2xl font-semibold">
              {unpaid.length ? "Needs your attention" : "Payments"}
            </h2>
            {unpaid.length === 0 ? (
              <Card className="mt-4 flex items-center gap-3 bg-forest-50 p-5">
                <CheckCircle2
                  className="h-6 w-6 shrink-0 text-forest-600"
                  aria-hidden="true"
                />
                <p className="text-base font-medium">
                  Nothing to pay right now. Thank you!
                </p>
              </Card>
            ) : (
              <>
                <ul className="mt-4 space-y-4">
                  {unpaid.map((inv) => (
                    <li key={inv.id}>
                      <Card className="overflow-hidden border-gold-400">
                        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 p-5 sm:p-6">
                          <div>
                            <h3 className="font-display text-xl font-semibold">
                              {billLabel(inv)}
                            </h3>
                            {inv.sentAt && (
                              <p className="mt-0.5 text-sm text-ink/70">
                                Sent {dateText(inv.sentAt)}
                              </p>
                            )}
                          </div>
                          <div className="text-right">
                            <p className="font-display text-3xl font-semibold text-forest-900">
                              {money(owedOn(inv))}
                            </p>
                            <p className="text-sm font-medium text-gold-600">
                              Due
                            </p>
                          </div>
                        </div>
                        {inv.lines.length > 0 && (
                          <ul className="mx-5 divide-y divide-forest-100 border-t border-forest-100 text-sm sm:mx-6">
                            {inv.lines.map((line, i) => (
                              <li
                                key={i}
                                className="flex justify-between gap-4 py-2.5"
                              >
                                <span className="text-ink/80">
                                  {line.description}
                                </span>
                                <span className="shrink-0 tabular-nums">
                                  {money(line.amountCents)}
                                </span>
                              </li>
                            ))}
                            {paidOn(inv) > 0 && (
                              <li className="flex justify-between gap-4 py-2.5 font-medium text-forest-700">
                                <span>Already paid</span>
                                <span className="shrink-0 tabular-nums">
                                  {money(-paidOn(inv))}
                                </span>
                              </li>
                            )}
                          </ul>
                        )}
                        <div className="mt-2 flex flex-col gap-3 border-t border-forest-100 bg-sand/60 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
                          {inv.payUrl ? (
                            <>
                              <p className="flex items-center gap-2 text-sm text-ink/70">
                                <Lock
                                  className="h-4 w-4 shrink-0"
                                  aria-hidden="true"
                                />
                                Secure checkout by QuickBooks
                              </p>
                              <a
                                href={inv.payUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="btn-primary w-full py-3 text-base sm:w-auto"
                                aria-label={`Pay ${billLabel(inv)}, ${money(owedOn(inv))} (opens in a new tab)`}
                              >
                                Pay {money(owedOn(inv))}
                                <ExternalLink
                                  className="h-4 w-4"
                                  aria-hidden="true"
                                />
                              </a>
                            </>
                          ) : (
                            <p className="text-sm text-ink/70">
                              Pay from the invoice email, or give us a call.
                            </p>
                          )}
                        </div>
                      </Card>
                    </li>
                  ))}
                </ul>
                <p className="mt-3 text-sm text-ink/70">
                  Pay opens in a new tab. It can take a few minutes to show as
                  paid here.
                </p>
              </>
            )}
          </section>

          <PortalSchedule onNextUp={setNextUp} />

          <section aria-labelledby="portal-invoices">
            <h2 id="portal-invoices" className="text-2xl font-semibold">
              Invoice history
            </h2>
            <Card className="mt-4">
              {data.invoices.length === 0 ? (
                <p className="p-5 text-base text-ink/70">No invoices yet.</p>
              ) : (
                <ul className="divide-y divide-forest-100">
                  {data.invoices.map((inv) => {
                    const paid = inv.status === "paid";
                    const Icon = paid ? CheckCircle2 : Clock;
                    return (
                      <li
                        key={inv.id}
                        className="flex items-center gap-3 px-5 py-4"
                      >
                        <Icon
                          className={`h-5 w-5 shrink-0 ${paid ? "text-forest-600" : "text-gold-500"}`}
                          aria-hidden="true"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">
                            {billLabel(inv)}
                          </span>
                          <span className="block text-sm text-ink/70">
                            {paid
                              ? `Paid${inv.paidAt ? ` ${dateText(inv.paidAt)}` : ""}`
                              : `Sent ${dateText(inv.sentAt)}`}
                          </span>
                        </span>
                        <span className="text-right">
                          <span className="block font-semibold tabular-nums">
                            {money(paid ? inv.totalCents : owedOn(inv))}
                          </span>
                          <span
                            className={`block text-sm font-medium ${paid ? "text-forest-700" : "text-gold-600"}`}
                          >
                            {paid ? "Paid" : "Due"}
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          </section>
        </div>

        <aside className="space-y-12" aria-label="Your family">
          <section aria-labelledby="portal-kids" className="scroll-mt-28">
            <h2 id="portal-kids" className="text-2xl font-semibold">
              {kids.length === 1 ? "Your student" : "Your kids"}
            </h2>
            <div className="mt-4 space-y-4">
              {data.children.length === 0 && (
                <Card className="p-5">
                  <p className="text-base text-ink/70">
                    We don&apos;t have any students on file for this email yet.
                  </p>
                </Card>
              )}
              {data.children.map((child) => (
                <Card key={child.id}>
                  <div className="flex items-center gap-3 p-5">
                    <span
                      aria-hidden="true"
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-forest-800 font-display text-lg font-semibold text-cream"
                    >
                      {initialsOf(child.name)}
                    </span>
                    <span className="min-w-0">
                      <span className="block font-display text-lg font-semibold">
                        {child.name}
                      </span>
                      {child.waiverSigned ? (
                        <span className="flex items-center gap-1 text-sm text-forest-700">
                          <CheckCircle2
                            className="h-4 w-4"
                            aria-hidden="true"
                          />{" "}
                          Waiver signed
                        </span>
                      ) : (
                        <span className="flex items-center gap-1 text-sm font-medium text-gold-600">
                          <AlertCircle className="h-4 w-4" aria-hidden="true" />{" "}
                          Waiver not signed yet
                        </span>
                      )}
                    </span>
                  </div>
                  {child.classes.length === 0 ? (
                    <p className="border-t border-forest-100 px-5 py-4 text-sm text-ink/70">
                      No current classes.
                    </p>
                  ) : (
                    <ul className="divide-y divide-forest-100 border-t border-forest-100">
                      {child.classes.map((cls, i) => (
                        <li
                          key={`${cls.name}-${i}`}
                          className="flex gap-3 px-5 py-3.5"
                        >
                          <GraduationCap
                            className="mt-0.5 h-5 w-5 shrink-0 text-forest-600"
                            aria-hidden="true"
                          />
                          <span className="min-w-0">
                            <span className="block font-medium">
                              {cls.name}
                            </span>
                            {scheduleText(cls.schedule) && (
                              <span className="block text-sm text-ink/70">
                                {scheduleText(cls.schedule)}
                              </span>
                            )}
                            {CLASS_STATUS[cls.status] && (
                              <span className="block text-sm font-medium text-gold-600">
                                {CLASS_STATUS[cls.status]}
                              </span>
                            )}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </Card>
              ))}
            </div>
          </section>

          <section aria-labelledby="portal-account">
            <h2 id="portal-account" className="text-2xl font-semibold">
              Your account
            </h2>
            <Card className="mt-4 divide-y divide-forest-100">
              <div className="flex items-start gap-3 p-5">
                <CreditCard
                  className="mt-0.5 h-5 w-5 shrink-0 text-forest-700"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-medium">Card on file</p>
                  <p className="text-sm text-ink/75">
                    {CARD_STATUS[data.card.status] ?? CARD_STATUS.none}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3 p-5">
                <Phone
                  className="mt-0.5 h-5 w-5 shrink-0 text-forest-700"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-medium">Something look wrong?</p>
                  <p className="text-sm text-ink/75">
                    <a href={site.phoneHref} className="link-underline">
                      Call {site.phone}
                    </a>{" "}
                    or{" "}
                    <a href={site.emailHref} className="link-underline">
                      email us
                    </a>
                    .
                  </p>
                </div>
              </div>
            </Card>
          </section>
        </aside>
      </div>
    </>
  );
}
