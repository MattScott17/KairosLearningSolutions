"use client";

import Link from "next/link";
import { ChevronDown, Loader2 } from "lucide-react";
import { landingSchema } from "@/lib/landing-schema";
import { grades, needs } from "@/lib/look";
import { site } from "@/lib/site";
import { useLook, type Answers } from "./LookProvider";
import styles from "./look.module.css";

const tones = {
  dark: { button: styles.onDark, error: "text-paper-sun" },
  sun: { button: styles.onLight, error: "text-forest-950" },
};

/** The short interest form. Both copies on the page share the same answers. */
export function InterestForm({ id, tone, title }: { id: string; tone: keyof typeof tones; title?: string }) {
  const { answers, setAnswer, match, activeForm, send, status, errorMsg, fieldErrors } = useLook();
  const t = tones[tone];
  const showErrors = status === "error" && activeForm === id;
  // An error goes away as soon as its blank is filled in properly.
  const errorFor = (field: keyof Answers) =>
    showErrors && !landingSchema.shape[field].safeParse(answers[field]).success ? fieldErrors[field] : undefined;

  if (status === "success") {
    return (
      <div id={id} role="status" className="scroll-mt-24">
        <p className="font-poster text-[clamp(2.25rem,6vw,5rem)] font-black leading-[0.95] tracking-[-0.03em]">
          Got it{answers.name ? `, ${answers.name.trim().split(" ")[0]}` : ""}. Talk soon.
        </p>
        <p className="mt-5 max-w-xl text-lg">
          Someone from our team will call you at {answers.phone}. Need us sooner? Call{" "}
          <a href={site.phoneHref} className="whitespace-nowrap font-semibold underline underline-offset-4">
            {site.phone}
          </a>
          .
        </p>
      </div>
    );
  }

  // White fields on both backgrounds. 16px text or larger keeps iPhones from zooming in.
  const field = (name: keyof Answers) =>
    `${styles.field} ${tone === "dark" ? styles.fieldOnDark : styles.fieldOnLight} ${errorFor(name) ? styles.fieldError : ""}`;

  const select = (name: "grade" | "need", label: string, options: readonly string[]) => (
    <label className="grid min-w-0 gap-1.5 text-[0.9375rem] font-semibold">
      {label}
      <span className="relative block">
        <select
          name={name}
          value={answers[name]}
          onChange={(e) => setAnswer(name, e.target.value)}
          className={`${field(name)} cursor-pointer appearance-none pr-9`}
        >
          <option value="">Choose</option>
          {options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
        <ChevronDown
          aria-hidden="true"
          strokeWidth={2.75}
          className="pointer-events-none absolute right-3 top-1/2 h-[1.15rem] w-[1.15rem] -translate-y-1/2 text-forest-950 lg:right-4"
        />
      </span>
    </label>
  );

  const input = (name: "name" | "phone", label: string, type: string, autoComplete: string) => (
    <label className="grid min-w-0 gap-1.5 text-[0.9375rem] font-semibold">
      {label}
      <input
        name={name}
        type={type}
        autoComplete={autoComplete}
        aria-required="true"
        aria-invalid={Boolean(errorFor(name))}
        aria-describedby={errorFor(name) ? `${id}-error` : undefined}
        value={answers[name]}
        onChange={(e) => setAnswer(name, e.target.value)}
        className={field(name)}
      />
    </label>
  );

  const errors = [errorFor("name"), errorFor("phone")].filter(Boolean);
  // Without field errors the problem was sending it, so show the server's message.
  const errorText = errors.length
    ? `${errors.join(". ")}.`
    : showErrors && !Object.keys(fieldErrors).length
      ? errorMsg
      : "";

  return (
    <form
      id={id}
      noValidate
      aria-label="Interest form"
      data-interest-form
      className="scroll-mt-24"
      onSubmit={(e) => {
        e.preventDefault();
        void send(id, e.currentTarget);
      }}
    >
      {/* Honeypot: hidden from users, tempting to bots */}
      <div className="hidden" aria-hidden="true">
        <label>
          Company
          <input type="text" name="company" tabIndex={-1} autoComplete="off" />
        </label>
      </div>

      {title && (
        <h2 className="mb-4 font-poster text-[2rem] font-black leading-none tracking-[-0.03em] text-inherit lg:mb-5 lg:text-[2.75rem]">
          {title}
        </h2>
      )}

      {/* Phones: two short rows. `oneLine` puts everything on one line on big screens. */}
      <div className={`grid gap-3 ${tone === "dark" ? styles.oneLine : ""}`}>
        <div className={`grid grid-cols-[0.86fr_1.14fr] gap-3 ${tone === "dark" ? "lg:contents" : ""}`}>
          {select("grade", "Child's grade", grades)}
          {select("need", "What they need", needs)}
        </div>
        <div className={`grid grid-cols-2 gap-3 ${tone === "dark" ? "lg:contents" : ""}`}>
          {input("name", "Your name", "text", "name")}
          {input("phone", "Phone number", "tel", "tel")}
        </div>
        <button
          type="submit"
          disabled={status === "submitting"}
          className={`${styles.button} ${t.button} mt-1 min-h-[3.75rem] w-full px-8 text-[1.1875rem]`}
        >
          {status === "submitting" && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
          {status === "submitting" ? "Sending" : "Call me back"}
        </button>
      </div>

      {errorText && (
        <p id={`${id}-error`} role="alert" className={`mt-4 font-semibold ${t.error}`}>
          {errorText}
        </p>
      )}

        <p aria-live="polite" className="mt-4 text-base sm:text-[1.0625rem]">
          {match?.program ? (
            <>
              {match.note ? `${match.note} We'd start with ` : "Sounds like "}
              <Link href={match.program.href} className="font-bold underline underline-offset-4">
                {match.program.name}
              </Link>
              , {match.program.price.replace(/^From/, "from")}.
            </>
          ) : match ? (
            "That's fine. We'll figure it out together on the phone."
          ) : (
            <>
              Tutoring, homeschool support and full-time school in Salinas. Rather talk now? Call{" "}
              <a href={site.phoneHref} className="whitespace-nowrap font-bold underline underline-offset-4">
                {site.phone}
              </a>
            </>
          )}
        </p>
    </form>
  );
}
