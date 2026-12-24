import type { Metadata } from "next";
import Image from "next/image";
import { ArrowRight, Mail, Phone } from "lucide-react";
import { pageMetadata, breadcrumbJsonLd, serviceJsonLd } from "@/lib/seo";
import { JsonLd } from "@/components/JsonLd";
import { PageHero } from "@/components/ui/PageHero";
import { Section, SectionHeading } from "@/components/ui/Section";
import { Reveal } from "@/components/ui/Reveal";
import { ContactForm } from "@/components/ContactForm";
import { StatsBar } from "@/components/StatsBar";
import { Faq } from "@/components/Faq";
import { PhotosFromKairos } from "@/components/home/HomeSections";
import { getTestimonials } from "@/lib/content";
import { monterey, montereyFaqs, montereyPartner } from "@/lib/monterey";
import { montereyOwners, photos } from "@/lib/photos";
import { site } from "@/lib/site";

const heroPhoto = { ...photos.readingTogether, position: "50% 30%" };

export const metadata: Metadata = pageMetadata({
  title: "Tutoring in Monterey, Opening 2027",
  description:
    "One-on-one tutoring for all ages at 850 Munras Avenue, Monterey, opening early 2027. Enrollment is open now. Call or text (831) 500-2520.",
  path: "/monterey",
  image: heroPhoto,
});

// A tutoring family's public Google review, since Monterey starts with tutoring.
const [review] = getTestimonials(["jamie-s"]);

const proofPoints = [
  {
    title: `Open in Salinas since ${site.foundedYear}`,
    body: "Tutoring, homeschool support, classes and a full-time program at our center on South Main Street. This is the same team and the same approach, coming to Monterey.",
  },
  {
    title: "Led by a 30-year educator",
    body: "Jackie has taught 3rd grade through high school, and holds an MA in Educational Leadership and Curriculum & Instruction.",
  },
  {
    title: "It starts with a conversation",
    body: "Before any tutoring starts, we sit down with you to learn your child's strengths, what feels hard, and what you want to be different.",
  },
];

