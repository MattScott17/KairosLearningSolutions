"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, Loader2 } from "lucide-react";
import { CallableError, callKiosk } from "@/lib/kiosk-functions";
import { site } from "@/lib/site";

// Parents get this page from the "Complete your waiver" email. It is the main site's copy of the
// kiosk's /sign-waiver page and calls the same two callables, which check the token, expiry and
// "already signed" themselves. The legal wording below matches the signed PDFs the server builds
// (kiosk/functions/waiverPdfTemplates.js), so change both together or not at all.

type Context = {
  status: "ok";
  studentName: string;
  studentDob: string;
  studentGrade: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
};
type ContextResult = Context | { status: "not_found" | "expired" | "already_signed" };
type Status = "loading" | "ok" | "not_found" | "expired" | "already_signed" | "rate_limited" | "load_failed" | "signed";

const STATUS_TEXT: Record<"not_found" | "expired" | "already_signed" | "rate_limited" | "load_failed", { title: string; body: string }> = {
  not_found: {
    title: "This link can't be used",
    body: "This signing link doesn't work. Please check the link in your email, or call us and we'll send a new one.",
  },
  expired: {
    title: "This link has expired",
    body: "Signing links only last a little while. Call or email us and we'll send you a fresh one.",
  },
  already_signed: {
    title: "Already signed",
    body: "These forms are already signed. Thank you! If that doesn't sound right, give us a call.",
  },
  rate_limited: {
    title: "Something went wrong",
    body: "Too many tries from this connection. Please wait a few minutes, then try again.",
  },
  load_failed: {
    title: "Something went wrong",
    body: "We couldn't load your forms. Please check your internet connection and try again.",
  },
};

const FIELD_ORDER = [
  "waiver-insurance-company",
  "waiver-policy-number",
  "waiver-emergency-phone",
  "waiver-liability-signature",
  "waiver-photo-consent-yes",
  "waiver-photo-consent-signature",
] as const;
type FieldId = (typeof FIELD_ORDER)[number];

const inputBase =
  "w-full rounded-lg border bg-cream scroll-mt-24 px-4 py-3 text-base text-ink outline-none sm:text-sm transition-colors focus:border-forest-800 focus:ring-2 focus:ring-forest-600";
const signatureFont = { fontFamily: '"Snell Roundhand", "Segoe Script", "Brush Script MT", "Apple Chancery", cursive' };

// "2016-04-02" reads as "April 2, 2016". Anything else is shown as the office typed it.
const dobLabel = (dob: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
  if (!m) return dob;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" });
};

const todayLabel = () => new Date().toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" });

