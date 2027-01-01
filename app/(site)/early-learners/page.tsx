import type { Metadata } from "next";
import { pageMetadata, breadcrumbJsonLd, serviceJsonLd } from "@/lib/seo";
import { JsonLd } from "@/components/JsonLd";
import { Faq } from "@/components/Faq";
import { HandArrow } from "@/components/concepts/HandDrawn";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Check, Clock, Phone } from "lucide-react";
import { PageHero } from "@/components/ui/PageHero";
import { Section } from "@/components/ui/Section";
import { CTASection } from "@/components/CTASection";
import { earlyLearners, faqs, priced } from "@/lib/content";
import { getPrices, usd, type Prices } from "@/lib/prices";
import { pagePhotos, photos } from "@/lib/photos";
import { site } from "@/lib/site";

function describe(p: Prices) {
  return `A half-day program for TK through 2nd grade in Salinas, CA. Children are grouped by skill instead of grade. Tuesday to Thursday, 9 AM to noon, ${usd(p.earlyLearnersCore)} a month.`;
}

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    title: "TK to 2nd Grade Program in Salinas",
    description: describe(await getPrices()),
    path: "/early-learners",
    image: pagePhotos.earlyLearners,
  });
}

const groupPhotos = [photos.blockPlay, photos.paintingClass, photos.craftProject];

export default async function EarlyLearnersPage() {
  const prices = await getPrices();
  const { earlyLearnersPricing: pricing } = priced(prices);
  return (
    <>
      <JsonLd
        data={[
          breadcrumbJsonLd([{ name: "Early Learners", path: "/early-learners" }]),
          serviceJsonLd({
            name: "Early Learners half-day program in Salinas",
            description: describe(prices),
            path: "/early-learners",
          }),
        ]}
      />
      <PageHero
        title={`${earlyLearners.name}, ${earlyLearners.ageRange}`}
        mark={earlyLearners.ageRange}
        intro={earlyLearners.intro}
        photo={pagePhotos.earlyLearners}
      >
        <div className="flex flex-col gap-3 sm:flex-row">
          <a href={site.phoneHref} className="btn-accent">
            <Phone className="h-4 w-4" />
            Call {site.phone}
          </a>
          <Link href="/contact" className="btn-outline">
            Interest form
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
        <p className="mt-4 text-lg font-semibold text-forest-900">
          {pricing[0].value.replace(" / ", " a ")}, {earlyLearners.schedule[0].value.replace(/ (AM|PM)/g, "\u00a0$1")}.
        </p>
      </PageHero>

      {/* The three groups as a path: the photo swaps sides and an arrow leads to the next */}
      <Section>
        <h2 className="text-3xl font-semibold sm:text-4xl md:text-center">Three groups, by skill</h2>
        <ol className="mx-auto mt-8 max-w-3xl md:mt-12">
          {earlyLearners.groups.map((group, i) => {
            const photo = groupPhotos[i % groupPhotos.length];
            const flip = i % 2 === 1;
            return (
              <li key={group.name}>
                <div className={`flex items-center gap-5 md:gap-14 ${flip ? "flex-row-reverse" : ""}`}>
                  <div className="arch relative aspect-[4/5] w-32 shrink-0 overflow-hidden border-4 border-cream ring-1 ring-forest-300 md:w-72 md:border-8">
                    <Image
                      src={photo.src}
                      alt={photo.alt}
                      fill
                      sizes="(max-width: 767px) 8rem, 18rem"
                      className="object-cover"
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="font-display text-2xl font-semibold text-forest-900 md:text-4xl">{group.name}</h3>
                    <ul className="mt-2 space-y-2 md:hidden">
                      {group.points.map((point) => (
                        <li key={point} className="flex gap-2 text-base leading-snug text-ink">
                          <Check aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-forest-600" />
                          {point}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-3 hidden text-xl leading-relaxed text-ink md:block">{group.body}</p>
                  </div>
                </div>
                {i < earlyLearners.groups.length - 1 && (
                  <HandArrow
                    className={`mx-auto my-2 h-14 w-11 text-gold-500 md:h-20 md:w-16 ${flip ? "-scale-x-100" : ""}`}
                  />
                )}
              </li>
            );
          })}
        </ol>
      </Section>

      <Section className="bg-sand">
        <h2 className="text-3xl font-semibold sm:text-4xl">Schedule and prices</h2>
        <ul className="mt-8 grid gap-5 md:grid-cols-2">
          {earlyLearners.schedule.map((s) => (
            <li key={s.label} className="flex flex-col overflow-hidden rounded-lg border border-forest-200 bg-cream">
              <div className="flex-1 p-5">
                <h3 className="font-display text-xl font-semibold text-forest-900">{s.label}</h3>
                <p className="mt-3 flex items-center gap-3 text-base text-ink">
                  <Clock aria-hidden="true" className="h-5 w-5 shrink-0 text-forest-600" />
                  {s.value.replace("Tuesday to Thursday, 9:00 AM to 12:00 PM", "Tue to Thu, 9 AM to noon")}
                </p>
              </div>
              <p className="bg-forest-900 px-5 py-3 font-display text-2xl font-semibold text-cream">
                {pricing.find((p) => p.label === s.label)?.value.replace(" / ", " a ")}
              </p>
            </li>
          ))}
        </ul>
      </Section>

      <Faq items={faqs.earlyLearners} />
      <CTASection
        title="Come see the space"
        intro="Call or fill out the interest form. You can see the space, meet the teachers, and ask which group your child would start in."
        primaryHref="/contact"
        photo={photos.handprints}
      />
    </>
  );
}