export default function MontereyPage() {
  return (
    <>
      <JsonLd
        data={[
          breadcrumbJsonLd([{ name: "Monterey", path: "/monterey" }]),
          serviceJsonLd({
            name: "Private tutoring in Monterey",
            description: `${monterey.opening}. ${monterey.startingWith.body}`,
            path: "/monterey",
            location: "monterey",
          }),
        ]}
      />
      <PageHero
        title="Kairos is coming to Monterey"
        mark="Monterey"
        variant="dark"
        photo={heroPhoto}
        intro={
          <>
            Personalized learning. Meaningful relationships. Room to grow.
            <span className="mt-3 block font-semibold text-cream">
              {monterey.opening}. Enrollment is open now.
            </span>
            <span className="mt-2 block text-cream/85">
              Our new home:{" "}
              <a href={monterey.mapHref} className="link-underline text-cream underline hover:text-cream" target="_blank" rel="noopener noreferrer">
                {monterey.address}
              </a>
            </span>
          </>
        }
      >
        <div className="flex flex-col gap-3 sm:flex-row">
          <a href="#enroll" className="btn-accent whitespace-nowrap">
            {monterey.ctaLabel}
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </a>
          <a href={site.phoneHref} className="btn-outline whitespace-nowrap" aria-label={`Call or text ${site.phone}`}>
            <Phone className="h-4 w-4" aria-hidden="true" />
            {site.phone}
          </a>
        </div>
      </PageHero>

      <StatsBar />

      {/* A welcome from the owners */}
      <Section container="narrow">
        <Reveal className="grid items-center gap-8 sm:grid-cols-[15rem_1fr] sm:gap-12">
          <div className="relative mx-auto aspect-[603/892] w-full max-w-[17rem] overflow-hidden rounded-lg sm:mx-0 sm:max-w-none">
            <Image
              src={montereyOwners.src}
              alt={montereyOwners.alt}
              fill
              sizes="(max-width: 640px) 17rem, 15rem"
              className="object-cover"
            />
          </div>
          <div>
            <h2 className="text-3xl font-semibold sm:text-4xl">Hello, Monterey</h2>
            <div className="prose-kairos mt-4 space-y-4 text-base sm:text-lg">
              <p>
                I opened Kairos in Salinas in {site.foundedYear} so kids could learn with someone who
                understands how they learn best. Now we&apos;re bringing that same care to the Monterey
                community.
              </p>
              <p>
                My partner {montereyPartner.first} and I are opening in early 2027. You don&apos;t have to wait for the doors to open to talk with us.
              </p>
              <p className="font-display text-forest-800">{monterey.owners}</p>
            </div>
          </div>
        </Reveal>
      </Section>

      {/* Why Kairos */}
      <Section className="bg-sand">
        <SectionHeading
          title="Learning starts with knowing your child"
          intro="Some students need help filling gaps. Others are ready for a bigger challenge. Many just need a place where they can ask questions, have some wins, and start to see themselves as capable learners."
        />
        <div className="mt-10 grid gap-6 md:grid-cols-3">
          {proofPoints.map((p, i) => (
            <Reveal key={p.title} delay={i * 0.08} className="rounded-lg bg-cream p-6">
              <h3 className="text-xl font-semibold">{p.title}</h3>
              <p className="prose-kairos mt-2 text-base">{p.body}</p>
            </Reveal>
          ))}
        </div>
      </Section>

      {/* What's coming */}
      <Section>
        <SectionHeading title="What's coming to Monterey" />
        <div className="mt-8 grid gap-6 md:grid-cols-2">
          <Reveal className="rounded-lg border border-forest-200 bg-forest-50 p-6 sm:p-8">
            <h3 className="text-2xl font-semibold">Starting with {monterey.startingWith.title.toLowerCase()}</h3>
            <p className="prose-kairos mt-3 text-base">{monterey.startingWith.body}</p>
          </Reveal>
          <Reveal delay={0.08} className="rounded-lg border border-forest-100 p-6 sm:p-8">
            <h3 className="text-2xl font-semibold">In the works</h3>
            <ul className="mt-3 space-y-2 text-base">
              {monterey.comingLater.map((item) => (
                <li key={item} className="flex items-center gap-3">
                  <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-gold-500" />
                  {item}
                </li>
              ))}
            </ul>
            <p className="prose-kairos mt-4 text-base">
              Tell us what your family needs. It helps us decide what to open next.
            </p>
          </Reveal>
        </div>
      </Section>

      <PhotosFromKairos exclude={[photos.readingTogether]} />

      {/* One review from a Salinas tutoring family */}
      <Section className="bg-forest-900" container="narrow">
        <Reveal>
          <figure>
          <blockquote className="font-display text-2xl leading-snug text-cream sm:text-3xl">
            &ldquo;{review.pull}&rdquo;
          </blockquote>
          <figcaption className="mt-5 text-base text-cream/80">
            {review.author}, Salinas tutoring parent, from a Google review
          </figcaption>
          </figure>
        </Reveal>
      </Section>

      <Faq items={montereyFaqs} title="Questions about Monterey" />

      {/* Enrollment form */}
      <section id="enroll" className="scroll-mt-24 bg-sand py-12 sm:py-24">
        <div className="container-page grid gap-12 lg:grid-cols-5">
          <div className="min-w-0 lg:col-span-2">
            <h2 className="text-3xl font-semibold sm:text-4xl">Let&apos;s talk about your child</h2>
            <p className="prose-kairos mt-4 text-base sm:text-lg">
              Tell us what&apos;s going well, what feels hard, and what you hope will be different. We&apos;ll
              get back to you about Monterey enrollment and upcoming availability.
            </p>
            <div className="mt-6 space-y-3 text-base">
              <a href={site.phoneHref} className="link-underline flex min-h-11 items-center gap-3 font-semibold">
                <Phone className="h-5 w-5 text-forest-700" aria-hidden="true" />
                Call or text {site.phone}
              </a>
              <a href={site.emailHref} className="link-underline flex min-h-11 items-center gap-3 break-all font-semibold">
                <Mail className="h-5 w-5 shrink-0 text-forest-700" aria-hidden="true" />
                {site.email}
              </a>
            </div>
            <p className="prose-kairos mt-8 text-base">
              We&apos;ll post opening updates and grand opening details on this page. We can&apos;t wait to
              meet your family.
            </p>
          </div>
          <div className="min-w-0 lg:col-span-3">
            <div className="rounded-lg border border-forest-100 bg-cream p-6 sm:p-8">
              <h3 className="text-2xl font-semibold">{monterey.ctaLabel}</h3>
              <div className="mt-6">
                <ContactForm
                  defaultInterest={monterey.interest}
                  messagePlaceholder="Your child's age and grade, what they need help with, and any questions about Monterey."
                />
              </div>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
