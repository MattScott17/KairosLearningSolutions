import Image from "next/image";
import Link from "next/link";
import { apex, getTestimonials } from "@/lib/content";
import { monterey } from "@/lib/monterey";
import { cutouts, photos } from "@/lib/photos";
import { site } from "@/lib/site";
import { CountUp } from "./CountUp";
import { HeroStage } from "./HeroStage";
import { InView } from "./InView";
import { InterestForm } from "./InterestForm";
import { LookBar } from "./LookBar";
import { ProgramRows } from "./ProgramRows";
import { WhoWeHelp } from "./WhoWeHelp";
import { Words } from "./Words";
import styles from "./look.module.css";

const wrap = "mx-auto w-full max-w-[90rem] px-5 sm:px-8 lg:px-12";
const poster = "font-poster font-black leading-[0.9] tracking-[-0.035em] text-forest-950";

const [review] = getTestimonials(["erica-r"]);
const { fall, spring } = apex.results.percentile;

const steps = [
  { title: "Tell us about your child", body: "Fill out the short form on this page, or call. It takes less than a minute." },
  { title: "We call you back", body: "We ask what your child is good at and what feels hard, then tell you where we'd start." },
  { title: "Come see it", body: `Visit us at ${site.address.street} in ${site.address.city}, meet the teachers and see if it feels right.` },
];

