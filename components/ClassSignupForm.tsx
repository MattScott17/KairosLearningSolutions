"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle, CalendarDays, Check, CheckCircle2, ChevronDown, Clock, GraduationCap, Loader2 } from "lucide-react";
import { CallableError, callKiosk } from "@/lib/kiosk-functions";
import { site } from "@/lib/site";
import type { OpenClass, OpenClassList } from "@/lib/kiosk-classes";

// Class sign-up. The classes come live from the kiosk (listOpenClasses), where Jackie sets them
// up, and a sign-up lands in the kiosk's registration inbox (submitRegistration) for the office to
// approve. Nothing is enrolled, charged or emailed from this page. The server checks everything
// again; the checks here only save a round trip.

export type { OpenClass };
type ClassList = OpenClassList;
type FieldKey = "classIds" | "contactName" | "email" | "contactPhone" | "studentName";

export const MAX_CLASSES = 5;
const FIELD_IDS: [FieldKey, string][] = [
  ["classIds", "reg-class-0"],
  ["contactName", "reg-contact-name"],
  ["email", "reg-email"],
  ["contactPhone", "reg-phone"],
  ["studentName", "reg-student-name"],
];

const inputBase =
  "w-full rounded-lg border bg-cream scroll-mt-24 px-4 py-3 text-base text-ink outline-none sm:text-sm transition-colors focus:border-forest-800 focus:ring-2 focus:ring-forest-600";

const firstWord = (name: string) => name.trim().split(/\s+/)[0] || "";

