"use client";

import Link from "next/link";
import { Loader2 } from "lucide-react";
import { landingSchema } from "@/lib/landing-schema";
import { grades, needs } from "@/lib/look";
import { site } from "@/lib/site";
import { useLook, type Answers } from "./LookProvider";
import styles from "./look.module.css";

const tones = {
  dark: { chip: "bg-paper-sun text-forest-950", button: styles.onDark, ring: styles.ringSun, error: "text-paper-sun" },
  sun: { chip: "bg-cream text-forest-950", button: styles.onLight, ring: styles.ringDark, error: "text-forest-950" },
};

/** The interest form, written as one sentence a parent finishes. Both copies on the page share answers. */
export function InterestForm({ id, tone }: { id: string; tone: keyof typeof tones }) {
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
          Jackie or someone from our team will call you at {answers.phone}. Need us sooner? Call{" "}
          <a href={site.phoneHref} className="font-semibold underline underline-offset-4">
            {site.phone}
          </a>
          .
        </p>
      </div>
    );
  }

  // Each blank sizes itself to its text: an invisible copy of the text sets the width and the
  // real control sits on top of it.
  const chip = (field: keyof Answers, placeholder: string, control: React.ReactNode, pad: string) => (
    <span
      className={`relative inline-grid max-w-full rounded-lg align-baseline leading-[1.2] ${t.chip} ${
        errorFor(field) ? "outline outline-[3px] outline-offset-2 outline-paper-orange" : ""
      }`}
    >
      <span aria-hidden="true" className={`invisible overflow-hidden whitespace-pre py-[0.15em] ${pad}`}>
        {answers[field] || placeholder}
      </span>
      {control}
    </span>
  );

  const control = `absolute inset-0 w-full appearance-none rounded-lg border-0 bg-transparent font-bold tracking-[inherit] text-inherit outline-none ${t.ring}`;

  const select = (field: "grade" | "need", label: string, placeholder: string, options: readonly string[]) =>
    chip(
      field,
      placeholder,
      <>
        <select
          name={field}
          aria-label={label}
          value={answers[field]}
          onChange={(e) => setAnswer(field, e.target.value)}
          className={`${control} cursor-pointer pl-[0.4em] pr-[1.15em]`}
        >
          <option value="">{placeholder}</option>
          {options.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
        <svg aria-hidden="true" viewBox="0 0 12 8" className="pointer-events-none absolute right-[0.4em] top-1/2 w-[0.42em] -translate-y-1/2" fill="none" stroke="currentColor" strokeWidth="2.6">
          <path d="M1 1.5 6 6.5 11 1.5" />
        </svg>
      </>,
      "pl-[0.4em] pr-[1.15em]"
    );

  const input = (field: "name" | "phone", label: string, placeholder: string, type: string, autoComplete: string) =>
    chip(
      field,
      placeholder,
      <input
        name={field}
        type={type}
        autoComplete={autoComplete}
        aria-label={label}
        aria-required="true"
        aria-invalid={Boolean(errorFor(field))}
        aria-describedby={errorFor(field) ? `${id}-error` : undefined}
        placeholder={placeholder}
        value={answers[field]}
        onChange={(e) => setAnswer(field, e.target.value)}
        className={`${control} px-[0.4em] placeholder:text-forest-950/75`}
      />,
      "px-[0.4em]"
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

      <div className={styles.sentence}>
        <span>My child is in {select("grade", "Your child's grade", "pick a grade", grades)}</span>{" "}
        <span>and needs {select("need", "What your child needs", "pick what fits", needs)}.</span>{" "}
        <span>I&apos;m {input("name", "Your name", "your name", "text", "name")},</span>{" "}
        <span>call me at {input("phone", "Your phone number", "phone number", "tel", "tel")}.</span>
      </div>

      {errorText && (
        <p id={`${id}-error`} role="alert" className={`mt-4 font-semibold ${t.error}`}>
          {errorText}
        </p>
      )}

      <div className="mt-5 flex flex-col gap-4 lg:mt-6 lg:flex-row lg:items-center lg:gap-8">
        <button
          type="submit"
          disabled={status === "submitting"}
          className={`${styles.button} ${t.button} min-h-[60px] w-full shrink-0 px-8 text-[1.1875rem] lg:w-auto`}
        >
          {status === "submitting" && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
          {status === "submitting" ? "Sending" : "Have Jackie call me"}
        </button>

        <p aria-live="polite" className="max-w-2xl text-base sm:text-[1.0625rem]">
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
              Tutoring, homeschool support and full-time school in Salinas. Rather talk now?{" "}
              <a href={site.phoneHref} className="whitespace-nowrap font-bold underline underline-offset-4">
                {site.phone}
              </a>
            </>
          )}
        </p>
      </div>
    </form>
  );
}
