import Image from "next/image";
import { Section, SectionHeading } from "@/components/ui/Section";
import Link from "next/link";
import { getTestimonials, testimonials, values } from "@/lib/content";
import { galleryPhotos, photos, type Photo } from "@/lib/photos";
import { Phone } from "lucide-react";
import { site } from "@/lib/site";

/** Sections shared by both homepages (/ and /classic), liked from the other drafts. */

export function PhotosFromKairos({ exclude = [] }: { exclude?: Photo[] }) {
  return (
    <Section className="overflow-hidden !py-12 sm:!py-16">
      <SectionHeading title="Photos from Kairos" intro="Students at work in our Salinas center." />
      <div
        className="-mx-5 mt-8 flex scroll-px-5 snap-x snap-proximity gap-4 overflow-x-auto px-5 pb-4 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-500 focus-visible:ring-offset-2 sm:mx-0 sm:scroll-px-0 sm:px-0"
        tabIndex={0}
        role="region"
        aria-label="Photos from Kairos, scroll sideways"
      >
        {galleryPhotos.filter((p) => !exclude.some((e) => e.src === p.src)).map((photo, i) => (
          <div
            key={photo.src + i}
            className="relative aspect-[4/3] w-[75vw] max-w-sm shrink-0 snap-start overflow-hidden rounded-lg sm:w-80"
          >
            <Image
              src={photo.src}
              alt={photo.alt}
              fill
              sizes="(max-width: 640px) 75vw, 20rem"
              className="object-cover"
              style={{ objectPosition: photo.position }}
              loading="lazy"
            />
          </div>
        ))}
      </div>
    </Section>
  );
}

export function HowWeTeach() {
  return (
    <Section>
      <div className="grid gap-10 lg:grid-cols-[1fr_1.6fr]">
        {/* On wide screens the photo stretches to end level with the last card. */}
        <div className="lg:flex lg:flex-col">
          <h2 className="text-3xl font-semibold sm:text-4xl">How we teach</h2>
          <div className="relative mt-8 aspect-[4/3] overflow-hidden rounded-lg lg:aspect-auto lg:flex-1">
            <Image
              src={photos.homework.src}
              alt={photos.homework.alt}
              fill
              sizes="(min-width: 1024px) 28rem, 100vw"
              className="object-cover"
              loading="lazy"
            />
          </div>
        </div>
        {/* One card each with its icon: a few words on phones, the full sentence on wider screens. */}
        <ul className="-mt-4 flex flex-col gap-3 md:mt-0 md:gap-4">
          {values.map(({ icon: Icon, title, body, bodyShort }) => (
            <li key={title} className="flex items-center gap-4 rounded-lg bg-sand p-4 md:flex-1 md:gap-6 md:p-6">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-forest-800 text-cream md:h-16 md:w-16">
                <Icon className="h-7 w-7 md:h-8 md:w-8" aria-hidden="true" />
              </span>
              <div>
                <h3 className="text-xl font-semibold leading-snug text-forest-900 md:text-2xl">{title}</h3>
                <p className="mt-1 leading-snug text-ink md:hidden">{bodyShort}</p>
                <p className="mt-2 hidden text-lg leading-relaxed text-ink md:block">{body}</p>
              </div>
            </li>
          ))}
        </ul>
      </div>
    </Section>
  );
}

/** The three steps: a short title and one line each. */
const steps = [
  ["Visit and meet the teachers", "Call us or fill out the interest form."],
  ["We match your student", "With a tutor or program that fits their pace."],
  ["Your student starts", "At their own level."],
];

/** Three simple steps that flow into a parent quote. */
export function GetStarted() {
  const spotlight = getTestimonials(["melissa-c", "jocelyn-w", "molly-b"]);
  return (
    <section className="py-12 sm:py-24">
      <div className="container-page">
        <SectionHeading title="How to get started" />
        {/* Photo, then the three steps joined by a line. Side by side on wider screens. */}
        <div className="md:mt-10 md:grid md:grid-cols-2 md:items-center md:gap-10 lg:gap-16">
          <div className="arch relative mx-auto mt-6 aspect-[4/3] w-full max-w-[21.875rem] overflow-hidden border-8 border-cream ring-1 ring-forest-300 md:mt-0 md:aspect-square md:max-w-md">
            <Image
              src={photos.presenting.src}
              alt={photos.presenting.alt}
              fill
              sizes="(max-width: 767px) 90vw, 32rem"
              className="object-cover"
              loading="lazy"
            />
          </div>
          <div>
            <ol className="mt-8 md:mt-0">
              {steps.map(([title, detail], i) => (
                <li key={title} className="relative flex gap-4 pb-7 last:pb-0 md:gap-6 md:pb-10">
                  {i < steps.length - 1 && (
                    <span aria-hidden="true" className="absolute bottom-0 left-[1.4375rem] top-12 w-0.5 bg-forest-300 md:left-[1.6875rem] md:top-14" />
                  )}
                  <span
                    aria-hidden="true"
                    className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-forest-800 font-display text-2xl font-semibold text-cream md:h-14 md:w-14 md:text-3xl"
                  >
                    {i + 1}
                  </span>
                  <div className="pt-1">
                    <h3 className="text-xl font-semibold leading-snug text-forest-900 md:text-2xl">{title}</h3>
                    <p className="mt-1 leading-snug text-ink md:text-lg">{detail}</p>
                  </div>
                </li>
              ))}
            </ol>
            <Link href="/contact" className="btn-outline mt-8 w-full md:mt-10 md:w-auto">
              Fill out the interest form
            </Link>
          </div>
        </div>
      </div>

      <div className="container-page mt-16 sm:mt-20">
        <h3 className="mb-8 font-display text-2xl font-semibold text-forest-900 sm:text-3xl">What parents say</h3>
        <div className="grid gap-10 md:grid-cols-3 md:gap-8">
          {spotlight.map((review) => (
            // Phones show only this one quote; the link below has the rest.
            <figure key={review.id} className={`rounded-lg bg-sand p-6 ${review.id === "jocelyn-w" ? "" : "hidden md:block"}`}>
              <blockquote className="font-display text-xl italic leading-relaxed text-forest-800">
                &ldquo;{review.pull}&rdquo;
              </blockquote>
              <figcaption className="mt-4 text-sm font-semibold text-forest-800">
                {review.author} · {review.role}
              </figcaption>
            </figure>
          ))}
        </div>
        <div className="mt-8 flex flex-col items-center gap-4 sm:flex-row md:justify-start">
          <a href={site.phoneHref} className="btn-primary w-full sm:w-auto">
            <Phone className="h-4 w-4" aria-hidden="true" />
            Call {site.phone}
          </a>
          <Link href="/about#reviews" className="link-underline inline-flex min-h-11 items-center text-sm">
            Read all {testimonials.length} parent reviews
          </Link>
        </div>
      </div>
    </section>
  );
}
