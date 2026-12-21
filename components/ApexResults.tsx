import { apex } from "@/lib/content";

const { growthMultiple, percentile, shares, sharesNote, spectrum } = apex.results;

function ordinal(n: number) {
  const tail = n % 100;
  if (tail >= 11 && tail <= 13) return `${n}th`;
  return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th"}`;
}

/**
 * APEX pilot-year results as small charts: growth vs. projection, the class's percentile
 * move, and two "share of results" bars. Charts are aria-hidden; the text carries every number.
 */
export function ApexResults() {
  const projectedWidth = `${(1 / growthMultiple) * 100}%`;

  return (
    <section className="bg-sand py-14 sm:py-20">
      <div className="container-page">
        <h2 className="text-3xl font-semibold sm:text-4xl">Our first year of results</h2>
        <p className="prose-kairos mt-3 max-w-2xl">
          NWEA MAP Growth tests in reading and math, fall to spring, 2025-26 pilot year.
        </p>

        <div className="mt-10 grid gap-4 lg:grid-cols-2">
          {/* Growth vs. projection */}
          <div className="rounded-lg bg-cream p-6 sm:p-8">
            <p className="font-display text-6xl font-semibold leading-none text-forest-800 sm:text-7xl">
              {growthMultiple}x
            </p>
            <p className="mt-3 text-lg leading-snug text-forest-900">
              Students grew {growthMultiple} times as much as projected.
            </p>
            <div className="mt-8 space-y-4" aria-hidden="true">
              <div>
                <div className="flex justify-between text-sm text-ink/75">
                  <span>Projected growth</span>
                  <span>1x</span>
                </div>
                <div className="mt-1.5 h-4 rounded-lg bg-forest-100">
                  <div className="h-full rounded-lg bg-forest-300" style={{ width: projectedWidth }} />
                </div>
              </div>
              <div>
                <div className="flex justify-between text-sm font-semibold text-forest-900">
                  <span>Our students</span>
                  <span>{growthMultiple}x</span>
                </div>
                <div className="mt-1.5 h-4 rounded-lg bg-forest-700" />
              </div>
            </div>
          </div>

          {/* Percentile move */}
          <div className="rounded-lg bg-cream p-6 sm:p-8">
            <p className="font-display text-6xl font-semibold leading-none text-forest-800 sm:text-7xl">
              {ordinal(percentile.fall)} <span className="text-forest-600">to</span> {ordinal(percentile.spring)}
            </p>
            <p className="mt-3 text-lg leading-snug text-forest-900">
              The class&apos;s average national percentile, from fall to spring.
            </p>
            <div className="mt-8" aria-hidden="true">
              <div className="relative h-4 rounded-lg bg-forest-100">
                {/* National average */}
                <div className="absolute inset-y-[-6px] left-1/2 w-px bg-ink/30" />
                <div
                  className="absolute inset-y-0 rounded-lg bg-forest-700"
                  style={{ left: `${percentile.fall}%`, right: `${100 - percentile.spring}%` }}
                />
                <div
                  className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-forest-700 bg-cream"
                  style={{ left: `${percentile.fall}%` }}
                />
                <div
                  className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-forest-700 bg-forest-700"
                  style={{ left: `${percentile.spring}%` }}
                />
              </div>
              <div className="relative mt-3 h-10 text-sm">
                <span className="absolute left-0 text-ink/60">0</span>
                <span
                  className="absolute -translate-x-1/2 text-center leading-tight text-ink/75"
                  style={{ left: `${percentile.fall}%` }}
                >
                  Fall
                </span>
                <span className="absolute left-1/2 top-5 -translate-x-1/2 whitespace-nowrap text-ink/60">
                  National average
                </span>
                <span
                  className="absolute -translate-x-1/2 text-center font-semibold leading-tight text-forest-900"
                  style={{ left: `${percentile.spring}%` }}
                >
                  Spring
                </span>
                <span className="absolute right-0 text-ink/60">100</span>
              </div>
            </div>
          </div>
        </div>

        {/* Share of results */}
        <div className="mt-4 rounded-lg bg-cream p-6 sm:p-8">
          <p className="text-base text-ink/75">{sharesNote}</p>
          <dl className="mt-6 grid gap-8 md:grid-cols-2 md:gap-12">
            {shares.map((s) => (
              <div key={s.percent}>
                <dt className="font-display text-5xl font-semibold leading-none text-forest-800">{s.percent}%</dt>
                <dd className="mt-2 text-lg leading-snug text-forest-900">{s.label}</dd>
                <div className="mt-4 h-4 rounded-lg bg-forest-100" aria-hidden="true">
                  <div className="h-full rounded-lg bg-forest-700" style={{ width: `${s.percent}%` }} />
                </div>
              </div>
            ))}
          </dl>
        </div>

        <p className="prose-kairos mt-8 max-w-3xl text-lg">{spectrum}</p>
      </div>
    </section>
  );
}