export function LookHome() {
  return (
    <>
      {/* First screen: who we help, kids at work, and the interest form */}
      <div data-form-area className="flex flex-col overflow-x-clip lg:min-h-[calc(100svh-4.5rem)]">
        <div className={`${wrap} pb-[9vw] pt-3 sm:pb-16 sm:pt-4 lg:pb-[8.5svh] lg:pt-4`}>
          <h1 className={`${styles.title} ${styles.onLoad} ${poster}`}>
            <span className="block lg:inline"><Words text="Catch up." /></span> <span className="block lg:inline"><Words text="Get ahead." start={2} /></span>
          </h1>
          <p className="mt-4 text-lg font-semibold leading-snug sm:mt-6 sm:text-2xl lg:text-[clamp(1.0625rem,1.64vw,1.5rem)]">
            Tutoring, homeschool support and full{"\u2011"}time school in Salinas, for kids who need more than regular school gives them.
          </p>
        </div>
        <HeroStage />
        <div className="bg-forest-950 text-cream">
          <div className={`${wrap} pb-8 pt-5 sm:pt-12 lg:pb-9`}>
            <InterestForm id="interest" tone="dark" title="Tell us about your child." />
          </div>
        </div>
      </div>

      <section className={`${wrap} py-16 lg:py-28`}>
        <InView>
          <h2 className={`${poster} text-[clamp(3.25rem,8.2vw,7.5rem)]`}>
            <Words text="Who we help." />
          </h2>
        </InView>
        <WhoWeHelp />
      </section>

      <section id="programs" className="mx-auto max-w-[90rem] scroll-mt-16 pb-16 lg:pb-28">
        <InView>
          <h2 className={`${poster} max-w-[90rem] px-5 text-[clamp(3.25rem,8.2vw,7.5rem)] sm:px-8 lg:px-12`}>
            <span className="lg:block"><Words text="Five ways in." /></span> <span className="lg:block"><Words text="Every price up front." start={3} /></span>
          </h2>
        </InView>
        <ProgramRows />
      </section>

      <InView as="section" className={`${styles.panel} [--panel:theme(colors.paper.orange)]`}>
        <div className={`${wrap} grid gap-8 py-16 lg:grid-cols-[auto_1fr] lg:items-end lg:gap-14 lg:py-24`}>
          <h2 className={`${poster} text-[clamp(4.5rem,11.6vw,11rem)] lg:whitespace-nowrap`}>
            {fall}rd to <CountUp from={fall} to={spring} />
          </h2>
          <div className={`${styles.rise} max-w-md text-lg`}>
            <p>
              That&apos;s how far our APEX class moved in national percentile ranking, on average, in
              our 2025-26 pilot year. Students grew {apex.results.growthMultiple} times what was
              projected in reading and math.
            </p>
            <Link href="/apex" className={`${styles.textLink} mt-3 inline-flex min-h-11 items-center`}>
              See how APEX works
            </Link>
          </div>
        </div>
      </InView>

      <InView as="section" aria-label="From a Kairos parent" className={`${styles.panel} [--panel:theme(colors.paper.pink)]`}>
        <figure className={`${wrap} py-16 lg:py-28`}>
          <blockquote className={`${poster} max-w-[11.5em] text-[clamp(3rem,8.6vw,8.25rem)] [hanging-punctuation:first]`}>
            <Words text={`\u201C${review.pull}\u201D`} />
          </blockquote>
          <figcaption className={`${styles.rise} mt-8 flex flex-wrap items-center gap-x-6 gap-y-1 text-lg`}>
            <span className="font-semibold">
              {review.author}, Kairos parent, on {review.source}
            </span>
            <Link href="/about#reviews" className={`${styles.textLink} inline-flex min-h-11 items-center`}>
              Read more reviews
            </Link>
          </figcaption>
        </figure>
      </InView>

      <InView as="section" className={`${styles.panel} overflow-hidden [--panel:theme(colors.paper.sky)]`}>
        <div className="mx-auto grid max-w-[90rem] lg:grid-cols-[1fr_1.1fr]">
          <div className="relative order-last aspect-square overflow-hidden sm:aspect-[5/4] lg:order-none lg:aspect-auto">
            <Image
              src={photos.smallGroup.src}
              alt={photos.smallGroup.alt}
              fill
              sizes="(max-width: 1024px) 100vw, 48vw"
              className={`${styles.drift} object-cover object-[62%_50%]`}
            />
          </div>
          <div className="px-5 py-16 sm:px-8 lg:px-12 lg:py-28">
            <h2 className={`${poster} text-[clamp(3.25rem,7.4vw,6.75rem)]`}>
              <Words text="How it starts" />
            </h2>
            <InView as="ol" className="mt-8 lg:mt-12">
              {steps.map((s, i) => (
                <li
                  key={s.title}
                  className={`${styles.rule} grid grid-cols-[3.25rem_1fr] pb-6 pt-[1.6875rem] lg:grid-cols-[6rem_1fr]`}
                  style={{ "--i": i * 2 } as React.CSSProperties}
                >
                  <span aria-hidden="true" className={`${styles.rise} font-poster text-5xl font-black leading-[0.8] lg:text-7xl`}>
                    {i + 1}
                  </span>
                  <div className={styles.rise}>
                    <h3 className="font-poster text-[1.75rem] font-black leading-none tracking-[-0.025em] text-forest-950 lg:text-4xl">
                      {s.title}
                    </h3>
                    <p className="mt-2 max-w-md text-lg">{s.body}</p>
                  </div>
                </li>
              ))}
            </InView>
          </div>
        </div>
      </InView>

      <InView as="section" className={`${wrap} grid gap-6 py-16 lg:grid-cols-[1.1fr_1fr] lg:items-end lg:gap-14 lg:py-24`}>
        <h2 className={`${poster} text-[clamp(3.25rem,7.4vw,6.75rem)]`}>
          <Words text="Closer to Monterey?" />
        </h2>
        <div className={`${styles.rise} max-w-md text-lg`}>
          <p>
            Our second center is at {monterey.address}. {monterey.opening}, starting with private
            tutoring for every age and subject.
          </p>
          <Link href="/monterey" className={`${styles.textLink} mt-3 inline-flex min-h-11 items-center`}>
            See Kairos Monterey
          </Link>
        </div>
      </InView>

      <section data-form-area className="overflow-hidden bg-paper-sun">
        <div className={`${wrap} relative pb-14 pt-16 lg:pb-24 lg:pt-28`}>
          <InView>
            <h2 className={`${poster} max-w-[7em] text-[clamp(4rem,11vw,10.5rem)]`}>
              <Words text="Where should we start?" />
            </h2>
          </InView>
          <div className="mt-8 lg:mt-14 lg:max-w-[62%]">
            <InterestForm id="interest-end" tone="sun" />
          </div>
          <InView className="pointer-events-none absolute bottom-0 right-8 hidden h-[76%] w-[32%] lg:block">
            <Image
              src={cutouts.smilingGirl.src}
              alt=""
              width={cutouts.smilingGirl.width}
              height={cutouts.smilingGirl.height}
              sizes="36vw"
              className={`${styles.popUp} h-full w-full object-contain object-right-bottom`}
            />
          </InView>
        </div>
      </section>

      <LookBar />
    </>
  );
}