export function WaiverForm({ token }: { token: string }) {
  const [status, setStatus] = useState<Status>(token ? "loading" : "not_found");
  const [context, setContext] = useState<Context | null>(null);
  const [errors, setErrors] = useState<Partial<Record<FieldId, string>>>({});
  const [banner, setBanner] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const bannerRef = useRef<HTMLDivElement>(null);
  const doneRef = useRef<HTMLDivElement>(null);

  const [insuranceCompany, setInsuranceCompany] = useState("");
  const [policyNumber, setPolicyNumber] = useState("");
  const [emergencyPhone, setEmergencyPhone] = useState("");
  const [liabilityName, setLiabilityName] = useState("");
  const [photoConsent, setPhotoConsent] = useState<boolean | null>(null);
  const [photoName, setPhotoName] = useState("");

  useEffect(() => {
    if (!token) return;
    let live = true;
    callKiosk<ContextResult>("getWaiverSigningContext", { token })
      .then((result) => {
        if (!live) return;
        if (result.status === "ok") {
          setContext(result);
          setEmergencyPhone(result.contactPhone || "");
        }
        setStatus(result.status);
      })
      .catch((err) => {
        if (!live) return;
        // A network blip or lockout is not a bad link, so say so and the parent retries
        // instead of chasing us for a new link.
        setStatus(err instanceof CallableError && err.code === "resource-exhausted" ? "rate_limited" : "load_failed");
      });
    return () => {
      live = false;
    };
  }, [token, attempt]);

  useEffect(() => {
    if (status === "signed") doneRef.current?.focus();
  }, [status]);

  const clear = (id: FieldId) =>
    setErrors((prev) => {
      if (!prev[id]) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });

  function showBanner(text: string) {
    setBanner(text);
    // Run after the banner renders, and again when the text is unchanged.
    requestAnimationFrame(() => bannerRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    const errs: Partial<Record<FieldId, string>> = {};
    if (!insuranceCompany.trim()) errs["waiver-insurance-company"] = "Please enter your health insurance company.";
    if (!policyNumber.trim()) errs["waiver-policy-number"] = "Please enter your policy number.";
    if (!emergencyPhone.trim()) errs["waiver-emergency-phone"] = "Please enter a phone number for emergencies.";
    // This is the number we call if something happens to your child. The server only checks it
    // isn't empty, so "n/a" or a stray letter would otherwise be saved as a real number.
    else if (emergencyPhone.replace(/\D/g, "").length < 7)
      errs["waiver-emergency-phone"] = "Please enter a valid emergency phone number.";
    if (!liabilityName.trim()) errs["waiver-liability-signature"] = "Please type your full name to sign.";
    if (photoConsent === null) errs["waiver-photo-consent-yes"] = "Please choose yes or no for photos and videos.";
    if (!photoName.trim()) errs["waiver-photo-consent-signature"] = "Please type your full name to sign.";

    const firstBad = FIELD_ORDER.find((id) => errs[id]);
    if (firstBad) {
      setErrors(errs);
      const count = Object.keys(errs).length;
      showBanner(count === 1 ? "One thing still needs your attention." : `${count} things still need your attention.`);
      const el = document.getElementById(firstBad);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.focus({ preventScroll: true });
      return;
    }

    setErrors({});
    setBanner("");
    setSubmitting(true);
    try {
      await callKiosk("signWaiverByToken", {
        token,
        healthInsuranceCompany: insuranceCompany.trim(),
        healthInsurancePolicyNumber: policyNumber.trim(),
        emergencyPhone: emergencyPhone.trim(),
        photoVideoConsent: photoConsent,
        liabilitySignedName: liabilityName.trim(),
        photoConsentSignedName: photoName.trim(),
      });
      setStatus("signed");
    } catch (err) {
      // Some refusals can never work on a retry (the link expired while the form was open, or it
      // was signed in another tab), so show that final state instead of "please try again".
      const code = err instanceof CallableError ? err.code : "";
      const message = err instanceof Error ? err.message : "";
      if (code === "failed-precondition" && /already been signed/i.test(message)) setStatus("already_signed");
      else if (code === "failed-precondition" && /expired/i.test(message)) setStatus("expired");
      else if (code === "not-found") setStatus("not_found");
      else if (code === "resource-exhausted")
        showBanner("Your forms were not sent. Too many tries from this connection, so please wait a few minutes and try again.");
      else if (code === "failed-precondition" || code === "invalid-argument")
        showBanner(`Your forms were not sent. ${message} If this keeps happening, please give us a call.`);
      else showBanner("Your forms were not sent. Please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (status === "loading") {
    return (
      <p role="status" className="flex items-center gap-2 text-base text-ink/80">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading your forms…
      </p>
    );
  }

  if (status === "signed") {
    return (
      <div ref={doneRef} tabIndex={-1} role="status" className="rounded-lg border border-forest-200 bg-forest-50 p-8 outline-none sm:p-10">
        <CheckCircle2 className="h-10 w-10 text-forest-600" aria-hidden="true" />
        <h2 className="mt-4 text-3xl font-semibold">Thank you, you're all set.</h2>
        <p className="prose-kairos mt-3 max-w-xl text-base sm:text-lg">
          Your signed forms are saved, and we emailed a copy to you and to our office. You can close this page.
        </p>
      </div>
    );
  }

  if (status !== "ok" || !context) {
    const text = STATUS_TEXT[status === "ok" ? "load_failed" : status];
    const retry = status === "load_failed" || status === "rate_limited";
    return (
      <div className={`rounded-lg border p-8 sm:p-10 ${status === "already_signed" ? "border-forest-200 bg-forest-50" : "border-gold-400 bg-sand"}`}>
        <h2 className="text-2xl font-semibold">{text.title}</h2>
        <p className="prose-kairos mt-3 max-w-xl text-base">{text.body}</p>
        <p className="mt-4 text-base">
          <a href={site.phoneHref} className="link-underline inline-flex min-h-11 items-center">
            Call {site.phone}
          </a>
        </p>
        {retry && (
          <button
            type="button"
            className="btn-primary mt-4"
            onClick={() => {
              setStatus("loading");
              setAttempt((n) => n + 1);
            }}
          >
            Try again
          </button>
        )}
      </div>
    );
  }

  const signedOn = todayLabel();

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-10">
      <div ref={bannerRef} tabIndex={-1} className="scroll-mt-28 outline-none">
        {banner && (
          <div role="alert" className="flex items-start gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-base text-red-800">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
            <span>{banner}</span>
          </div>
        )}
      </div>

      <Card step="Form 1 of 2" title="Liability release waiver">
        <p className="text-base">
          <span className="font-semibold">Student:</span> {context.studentName}
        </p>
        <TextField
          id="waiver-insurance-company"
          label="Health insurance company"
          value={insuranceCompany}
          error={errors["waiver-insurance-company"]}
          onChange={(v) => {
            setInsuranceCompany(v);
            clear("waiver-insurance-company");
          }}
        />
        <TextField
          id="waiver-policy-number"
          label="Policy number"
          value={policyNumber}
          error={errors["waiver-policy-number"]}
          onChange={(v) => {
            setPolicyNumber(v);
            clear("waiver-policy-number");
          }}
        />
        <TextField
          id="waiver-emergency-phone"
          label="Best phone number in an emergency"
          type="tel"
          autoComplete="tel"
          value={emergencyPhone}
          error={errors["waiver-emergency-phone"]}
          onChange={(v) => {
            setEmergencyPhone(v);
            clear("waiver-emergency-phone");
          }}
        />

        <Legal>
          <p>
            Thank you for being a part of the Kairos community! We are thrilled to offer your family many learning
            opportunities they would not get in other educational settings. Through curiosity, inquiry, conversation, and
            movement we allow your child to safely stretch their comfort zone and grow in a safe and loving environment.
            However, as with everything in life, there are risks involved, and Kairos Learning Solutions, LLC cannot be
            held liable for any accidents or injury.
          </p>
          <p>
            <strong>Please read and sign below.</strong> By Signing Below I/We:
          </p>
          <ul className="list-disc space-y-3 pl-5">
            <li>
              I/We the parent(s) hereby give my/our approval for my/our child to participate in any/all activities at
              Kairos Learning Solutions. I/We will notify the teacher/staff of Kairos Learning Solutions, LLC should I/We
              choose for my/our child to avoid specific activities for any reason.
            </li>
            <li>
              I/We assume all risks and hazards incidental to such participation with Kairos Learning Solutions, LLC,
              including, but not limited to, transportation to and from school, field trips and activities, accidents,
              injury or death while at Kairos or while my/our child is in the care of teachers/staff of Kairos Learning
              Solutions, LLC. I/We do hereby waive, absolve, indemnify and agree to hold harmless Kairos Learning
              Solutions, LLC and their staff and guest participants and persons transporting/teaching my/our child.
            </li>
            <li>
              I/We understand medical insurance will NOT be provided by Kairos Learning Solutions, LLC. and all medical
              costs incurred while in the care of Kairos Learning Solutions, LLC is my/our responsibility.
            </li>
            <li>
              I/We agree in the event of an emergency that requires immediate action before I/We can be reached by a staff
              member of Kairos Learning Solutions, LLC to use their best judgment in the treatment/care of my/our child,
              including but not limited to, CPR, bandaging, transportation to the emergency room, and administering
              medication to treat severe acute conditions such as allergic reaction, snake bite etc.
            </li>
          </ul>
        </Legal>

        <Signature
          id="waiver-liability-signature"
          value={liabilityName}
          error={errors["waiver-liability-signature"]}
          signedOn={signedOn}
          onChange={(v) => {
            setLiabilityName(v);
            clear("waiver-liability-signature");
          }}
        />
      </Card>

      <Card step="Form 2 of 2" title="Photo and video consent">
        <dl className="grid gap-x-6 gap-y-2 text-base sm:grid-cols-2">
          <Fact label="Student" value={context.studentName} />
          <Fact label="Date of birth" value={dobLabel(context.studentDob)} />
          <Fact label="Parent or guardian" value={context.contactName} />
          <Fact label="Email" value={context.contactEmail} />
          <Fact label="Phone" value={emergencyPhone} />
        </dl>

        <Legal>
          <p>
            I, the undersigned, hereby grant Kairos Learning Solutions permission to use photographs and/or videos of my
            child, {context.studentName}, for the purposes described below. I understand and agree to the terms outlined
            in this consent form.
          </p>
          <p>
            <strong>Usage Purposes:</strong> The photographs and/or videos of my child may be used for displaying student
            pictures on the Kairos Learning Solutions website, official social media profiles, or marketing materials.
          </p>
        </Legal>

        <fieldset aria-describedby={errors["waiver-photo-consent-yes"] ? "waiver-photo-consent-error" : undefined}>
          <legend className="mb-2 block text-sm font-medium text-ink/80">
            Photos and videos <Required />
          </legend>
          <div className="grid gap-2">
            {[
              { value: true, id: "waiver-photo-consent-yes", text: "Yes, I grant permission to use photographs and/or videos of my child for the purposes listed above." },
              { value: false, id: "waiver-photo-consent-no", text: "No, I do not grant permission to use photographs and/or videos of my child." },
            ].map((o) => (
              <label
                key={o.id}
                className={`flex min-h-11 cursor-pointer items-start gap-3 rounded-lg border p-3 text-base transition-colors hover:border-forest-600 has-[:checked]:border-forest-700 has-[:checked]:bg-forest-50 sm:text-sm ${
                  errors["waiver-photo-consent-yes"] ? "border-red-600" : "border-forest-300"
                }`}
              >
                <input
                  id={o.id}
                  type="radio"
                  name="photoConsent"
                  checked={photoConsent === o.value}
                  onChange={() => {
                    setPhotoConsent(o.value);
                    clear("waiver-photo-consent-yes");
                  }}
                  className="mt-0.5 h-5 w-5 shrink-0 accent-forest-700"
                />
                <span>{o.text}</span>
              </label>
            ))}
          </div>
          {errors["waiver-photo-consent-yes"] && <FieldError id="waiver-photo-consent-error" text={errors["waiver-photo-consent-yes"]} />}
        </fieldset>

        <Legal>
          <p>
            <strong>Duration of Consent:</strong> This consent will remain valid until further notice from me. I
            understand that I may revoke this consent at any time by providing written notice to Kairos Learning
            Solutions.
          </p>
          <p>
            I affirm that I am the legal parent/guardian of the child named above and have the authority to grant this
            consent. By signing below, I acknowledge that I have read and understood this consent form and agree to its
            terms.
          </p>
        </Legal>

        <Signature
          id="waiver-photo-consent-signature"
          value={photoName}
          error={errors["waiver-photo-consent-signature"]}
          signedOn={signedOn}
          onChange={(v) => {
            setPhotoName(v);
            clear("waiver-photo-consent-signature");
          }}
        />
      </Card>

      <div>
        <button type="submit" disabled={submitting} className="btn-primary w-full px-8 py-4 text-base sm:w-auto">
          {submitting ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              Sending…
            </>
          ) : (
            "Sign and send both forms"
          )}
        </button>
        <p className="mt-3 text-sm text-ink/70">We'll email you a signed copy of each form.</p>
      </div>
    </form>
  );
}

function Card({ step, title, children }: { step: string; title: string; children: ReactNode }) {
  return (
    <section className="space-y-5 rounded-lg border border-forest-200 p-5 sm:p-8">
      <div>
        <p className="text-sm font-medium text-forest-700">{step}</p>
        <h2 className="mt-1 text-2xl font-semibold">{title}</h2>
      </div>
      {children}
    </section>
  );
}

function Legal({ children }: { children: ReactNode }) {
  return <div className="space-y-3 text-base leading-relaxed text-ink/85 sm:text-sm">{children}</div>;
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-sm text-ink/70">{label}</dt>
      <dd className="font-medium">{value || "Not on file"}</dd>
    </div>
  );
}

