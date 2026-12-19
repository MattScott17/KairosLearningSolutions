"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { CallableError, callKiosk } from "@/lib/kiosk-functions";
import { site } from "@/lib/site";

// Class sign-up. The classes come live from the kiosk (listOpenClasses), where Jackie sets them
// up, and a sign-up lands in the kiosk's registration inbox (submitRegistration) for the office to
// approve. Nothing is enrolled, charged or emailed from this page. The server checks everything
// again; the checks here only save a round trip.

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
type ClassList = { classes: OpenClass[]; invoicing: boolean };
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
      setList({ classes: Array.isArray(result?.classes) ? result.classes : [], invoicing: Boolean(result?.invoicing) });
      setLoadStatus("ok");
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
      <div className="rounded-lg border border-gold-400 bg-sand p-8 sm:p-10">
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
      <div role="status" className="rounded-lg border border-forest-200 bg-forest-50 p-8 sm:p-10">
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
      <div className="rounded-lg border border-forest-200 p-8 sm:p-10">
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
          className={`${inputBase} ${errors[key] ? "border-red-600" : "border-forest-600"}`}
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
    <form onSubmit={handleSubmit} noValidate className="relative space-y-10">
      <div ref={bannerRef} tabIndex={-1} className="scroll-mt-28 outline-none">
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
        <legend className="text-2xl font-semibold">Choose classes</legend>
        <p id="reg-classes-help" className="mt-1 text-base text-ink/75">
          Pick up to {MAX_CLASSES}. You don&apos;t pay anything on this page.
        </p>
        <div className="mt-4 grid gap-3">
          {list.classes.map((cls, i) => {
            const picked = classIds.includes(cls.id);
            const disabled = !picked && atLimit;
            const when = [cls.schedule, cls.dates].filter(Boolean).join(", ");
            return (
              <label
                key={cls.id}
                className={`flex min-h-11 items-start gap-3 rounded-lg border p-4 transition-colors has-[:checked]:border-forest-700 has-[:checked]:bg-forest-50 ${
                  disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:border-forest-600"
                } ${errors.classIds ? "border-red-600" : "border-forest-300"}`}
              >
                <input
                  id={`reg-class-${i}`}
                  type="checkbox"
                  checked={picked}
                  disabled={disabled}
                  onChange={() => toggleClass(cls.id)}
                  className="mt-1 h-5 w-5 shrink-0 accent-forest-700"
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="block font-semibold text-ink">{cls.name}</span>
                  {cls.grades && <span className="block text-sm text-ink/80">{cls.grades}</span>}
                  {when && <span className="block text-sm text-ink/80">{when}</span>}
                  {cls.description && <span className="block text-sm text-ink/70">{cls.description}</span>}
                  {cls.price && <span className="block text-sm font-semibold text-forest-800">{cls.price}</span>}
                  {cls.registrationFee && (
                    <span className="block text-sm text-ink/70">Registration fee: {cls.registrationFee}, once per school year</span>
                  )}
                  {cls.isFull && <span className="block text-sm font-semibold text-gold-600">Full, so you&apos;ll join the waitlist</span>}
                </span>
              </label>
            );
          })}
        </div>
        {atLimit && (
          <p className="mt-3 text-sm text-ink/75">
            That&apos;s {MAX_CLASSES} classes, the most for one sign-up. Untick one to pick another.
          </p>
        )}
        {errorText("classIds", "reg-classes-error")}
      </fieldset>

      <fieldset className="space-y-5">
        <legend className="text-2xl font-semibold">About you</legend>
        {field("contactName", "reg-contact-name", "Your full name", contactName, setContactName, { autoComplete: "name" })}
        {field("email", "reg-email", "Email", email, setEmail, {
          type: "email",
          inputMode: "email",
          autoComplete: "email",
          hint: list.invoicing ? "The registration fee invoice comes here." : "We'll reach you here about your spot.",
        })}
        {field("contactPhone", "reg-phone", "Phone", contactPhone, setContactPhone, {
          type: "tel",
          inputMode: "tel",
          autoComplete: "tel",
          optional: true,
        })}
      </fieldset>

      <fieldset className="space-y-5">
        <legend className="text-2xl font-semibold">About your child</legend>
        {field("studentName", "reg-student-name", "Your child's full name", studentName, setStudentName, {
          autoComplete: "off",
          hint: "Signing up more than one child? Send this one, then tap Sign up another child.",
        })}
      </fieldset>

      {/* Honeypot: off screen, hidden from screen readers and the tab order. */}
      <div aria-hidden="true" className="absolute -left-[9999px] h-px w-px overflow-hidden">
        <input type="text" name="contact_pref_ref" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
      </div>

      <div>
        <p aria-live="polite" className="mb-3 text-sm font-medium text-ink/80">
          {classIds.length} {classIds.length === 1 ? "class" : "classes"} picked
        </p>
        <button type="submit" disabled={submitting} className="btn-primary w-full px-8 py-4 text-base sm:w-auto">
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Sending…
            </>
          ) : (
            "Send sign-up"
          )}
        </button>
        <p className="mt-3 text-sm text-ink/70">I review every sign-up and get back to you within 1 to 2 business days.</p>
      </div>
    </form>
  );
}
