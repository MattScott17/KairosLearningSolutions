import type { Metadata } from "next";
import { ExpandableText } from "@/components/ExpandableText";
import { CollapsibleOnMobile } from "@/components/CollapsibleOnMobile";
import { Reveal } from "@/components/ui/Reveal";
import { pageMetadata, breadcrumbJsonLd } from "@/lib/seo";
import { JsonLd } from "@/components/JsonLd";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Phone } from "lucide-react";
import { PageHero } from "@/components/ui/PageHero";
import { Section } from "@/components/ui/Section";
import { CTASection } from "@/components/CTASection";
import { FallClassCallback } from "@/components/FallClassCallback";
import { pagePhotos } from "@/lib/photos";
import { site } from "@/lib/site";
import { getTestimonials } from "@/lib/content";
import { fetchOpenClasses, type OpenClass } from "@/lib/kiosk-classes";

// The classes come live from the kiosk, where Jackie sets them up (the same list as /register).
// The page is rebuilt at most every five minutes, so a class added, filled or closed in the kiosk
// shows here within about five minutes. Must be a literal for Next; matches CLASS_LIST_REVALIDATE.
export const revalidate = 300;

export const metadata: Metadata = pageMetadata({
  title: "Classes for Kids, Grades K to 7",
  description:
    "Small weekly enrichment classes for kids at Kairos in Salinas, CA: writing, speaking, art, reading and more. See what's open and sign up online, or call (831) 500-2520.",
  path: "/fall-classes",
  image: pagePhotos.fallClasses,
});

const [review] = getTestimonials(["angelina-d"]);

function ClassCard({ c }: { c: OpenClass }) {
  return (
    <article id={c.id} className="flex h-full scroll-mt-28 flex-col rounded-lg border border-forest-100 bg-cream p-6 sm:p-7">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-2xl font-semibold">{c.name}</h3>
        {c.grades && <p className="text-sm font-semibold text-forest-700">{c.grades}</p>}
      </div>

      <dl className="mt-4 grid gap-x-6 gap-y-1 border-y border-forest-100 py-3 text-sm sm:grid-cols-[auto_1fr]">
        {c.schedule && (
          <>
            <dt className="font-medium text-ink/75">When</dt>
            <dd className="text-ink">{c.schedule}</dd>
          </>
        )}
        {c.dates && (
          <>
            <dt className="font-medium text-ink/75">Dates</dt>
            <dd className="text-ink">{c.dates}</dd>
          </>
        )}
        {c.price && (
          <>
            <dt className="font-medium text-ink/75">Price</dt>
            <dd className="font-semibold text-forest-800">
              {c.price}
              {c.billing && <span className="block font-normal text-ink/70">{c.billing}</span>}
            </dd>
          </>
        )}
      </dl>

      {c.description && <ExpandableText text={c.description} lines={3} className="mt-4 text-base" />}

      <div className="mt-auto pt-6">
        {c.isFull && <p className="mb-3 text-sm font-medium text-ink/80">This class is full. Sign up to join the waitlist.</p>}
        <Link href={`/register?class=${encodeURIComponent(c.id)}`} className="btn-primary" aria-label={`Sign up for ${c.name}`}>
          {c.isFull ? "Join the waitlist" : "Sign up"}
          <ArrowRight className="h-4 w-4" />
        </Link>
      </div>
    </article>
  );
}

function CallButton() {
  return (
    <a href={site.phoneHref} className="btn-accent px-6 py-4 text-base">
      <Phone className="h-5 w-5" />
      Call {site.phone}
    </a>
  );
}

/** No open classes in the kiosk right now: between sessions. */
function ClassesComingSoon() {
  return (
    <>
      <PageHero
        title="New classes are on the way"
        mark="on the way"
        intro="I'm putting the next class schedule together now. Leave your name and number and we'll call you as soon as it's ready, before it goes up here."
        tone="forest"
        aside={
          <FallClassCallback classTitles={[]} intro="We'll call you when the new class schedule is ready." />
        }
      >
        <div className="flex flex-col gap-3 sm:flex-row">
          <CallButton />
        </div>
      </PageHero>
      <Section>
        <p className="max-w-2xl text-ink/70">
          Need something sooner? Our{" "}
          <Link href="/services/private-tutoring" className="link-underline">
            tutoring
          </Link>{" "}
          runs all year,{" "}
          <Link href="/early-learners" className="link-underline">
            Early Learners
          </Link>{" "}
          is our TK to 2nd grade morning program, and{" "}
          <Link href="/apex" className="link-underline">
            APEX
          </Link>{" "}
          is our full-time program.
        </p>
      </Section>
    </>
  );
}

/** The kiosk didn't answer. Never a dead end: the phone and the sign-up page still work. */
function ClassesUnavailable() {
  return (
    <PageHero
      title="Weekly classes for kids"
      mark="for kids"
      intro="The class list didn't load just now. Call and we'll tell you what's open, or check the sign-up page."
      tone="forest"
      aside={<FallClassCallback classTitles={[]} />}
    >
      <div className="flex flex-col gap-3 sm:flex-row">
        <CallButton />
        <Link href="/register" className="btn-outline px-6 py-4 text-base">
          See what&apos;s open
        </Link>
      </div>
    </PageHero>
  );
}