export function ClassSignupForm() {
  const [list, setList] = useState<ClassList | null>(null);
  const [loadStatus, setLoadStatus] = useState<"loading" | "ok" | "load_failed" | "rate_limited">("loading");

  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [contactPhone, setContactPhone] = useState("");
  const [studentName, setStudentName] = useState("");
  const [classIds, setClassIds] = useState<string[]>([]);
  const [openCards, setOpenCards] = useState<string[]>([]);
  const [website, setWebsite] = useState("");

  const [errors, setErrors] = useState<Partial<Record<FieldKey, string>>>({});
  const [banner, setBanner] = useState<{ text: string; call: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState<{ parentFirst: string; student: string } | null>(null);
  const bannerRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLHeadingElement>(null);
  const focusFirstClass = useRef(false);

  const load = useCallback(async () => {
    setLoadStatus("loading");
    try {
      const result = await callKiosk<ClassList>("listOpenClasses", {});
      const classes = Array.isArray(result?.classes) ? result.classes : [];
      setList({ classes, invoicing: Boolean(result?.invoicing) });
      setLoadStatus("ok");
      // The Classes page links here as /register?class=<id>: start with that class picked.
      const preset = new URLSearchParams(window.location.search).get("class");
      if (preset && classes.some((c) => c.id === preset)) {
        setClassIds((prev) => (prev.length > 0 ? prev : [preset]));
        setOpenCards((prev) => (prev.includes(preset) ? prev : [...prev, preset]));
      }
    } catch (err) {
      setLoadStatus(err instanceof CallableError && err.code === "resource-exhausted" ? "rate_limited" : "load_failed");
    }
  }, []);

  useEffect(() => {
    // Fetching from an external system on mount is what an effect is for; load() sets state
    // only after the request answers.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  // Typed answers would be lost on a stray back swipe, so ask first.
  const dirty =
    !submitted &&
    (contactName.trim() !== "" || email.trim() !== "" || contactPhone.trim() !== "" || studentName.trim() !== "" || classIds.length > 0);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  useEffect(() => {
    if (submitted) doneRef.current?.focus();
    else if (focusFirstClass.current) {
      focusFirstClass.current = false;
      document.getElementById("reg-class-0")?.focus();
    }
  }, [submitted]);

  const clear = (key: FieldKey) =>
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });

  function showProblems(errs: Partial<Record<FieldKey, string>>, text: string) {
    setErrors(errs);
    setBanner({ text, call: false });
    const hit = FIELD_IDS.find(([key]) => errs[key]);
    const el = hit ? document.getElementById(hit[1]) : null;
    if (el) {
      el.scrollIntoView({ behavior: "smooth", block: "center" });
      el.focus({ preventScroll: true });
    } else {
      requestAnimationFrame(() => bannerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
    }
  }

  function toggleClass(id: string) {
    clear("classIds");
    setClassIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : prev.length >= MAX_CLASSES ? prev : [...prev, id]));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const errs: Partial<Record<FieldKey, string>> = {};
    if (classIds.length < 1) errs.classIds = "Choose at least one class.";
    if (!contactName.trim()) errs.contactName = "Enter your name.";
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) errs.email = "Enter a valid email address.";
    if (!studentName.trim()) errs.studentName = "Enter your child's name.";
    if (Object.keys(errs).length) {
      showProblems(errs, "Please check the highlighted answers and try again.");
      return;
    }

    setErrors({});
    setBanner(null);
    setSubmitting(true);
    try {
      await callKiosk("submitRegistration", {
        email: email.trim(),
        contactName: contactName.trim(),
        contactPhone: contactPhone.trim(),
        studentName: studentName.trim(),
        classIds,
        website,
      });
      setSubmitted({ parentFirst: firstWord(contactName), student: studentName.trim() });
      window.scrollTo({ top: 0 });
    } catch (err) {
      const e = err instanceof CallableError ? err : new CallableError("internal", "");
      // Only these two codes carry a message written for the visitor.
      const safe = e.code === "invalid-argument" || e.code === "resource-exhausted";
      const fields = e.fields as Partial<Record<FieldKey, string>>;
      if (Object.keys(fields).length) showProblems(fields, safe && e.message ? e.message : "Please check the highlighted answers and try again.");
      else if (safe && e.message) {
        setBanner({ text: e.message, call: false });
        requestAnimationFrame(() => bannerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
      } else {
        setBanner({ text: "We couldn't send your sign-up. Please check your connection and try again, or give us a call.", call: true });
        requestAnimationFrame(() => bannerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
      }
    } finally {
      setSubmitting(false);
    }
  }

  function signUpAnother() {
    // Keep the parent's details; a second child is the usual reason.
    setStudentName("");
    setClassIds([]);
    setWebsite("");
    setErrors({});
    setBanner(null);
    focusFirstClass.current = true;
    setSubmitted(null);
    window.scrollTo({ top: 0 });
  }

  const call = (
    <a href={site.phoneHref} className="link-underline inline-flex min-h-11 items-center">
      Call {site.phone}
    </a>
  );

  if (loadStatus === "loading") {
    return (
      <p role="status" className="flex items-center gap-2 text-base text-ink/80">
        <Loader2 className="h-4 w-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Loading classes…
      </p>
    );
  }

  if (loadStatus !== "ok" || !list) {
    return (
      <div className="max-w-2xl rounded-lg border border-gold-400 bg-sand p-8 sm:p-10">
        <h2 className="text-2xl font-semibold">Something went wrong</h2>
        <p className="prose-kairos mt-3 max-w-xl text-base">
          {loadStatus === "rate_limited"
            ? "Too many tries from this connection. Please wait a few minutes, then try again."
            : "We couldn't load the class list. Please check your internet connection and try again."}
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-4">
          <button type="button" className="btn-primary" onClick={() => void load()}>
            Try again
          </button>
          {call}
        </div>
      </div>
    );
  }

  if (submitted) {
    return (
      <div role="status" className="max-w-2xl rounded-lg border border-forest-200 bg-forest-50 p-8 sm:p-10">
        <CheckCircle2 className="h-10 w-10 text-forest-600" aria-hidden="true" />
        <h2 ref={doneRef} tabIndex={-1} className="mt-4 text-3xl font-semibold outline-none">
          We got your sign-up. Thank you!
        </h2>
        <p className="prose-kairos mt-3 max-w-xl text-base sm:text-lg">
          Thanks, {submitted.parentFirst}. We have {submitted.student}&apos;s sign-up. I look at every one myself and will get back to you within
          1 to 2 business days about your spot and any fees.
        </p>
        <button type="button" className="btn-outline mt-6" onClick={signUpAnother}>
          Sign up another child
        </button>
      </div>
    );
  }

  if (list.classes.length === 0) {
    return (
      <div className="max-w-2xl rounded-lg border border-forest-200 p-8 sm:p-10">
        <h2 className="text-2xl font-semibold">No classes are open for sign-up right now</h2>
        <p className="prose-kairos mt-3 max-w-xl text-base">
          New classes go up here as soon as they&apos;re ready. In the meantime, call or email me and I&apos;ll tell you what&apos;s coming.
        </p>
        <div className="mt-4 flex flex-wrap items-center gap-x-6">
          {call}
          <a href={site.emailHref} className="link-underline inline-flex min-h-11 items-center">
            Send an email
          </a>
          <Link href="/services" className="link-underline inline-flex min-h-11 items-center">
            See all programs
          </Link>
        </div>
      </div>
    );
  }

  const atLimit = classIds.length >= MAX_CLASSES;
  const picked = list.classes.filter((c) => classIds.includes(c.id));
  const fee = picked.find((c) => c.registrationFee)?.registrationFee ?? null;

  const errorText = (key: FieldKey, id: string) =>
    errors[key] ? (
      <p id={id} className="mt-1.5 flex items-start gap-1.5 text-sm font-medium text-red-700">
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span>
          <span className="sr-only">Error: </span>
          {errors[key]}
        </span>
      </p>
    ) : null;

  const field = (
    key: Exclude<FieldKey, "classIds">,
    id: string,
    label: string,
    value: string,
    set: (v: string) => void,
    opts: { type?: string; autoComplete?: string; optional?: boolean; hint?: string; inputMode?: "tel" | "email" } = {}
  ) => {
    const describedBy = [opts.hint ? `${id}-hint` : null, errors[key] ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
    return (
      <div>
        <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink/80">
          {label}{" "}
          {opts.optional ? (
            <span className="font-normal text-ink/65">(optional)</span>
          ) : (
            <span aria-hidden="true" className="text-red-700">
              *
            </span>
          )}
        </label>
        <input
          id={id}
          type={opts.type ?? "text"}
          inputMode={opts.inputMode}
          autoComplete={opts.autoComplete}
          required={!opts.optional}
          value={value}
          maxLength={key === "contactPhone" ? 40 : key === "email" ? 200 : 100}
          aria-invalid={errors[key] ? true : undefined}
          aria-describedby={describedBy}
          onChange={(e) => {
            set(e.target.value);
            clear(key);
          }}
          className={`${inputBase} ${errors[key] ? "border-red-600" : "border-forest-300 hover:border-forest-600"}`}
        />
        {opts.hint && (
          <p id={`${id}-hint`} className="mt-1 text-sm text-ink/70">
            {opts.hint}
          </p>
        )}
        {errorText(key, `${id}-error`)}
      </div>
    );
  };

  return (
    <form onSubmit={handleSubmit} noValidate className="relative grid gap-10 pb-28 lg:grid-cols-[minmax(0,1fr)_340px] lg:gap-14 lg:pb-0">
      <div className="min-w-0 space-y-12">
        <div ref={bannerRef} tabIndex={-1} className="scroll-mt-28 outline-none empty:hidden">
          {banner && (
            <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-base text-red-800">
              <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
              <span>
                {banner.text}
                {banner.call && (
                  <>
                    {" "}
                    <a href={site.phoneHref} className="underline">
                      {site.phone}
                    </a>
                  </>
                )}
              </span>
            </div>
          )}
        </div>

        <fieldset aria-describedby={["reg-classes-help", errors.classIds ? "reg-classes-error" : null].filter(Boolean).join(" ")}>
          <StepTitle n={1} title="Pick classes" />
          <p id="reg-classes-help" className="mt-2 text-base text-ink/75">
            Up to {MAX_CLASSES} for one child.
          </p>
          <div className="mt-5 grid gap-4 md:grid-cols-2">
            {list.classes.map((cls, i) => {
              const on = classIds.includes(cls.id);
              const disabled = !on && atLimit;
              const open = openCards.includes(cls.id);
              return (
                <label
                  key={cls.id}
                  className={`group relative flex flex-col rounded-lg border-2 bg-cream p-4 md:p-5 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-forest-600 has-[:focus-visible]:ring-offset-2 ${
                    on ? "border-forest-700 bg-forest-50" : errors.classIds ? "border-red-600" : "border-forest-100"
                  } ${disabled ? "cursor-not-allowed opacity-55" : "cursor-pointer hover:border-forest-500"}`}
                >
                  <input
                    id={`reg-class-${i}`}
                    type="checkbox"
                    checked={on}
                    disabled={disabled}
                    onChange={() => toggleClass(cls.id)}
                    className="absolute inset-0 z-10 h-full w-full cursor-pointer appearance-none rounded-lg opacity-0 disabled:cursor-not-allowed"
                  />
                  <span className="flex items-start justify-between gap-3">
                    <span className="font-display text-lg font-semibold leading-snug text-forest-900 md:text-xl">{cls.name}</span>
                    <span
                      aria-hidden="true"
                      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                        on ? "border-forest-700 bg-forest-700 text-cream" : "border-forest-300 text-transparent"
                      }`}
                    >
                      <Check className="h-4 w-4" strokeWidth={3} />
                    </span>
                  </span>
                  {/* On a phone a card starts folded to its name, days and price; "Details" opens the rest. */}
                  <span id={`reg-class-${i}-more`} className={open ? "contents" : "hidden md:contents"}>
                    {cls.description && <span className="mt-1.5 block text-sm leading-relaxed text-ink/75">{cls.description}</span>}
                  </span>
                  <span className="mb-4 mt-3 space-y-1.5 text-sm text-ink/85 md:mt-4">
                    {cls.grades && <Meta icon={GraduationCap}>{cls.grades}</Meta>}
                    {cls.schedule && <Meta icon={Clock}>{cls.schedule}</Meta>}
                    {cls.dates && (
                      <span className={open ? "block" : "hidden md:block"}>
                        <Meta icon={CalendarDays}>{cls.dates}</Meta>
                      </span>
                    )}
                  </span>
                  <span className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-forest-100 pt-3">
                    <span className="font-semibold text-forest-800">{cls.price || "Price on request"}</span>
                    {cls.isFull ? (
                      <span className="text-sm font-semibold text-gold-600">Full, so you&apos;ll join the waitlist</span>
                    ) : cls.billing ? (
                      <span className={`text-sm text-ink/65 ${open ? "" : "hidden md:inline"}`}>{cls.billing}</span>
                    ) : null}
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-controls={`reg-class-${i}-more`}
                      onClick={() => setOpenCards((prev) => (prev.includes(cls.id) ? prev.filter((x) => x !== cls.id) : [...prev, cls.id]))}
                      className="relative z-20 -my-2 ml-auto inline-flex min-h-11 items-center gap-1 rounded-md px-2 text-sm font-semibold text-forest-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-forest-700 md:hidden"
                    >
                      {open ? "Less" : "Details"}
                      <span className="sr-only"> about {cls.name}</span>
                      <ChevronDown className={`h-4 w-4 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
                    </button>
                  </span>
                </label>
              );
            })}
          </div>
          {atLimit && <p className="mt-3 text-sm text-ink/75">That&apos;s {MAX_CLASSES} classes, the most for one sign-up. Untick one to pick another.</p>}
          {errorText("classIds", "reg-classes-error")}
        </fieldset>

        <div className="border-t border-forest-100 pt-10">
        <fieldset>
          <StepTitle n={2} title="About you" />
          <div className="mt-5 grid gap-5 sm:grid-cols-2">
            {field("contactName", "reg-contact-name", "Your full name", contactName, setContactName, { autoComplete: "name" })}
            {field("contactPhone", "reg-phone", "Phone", contactPhone, setContactPhone, {
              type: "tel",
              inputMode: "tel",
              autoComplete: "tel",
              optional: true,
            })}
            <div className="sm:col-span-2">
              {field("email", "reg-email", "Email", email, setEmail, {
                type: "email",
                inputMode: "email",
                autoComplete: "email",
                hint: list.invoicing ? "The registration fee invoice comes here." : "We'll reach you here about your spot.",
              })}
            </div>
          </div>
        </fieldset>
        </div>

        <div className="border-t border-forest-100 pt-10">
        <fieldset>
          <StepTitle n={3} title="About your child" />
          <div className="mt-5">
            {field("studentName", "reg-student-name", "Your child's full name", studentName, setStudentName, {
              autoComplete: "off",
              hint: "More than one child? Send this one first, then you can sign up the next.",
            })}
          </div>
        </fieldset>
        </div>

        {/* Honeypot: off screen, hidden from screen readers and the tab order. */}
        <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
          <input type="text" name="contact_pref_ref" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
        </div>
      </div>

      {/* One summary: a sticky card beside the form on a computer, a bar along the bottom on a phone. */}
      <aside aria-label="Your sign-up" className="lg:relative">
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-forest-100 bg-cream px-4 py-3 lg:sticky lg:top-28 lg:rounded-lg lg:border-0 lg:bg-sand lg:p-6">
          <div className="hidden lg:block">
            <h2 className="text-xl font-semibold">Your sign-up</h2>
            {picked.length === 0 ? (
              <p className="mt-3 text-sm text-ink/70">No classes picked yet.</p>
            ) : (
              <ul className="mt-3 divide-y divide-forest-200/70">
                {picked.map((c) => (
                  <li key={c.id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                    <span className="font-medium text-ink">{c.name}</span>
                    <span className="shrink-0 text-ink/75">{c.price}</span>
                  </li>
                ))}
              </ul>
            )}
            {fee && <p className="mt-3 text-sm text-ink/75">Plus a {fee} registration fee, once per school year.</p>}
          </div>
          <div className="mx-auto flex max-w-xl items-center gap-4 lg:mt-5 lg:block">
            <p aria-live="polite" className="min-w-0 flex-1 text-sm font-medium text-ink/80 lg:hidden">
              {classIds.length} {classIds.length === 1 ? "class" : "classes"} picked
            </p>
            <button type="submit" disabled={submitting} className="btn-primary shrink-0 px-6 py-3 text-base lg:w-full lg:py-4">
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  Sending…
                </>
              ) : (
                "Send sign-up"
              )}
            </button>
          </div>
          <p className="mt-3 hidden text-sm text-ink/70 lg:block">
            Nothing to pay today. I review every sign-up and get back to you within 1 to 2 business days.
          </p>
          <p className="mt-4 hidden border-t border-forest-200/70 pt-4 text-sm lg:block">
            Questions?{" "}
            <a href={site.phoneHref} className="link-underline">
              Call {site.phone}
            </a>
          </p>
        </div>
      </aside>
    </form>
  );
}

function StepTitle({ n, title }: { n: number; title: string }) {
  return (
    <legend className="flex items-center gap-3">
      <span aria-hidden="true" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-forest-800 font-display text-lg font-semibold text-cream">
        {n}
      </span>
      <span className="text-2xl font-semibold sm:text-3xl">{title}</span>
    </legend>
  );
}

function Meta({ icon: Icon, children }: { icon: typeof Clock; children: React.ReactNode }) {
  return (
    <span className="flex items-start gap-2">
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-forest-600" aria-hidden="true" />
      <span>{children}</span>
    </span>
  );
}
