import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { PageHero } from "@/components/ui/PageHero";
import { RegistrationForm } from "@/components/RegistrationForm";
import { priced } from "@/lib/content";
import { getPrices } from "@/lib/prices";
import { charterNote, registrationGroups } from "@/lib/registration";
import { fallClassesAreOver, site } from "@/lib/site";

// Once the fall session ends, this stays the registration form for APEX, homeschool support,
// tutoring and early learners, without the fall classes or the "Fall 2026" title.
export async function generateMetadata(): Promise<Metadata> {
  const over = fallClassesAreOver();
  return {
    ...pageMetadata({
      title: over ? "Student Registration" : "Fall 2026 Registration",
      description: over
        ? "Register with Kairos in Salinas, CA: APEX, homeschool support, tutoring and early learners. Spots are first come, first served."
        : "Register for Fall 2026 at Kairos in Salinas, CA: APEX, homeschool support, tutoring, early learners and fall classes. Spots are first come, first served.",
      path: "/fall-classes/register",
    }),
    robots: { index: false, follow: true },
  };
}

type Props = { searchParams: Promise<{ class?: string }> };

export default async function RegisterPage({ searchParams }: Props) {
  const requested = (await searchParams).class;
  const over = fallClassesAreOver();
  const groups = over ? registrationGroups.filter((g) => g.title !== "Fall classes") : registrationGroups;
  const initialClass = groups.some((g) => g.options.some((o) => o.id === requested)) ? requested : undefined;
  const { registrationFees } = priced(await getPrices());

  return (
    <>
      <PageHero
        title={over ? "Student registration" : "Fall 2026 registration"}
        mark="registration"
        intro={
          <>
            Fill this out once per family, up to three students. Rather register by phone? Call{" "}
            <a href={site.phoneHref} className="link-underline inline-block py-2 -my-2">
              {site.phone}
            </a>{" "}
            and we will do it together.
          </>
        }
      />

      <section className="py-10 sm:py-14">
        <div className="container-page grid gap-12 lg:grid-cols-[1fr_300px] lg:gap-16">
          <div>
            <RegistrationForm initialClass={initialClass} fees={registrationFees} groups={groups} />
          </div>

          <aside className="hidden lg:block">
            <div className="rounded-lg bg-sand p-6 lg:sticky lg:top-28">
              <h2 className="text-lg font-semibold">Good to know</h2>
              <dl className="mt-4 space-y-4 text-sm">
                <div>
                  <dt className="font-semibold text-forest-900">Questions?</dt>
                  <dd className="mt-1 text-ink/80">
                    <a href={site.phoneHref} className="link-underline inline-flex min-h-11 items-center">
                      Call {site.phone}
                    </a>
                    <br />
                    <a href={site.emailHref} className="link-underline inline-flex min-h-11 items-center">
                      Send us an email
                    </a>
                  </dd>
                </div>
                <div className="hidden lg:block">
                  <dt className="font-semibold text-forest-900">Registration fees</dt>
                  <dd className="mt-1 space-y-1 text-ink/80">
                    {registrationFees.map((f) => (
                      <p key={f.label} className="flex justify-between gap-3">
                        <span>{f.label}</span>
                        <span className="shrink-0 font-semibold text-forest-800">{f.value}</span>
                      </p>
                    ))}
                  </dd>
                </div>
                <div className="hidden lg:block">
                  <dt className="font-semibold text-forest-900">Charter school funds</dt>
                  <dd className="mt-1 text-ink/80">{charterNote}</dd>
                </div>
                <div>
                  <dt className="font-semibold text-forest-900">Class sizes</dt>
                  <dd className="mt-1 text-ink/80">Each class needs a minimum number of students to run.</dd>
                </div>
              </dl>
            </div>
          </aside>
        </div>
      </section>
    </>
  );
}