export default async function ClassesPage() {
  const list = await fetchOpenClasses();
  const classes = list?.classes ?? [];
  const fee = classes.find((c) => c.registrationFee)?.registrationFee ?? null;

  return (
    <>
      <JsonLd data={breadcrumbJsonLd([{ name: "Classes", path: "/fall-classes" }])} />
      {list === null ? (
        <ClassesUnavailable />
      ) : classes.length === 0 ? (
        <ClassesComingSoon />
      ) : (
        <>
          <PageHero
            title="Small weekly classes for kids"
            mark="weekly classes"
            intro="Writing, speaking, art, reading and more, in small groups. Pick a class and sign up online, or call and we'll sign your student up on the phone."
            tone="forest"
            aside={
              <CollapsibleOnMobile label="Not ready to sign up? Send the interest form">
                <FallClassCallback classTitles={classes.map((c) => c.name)} />
              </CollapsibleOnMobile>
            }
          >
            <div className="flex flex-col gap-3 sm:flex-row">
              <CallButton />
              <a href="#classes" className="btn-outline px-6 py-4 text-base">
                See the classes
              </a>
            </div>
          </PageHero>

          <Section id="classes" className="scroll-mt-20">
            <div className="max-w-2xl">
              <h2 className="text-3xl font-semibold sm:text-4xl">Classes open now</h2>
              <p className="prose-kairos mt-4 text-base sm:text-lg">
                Each class meets in a small group{fee ? `, plus a ${fee} registration fee` : ""}. Spots go first come,
                first served.
              </p>
            </div>
            <div className="mt-10 grid gap-6 md:grid-cols-2 lg:grid-cols-3">
              {classes.map((c, i) => (
                <Reveal key={c.id} delay={(i % 2) * 0.08} className="h-full">
                  <ClassCard c={c} />
                </Reveal>
              ))}
            </div>
            <p className="mt-12 text-ink/70">
              Looking for something bigger? See{" "}
              <Link href="/early-learners" className="link-underline">
                Early Learners
              </Link>{" "}
              for TK to 2nd grade mornings, or{" "}
              <Link href="/apex" className="link-underline">
                APEX
              </Link>
              , our full-time program.
            </p>
          </Section>
        </>
      )}

      <section className="bg-sand py-16 sm:py-24">
        <div className="container-page grid gap-12 lg:grid-cols-2 lg:gap-16">
          <div>
            <div className="relative aspect-[4/3] overflow-hidden rounded-lg">
              <Image
                src={pagePhotos.fallClasses.src}
                alt={pagePhotos.fallClasses.alt}
                fill
                sizes="(min-width: 1024px) 50vw, 100vw"
                className="object-cover"
              />
            </div>
            <figure className="mt-8">
              <blockquote className="font-display text-xl leading-snug text-forest-900 sm:text-2xl">
                &ldquo;{review.pull}&rdquo;
              </blockquote>
              <figcaption className="mt-3 text-sm text-ink/75">
                {review.author}, {review.role.toLowerCase()} · Google review
              </figcaption>
            </figure>
          </div>

          <div>
            <h2 className="text-3xl font-semibold sm:text-4xl">Signing up</h2>
            <dl className="mt-6 border-t border-forest-200">
              <div className="border-b border-forest-200 py-5">
                <dt className="font-semibold text-forest-900">How do I sign up, and what does it cost?</dt>
                <dd className="prose-kairos mt-1">
                  Pick your classes on the{" "}
                  <Link href="/register" className="link-underline">
                    sign-up page
                  </Link>{" "}
                  and I&apos;ll confirm your spot, or call{" "}
                  <a href={site.phoneHref} className="link-underline">
                    {site.phone}
                  </a>{" "}
                  and we&apos;ll do it over the phone. The price is listed with each class
                  {fee ? `, plus a ${fee} registration fee that covers materials and saves your student's place` : ""}.
                </dd>
              </div>
              <div className="border-b border-forest-200 py-5">
                <dt className="font-semibold text-forest-900">We use charter school funds. Is that okay?</dt>
                <dd className="prose-kairos mt-1">
                  Yes. Let your ES know, and nothing is due until the charter approves it.
                </dd>
              </div>
              <div className="border-b border-forest-200 py-5">
                <dt className="font-semibold text-forest-900">Will the class definitely run?</dt>
                <dd className="prose-kairos mt-1">
                  Each class needs a minimum number of students, and spots go first come, first served. If a class
                  is full, sign up anyway and you&apos;ll be on the waitlist.
                </dd>
              </div>
              <div className="border-b border-forest-200 py-5">
                <dt className="font-semibold text-forest-900">Which days are you closed?</dt>
                <dd className="prose-kairos mt-1">
                  Holidays and breaks are on our{" "}
                  <Link href="/contact#school-calendar" className="link-underline">
                    school calendar
                  </Link>
                  .
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </section>

      <CTASection
        title="Call to save a spot"
        intro="Tell us your student's age and what they're into, and we'll tell you which classes have room."
        primaryLabel="Or sign up online"
        primaryHref="/register"
      />
    </>
  );
}