function Required() {
  return (
    <span aria-hidden="true" className="text-red-700">
      *
    </span>
  );
}

function FieldError({ id, text }: { id: string; text: string }) {
  return (
    <p id={id} className="mt-1.5 flex items-start gap-1.5 text-sm font-medium text-red-700">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>
        <span className="sr-only">Error: </span>
        {text}
      </span>
    </p>
  );
}

function TextField({
  id,
  label,
  value,
  error,
  onChange,
  type = "text",
  autoComplete,
  hint,
  style,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  error?: string;
  onChange: (v: string) => void;
  type?: string;
  autoComplete?: string;
  hint?: string;
  style?: React.CSSProperties;
  placeholder?: string;
}) {
  const describedBy = [hint ? `${id}-hint` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-medium text-ink/80">
        {label} <Required />
      </label>
      <input
        id={id}
        type={type}
        autoComplete={autoComplete}
        value={value}
        maxLength={type === "tel" ? 50 : 200}
        placeholder={placeholder}
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputBase} ${error ? "border-red-600" : "border-forest-600"}`}
        style={style}
      />
      {hint && (
        <p id={`${id}-hint`} className="mt-1 text-sm text-ink/70">
          {hint}
        </p>
      )}
      {error && <FieldError id={`${id}-error`} text={error} />}
    </div>
  );
}

function Signature({
  id,
  value,
  error,
  signedOn,
  onChange,
}: {
  id: string;
  value: string;
  error?: string;
  signedOn: string;
  onChange: (v: string) => void;
}) {
  return (
    <TextField
      id={id}
      label="Type your full name to sign"
      autoComplete="name"
      placeholder="Your full name"
      value={value}
      error={error}
      onChange={onChange}
      style={{ ...signatureFont, fontSize: "22px" }}
      hint={`Typing your name is your electronic signature and counts the same as signing on paper. Signed on ${signedOn}.`}
    />
  );
}
