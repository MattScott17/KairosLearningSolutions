import type { Metadata } from "next";
import { pageMetadata, breadcrumbJsonLd } from "@/lib/seo";
import { JsonLd } from "@/components/JsonLd";
import { PageHero } from "@/components/ui/PageHero";
import { Section } from "@/components/ui/Section";
import { CTASection } from "@/components/CTASection";
import { HandArrow } from "@/components/concepts/HandDrawn";
import { photos } from "@/lib/photos";
import { site } from "@/lib/site";
import Image from "next/image";
import Link from "next/link";
import { Phone } from "lucide-react";

export const metadata: Metadata = pageMetadata({
  title: "District Partnerships in Salinas",
  description:
    "Kairos Learning Solutions partners with school districts in and around Salinas, CA. Call Jackie to talk about what your students need.",
  path: "/district-partnerships",
});

const steps: { title: string; note?: string }[] = [
  { title: "On-site after-school programs" },
  { title: "For children who stay after the school day" },
  { title: "We start with a conversation", note: "About who your students are and where they need support." },
];

export default function DistrictPartnershipsPage() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd([{ name: "District Partnerships", path: "/district-partnerships" }])} />
      <PageHero
        title="District partnerships"
        mark="partnerships"
        photo={photos.studentsLearning}
        intro="We bring our teachers and small-group approach to more students. If you work for a district or school, call or send us a message."
      >
        <div className="flex flex-col gap-3 sm:flex-row">
          <a href={site.phoneHref} className="btn-primary">
            <Phone className="h-4 w-4" aria-hidden="true" />
            Call {site.phone}
          </a>
          <Link href="/contact" className="btn-outline">
            Send a message
          </Link>
        </div>
      </PageHero>
      <Section>
        {/* A framed photo and three short steps. Side by side on wider screens. */}
        <h2 className="text-3xl font-semibold sm:text-4xl md:text-center">What we do with districts</h2>
        <div className="md:mt-10 md:grid md:grid-cols-2 md:items-center md:gap-10 lg:gap-16">
          <div className="arch relative mt-6 aspect-[4/5] w-full overflow-hidden border-8 border-cream ring-1 ring-forest-300 md:mx-auto md:mt-0 md:max-w-md">
            <Image
              src={photos.teamwork.src}
              alt={photos.teamwork.alt}
              fill
              sizes="(max-width: 767px) 100vw, 28rem"
              className="object-cover"
            />
          </div>
          <ol className="mt-6 md:mt-0">
            {steps.map((step, i) => (
              <li key={step.title} className="text-center">
                {i > 0 && <HandArrow className="mx-auto my-2 h-12 w-10 text-gold-500 md:my-4 md:h-16 md:w-14" />}
                <p className="font-display text-2xl font-semibold leading-snug text-forest-900 md:text-3xl">
                  {step.title}
                </p>
                {step.note && (
                  <p className="mx-auto mt-2 max-w-xs text-base text-ink md:max-w-sm md:text-lg">
                    {step.note}
                    <span className="hidden md:inline"> Every partnership looks different.</span>
                  </p>
                )}
              </li>
            ))}
          </ol>
        </div>
      </Section>
      <CTASection
        title="Let's talk"
        intro="Call us or send a message and we will talk through what would work for your district."
        primaryLabel="Send a message"
      />
    </>
  );
}
