import Image from "next/image";
import Link from "next/link";
import { Phone } from "lucide-react";
import { photos, type Photo } from "@/lib/photos";
import { site } from "@/lib/site";

type CTASectionProps = {
  title?: string;
  intro?: string;
  primaryLabel?: string;
  primaryHref?: string;
  photo?: Photo;
  /** "light" for pages where a dark green section sits right above. */
  tone?: "dark" | "light";
};

/** Closing contact band: the phone number big, when we're open, and a photo in the arch. */
export function CTASection({
  title = "Get in touch",
  intro = "Tell us about your student and we will suggest a tutor or a program.",
  primaryLabel = "Fill out the interest form",
  primaryHref = "/contact",
  photo = photos.rollerCoaster,
  tone = "dark",
}: CTASectionProps) {
  const dark = tone === "dark";
  return (
    <section className={`py-12 sm:py-20 ${dark ? "bg-forest-900 text-cream" : "bg-sand"}`}>
      <div className="container-page grid items-center gap-10 md:grid-cols-[1.4fr_1fr] md:gap-16">
        <div className="text-center md:text-left">
          <h2 className={`text-[1.75rem] font-semibold leading-tight sm:text-4xl ${dark ? "text-cream" : ""}`}>
            {title}
          </h2>
          <p
            className={`mx-auto mt-3 max-w-xl text-pretty text-lg leading-relaxed sm:mt-4 sm:text-lg md:mx-0 ${
              dark ? "text-cream" : "text-ink"
            }`}
          >
            {intro}
          </p>
          {/* Phones get two full-width buttons; larger screens show the number big. */}
          <a href={site.phoneHref} className="btn-accent mt-6 w-full text-base md:hidden">
            <Phone className="h-4 w-4" aria-hidden="true" />
            Call {site.phone}
          </a>
          <a
            href={site.phoneHref}
            className={`mt-6 hidden py-1.5 font-display text-5xl font-semibold underline decoration-gold-500 decoration-2 underline-offset-8 md:inline-block ${
              dark ? "text-cream hover:decoration-cream" : "text-forest-700 hover:decoration-forest-700"
            }`}
          >
            {site.phone}
          </a>
          <div className="mt-3 md:mt-6">
            <Link
              href={primaryHref}
              className={`btn-outline w-full text-base md:w-auto md:text-sm ${
                dark
                  ? "border-cream text-cream hover:bg-cream hover:text-forest-800 focus-visible:ring-offset-forest-900"
                  : ""
              }`}
            >
              {primaryLabel}
            </Link>
          </div>
          {/* A small table: the day on the left, the time on the right. */}
          <div
            className={`mx-auto mt-6 max-w-sm rounded-lg bg-cream px-4 py-3 text-left text-ink md:mx-0 md:mt-8 ${
              dark ? "" : "border border-forest-200"
            }`}
          >
            <p className="font-display text-lg font-semibold text-forest-900">Hours</p>
            <dl className="mt-1 divide-y divide-forest-100">
              {site.hours.map((h) => (
                <div key={h.day} className="flex items-center justify-between gap-3 py-2">
                  <dt>{h.day.replace("Monday – Thursday", "Mon to Thu").replace("Saturday – Sunday", "Sat and Sun")}</dt>
                  <dd className="whitespace-nowrap font-semibold text-forest-900">
                    {h.time.replaceAll(":00", "").replace(" – ", " to ")}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
        <div className="hidden w-full max-w-xs md:block">
          <div className="arch relative aspect-[4/5] overflow-hidden">
            <Image
              src={photo.src}
              alt={photo.alt}
              fill
              sizes="(max-width: 767px) 0px, 20rem"
              className="object-cover"
              style={{ objectPosition: photo.position }}
            />
          </div>
        </div>
      </div>
    </section>
  );
}
