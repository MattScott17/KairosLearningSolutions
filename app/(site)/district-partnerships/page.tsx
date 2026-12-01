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
  title: "District Partnerships",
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
        {/* Phones: a photo, then three short steps */}
        <div className="md:hidden">
          <h2 className="text-3xl font-semibold">What we do with districts</h2>
          <div className="arch relative mt-6 aspect-[4/5] overflow-hidden border-8 border-cream ring-1 ring-forest-300">
            <Image src={photos.teamwork.src} alt={photos.teamwork.alt} fill sizes="100vw" className="object-cover" />
          </div>
          <ol className="mt-6">
            {steps.map((step, i) => (
              <li key={step.title} className="text-center">
                {i > 0 && <HandArrow className="mx-auto my-2 h-12 w-10 text-gold-500" />}
                <p className="font-display text-2xl font-semibold leading-snug text-forest-900">{step.title}</p>
                {step.note && <p className="mx-auto mt-2 max-w-xs text-base text-ink">{step.note}</p>}
              </li>
            ))}
          </ol>
        </div>

        <div className="hidden items-center gap-8 md:grid lg:grid-cols-2 lg:gap-16">
          <div>
        <h2 className="text-3xl font-semibold sm:text-4xl">What we do with districts</h2>
        <p className="mt-4 text-base sm:text-lg leading-relaxed text-ink">
          We run on-site after-school programs for children who stay after the school day. Every
          partnership looks different, so we start with a conversation about who your students are
          and where they need support.
        </p>
          </div>
          <div className="relative aspect-[4/3] overflow-hidden rounded-lg">
            <Image
              src={photos.teamwork.src}
              alt={photos.teamwork.alt}
              fill
              sizes="(max-width: 1024px) 100vw, 50vw"
              className="object-cover"
            />
          </div>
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
