import type { Metadata } from "next";
import { pageMetadata, breadcrumbJsonLd } from "@/lib/seo";
import { JsonLd } from "@/components/JsonLd";
import Link from "next/link";
import { ArrowRight, Phone } from "lucide-react";
import { PageHero } from "@/components/ui/PageHero";
import { Section } from "@/components/ui/Section";
import { CTASection } from "@/components/CTASection";
import { pagePhotos, photos } from "@/lib/photos";
import { site } from "@/lib/site";
import { getSummer, listNames, type Summer } from "@/lib/summer";

// Jackie lists the summer programs in the kiosk (Admin > Website > Summer programs). Until she
// saves some, the page shows the built-in "details coming soon" below.

const COMING_SOON_DESCRIPTION =
  "Summer 2027 at Kairos in Salinas, CA: a Back-to-School Boot Camp runs July 19 to 23 and July 26 to 30. Call or fill out the interest form for details.";

function describe(summer: Summer) {
  const names = listNames(summer.programs.map((p) => p.title));
  return `Summer ${summer.year} at Kairos in Salinas, CA: ${names}. Dates, times and prices.`;
}

export async function generateMetadata(): Promise<Metadata> {
  const summer = await getSummer();
  return pageMetadata({
    title: "Summer Programs in Salinas",
    description: summer ? describe(summer) : COMING_SOON_DESCRIPTION,
    path: "/summer",
    image: pagePhotos.summer,
  });
}

export default async function SummerPage() {
  const summer = await getSummer();
  return summer ? <SummerPrograms summer={summer} /> : <ComingSoon />;
}

function SummerPrograms({ summer }: { summer: Summer }) {
  const names = listNames(summer.programs.map((p) => p.title));
  const intro = summer.intro || `${names}. Dates, times and prices are below.`;
  const two = summer.programs.length > 1;
  return (
    <>
      <JsonLd data={breadcrumbJsonLd([{ name: "Summer Programs", path: "/summer" }])} />
      <PageHero title={`Summer ${summer.year} at Kairos`} mark="Kairos" photo={pagePhotos.summer} intro={intro}>
        <div className="flex flex-col gap-3 sm:flex-row">
          <a href={site.phoneHref} className="btn-primary">
            <Phone className="h-4 w-4" aria-hidden="true" />
            Call {site.phone}
          </a>
          <Link href="/contact" className="btn-outline">
            Interest form
          </Link>
        </div>
      </PageHero>

      <Section className="sm:!pt-14">
        <div className={two ? "grid gap-12 lg:grid-cols-2 lg:gap-16" : "max-w-2xl"}>
          {summer.programs.map((program, i) => (
            <article key={`${i}-${program.title}`} className="flex flex-col border-t-2 border-forest-800 pt-6">
              <h2 className="text-3xl font-semibold sm:text-4xl">{program.title}</h2>
              <p className="mt-2 text-lg font-medium text-forest-700">{program.dates}</p>
              {program.description && (
                <p className="mt-3 text-base leading-relaxed text-ink sm:text-lg">{program.description}</p>
              )}

              {program.times.length > 0 && <Rows title="Times" rows={program.times} />}
              {program.prices.length > 0 ? (
                <Rows title="Prices" rows={program.prices} />
              ) : (
                <p className="mt-6 text-base text-ink">
                  Prices are not set yet. Call us and we will tell you as soon as they are.
                </p>
              )}
              {program.note && <p className="mt-5 text-base text-ink/75">{program.note}</p>}

              <Link href="/contact" className="btn-primary mt-6 self-start">
                Reserve a spot
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </article>
          ))}
        </div>
      </Section>

      <CTASection
        photo={photos.cooking}
        title="Questions about summer?"
        intro="Call us with your student's age and which weeks you're around, and we'll tell you which sessions fit."
      />
    </>
  );
}

function Rows({ title, rows }: { title: string; rows: { label: string; value: string }[] }) {
  return (
    <>
      <h3 className="mt-6 text-base font-semibold text-forest-800">{title}</h3>
      <dl className="mt-2 space-y-2 border-t border-forest-100 pt-3">
        {rows.map((r, i) => (
          <div key={i} className="flex justify-between gap-4 text-base">
            <dt className="text-ink/75">{r.label}</dt>
            <dd className="text-right font-medium text-forest-800">{r.value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

function ComingSoon() {
  return (
    <>
      <JsonLd data={breadcrumbJsonLd([{ name: "Summer Programs", path: "/summer" }])} />
      <PageHero
        title="Summer 2027 at Kairos"
        mark="Kairos"
        photo={pagePhotos.summer}
        intro="Back-to-School Boot Camp: July 19 to 23 and July 26 to 30."
      >
        <div className="flex flex-col gap-3 sm:flex-row">
          <a href={site.phoneHref} className="btn-primary">
            <Phone className="h-4 w-4" aria-hidden="true" />
            Call {site.phone}
          </a>
          <Link href="/contact" className="btn-outline">
            Interest form
          </Link>
        </div>
      </PageHero>

      <Section className="sm:!pt-14">
        <div className="max-w-2xl">
          <h2 className="text-3xl font-semibold sm:text-4xl">Back-to-School Boot Camp</h2>
          <ul className="mt-6 space-y-3 text-xl">
            <li className="border-t border-forest-200 pt-3">
              <span className="font-semibold text-forest-900">Session 1:</span> July 19 to 23
            </li>
            <li className="border-t border-forest-200 pt-3">
              <span className="font-semibold text-forest-900">Session 2:</span> July 26 to 30
            </li>
          </ul>
          <p className="mt-6 text-base leading-relaxed text-ink sm:text-lg">
            Last summer the Boot Camp covered reading, math and language arts. Times and prices are not
            set yet.
            <span className="hidden sm:inline">
              {" "}
              Call us or fill out the interest form with your student&apos;s age and we will tell you as
              soon as they are.
            </span>
          </p>
        </div>
      </Section>

      <CTASection
        photo={photos.cooking}
        title="Want to hear when details are set?"
        intro="Call us or fill out the interest form with your student's age."
      />
    </>
  );
}
