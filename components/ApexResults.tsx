import { apex } from "@/lib/content";

const { growthMultiple, percentile, twiceProjected, topTenPercent, spectrum } = apex.results;

function ordinal(n: number) {
  const tail = n % 100;
  if (tail >= 11 && tail <= 13) return `${n}th`;
  return `${n}${{ 1: "st", 2: "nd", 3: "rd" }[n % 10] ?? "th"}`;
}

/** Two bars, projected vs. actual growth. The tall bar carries the headline number. */
function GrowthBars() {
  const tall = 200;
  const short = Math.round(tall / growthMultiple);
  return (
    <div className="flex w-fit items-end gap-5 border-b border-forest-300 sm:gap-6" aria-hidden="true">
      <div className="flex w-28 flex-col items-center">
        <span className="mb-2 font-display text-2xl font-semibold text-forest-600">1x</span>
        <div className="w-full rounded-t-lg bg-forest-200" style={{ height: short }} />
      </div>
      <div className="flex w-28 flex-col items-center">
        <span className="mb-2 font-display text-5xl font-semibold leading-none text-forest-800 sm:text-6xl">
          {growthMultiple}x
        </span>
        <div className="w-full rounded-t-lg bg-forest-700" style={{ height: tall }} />
      </div>
    </div>
  );
}

/** Phone version: the number up top, then two short horizontal bars. */
function GrowthBarsCompact() {
  return (
    <div>
      <p className="font-display text-6xl font-semibold leading-none text-forest-800" aria-hidden="true">
        {growthMultiple}x
      </p>
      <div className="mt-5 space-y-2.5" aria-hidden="true">
        <div className="flex items-center gap-3">
          <span className="w-20 shrink-0 text-sm text-ink/70">Projected</span>
          <div className="h-5 flex-1">
            <div className="h-full rounded-r-lg bg-forest-200" style={{ width: `${100 / growthMultiple}%` }} />
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="w-20 shrink-0 text-sm font-semibold text-forest-900">APEX</span>
          <div className="h-5 flex-1 rounded-r-lg bg-forest-700" />
        </div>
      </div>
    </div>
  );
}

function GrowthLegend() {
  return (
    <div className="mt-2 flex gap-5 text-sm sm:gap-6" aria-hidden="true">
      <span className="w-28 text-center text-ink/70">Projected</span>
      <span className="w-28 whitespace-nowrap text-center font-semibold text-forest-900">APEX students</span>
    </div>
  );
}

/** A 0 to 100 ruler with the fall and spring class averages and the national average marked. */
function PercentileRuler() {
  const { fall, spring } = percentile;
  return (
    <div aria-hidden="true">
      <div className="relative h-24">
        <div className="absolute bottom-4 -translate-x-1/2 text-center" style={{ left: `${fall}%` }}>
          <span className="block font-display text-3xl font-semibold leading-none text-forest-600 sm:text-4xl">
            {ordinal(fall)}
          </span>
          <span className="mt-1 block text-sm text-ink/70">fall</span>
        </div>
        <div className="absolute bottom-4 -translate-x-1/2 text-center" style={{ left: `${spring}%` }}>
          <span className="block font-display text-5xl font-semibold leading-none text-forest-800 sm:text-6xl">
            {ordinal(spring)}
          </span>
          <span className="mt-1 block text-sm font-semibold text-forest-900">spring</span>
        </div>
      </div>
      <div className="relative h-6">
        <div className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 bg-forest-300" />
        {Array.from({ length: 11 }, (_, i) => (
          <div
            key={i}
            className="absolute top-1/2 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 bg-forest-300"
            style={{ left: `${i * 10}%` }}
          />
        ))}
        {/* National average */}
        <div className="absolute left-1/2 top-0 h-11 w-0.5 -translate-x-1/2 bg-ink/40" />
        {/* The move, fall to spring */}
        <div
          className="absolute top-1/2 h-2 -translate-y-1/2 bg-forest-700"
          style={{ left: `${fall}%`, right: `${100 - spring}%` }}
        />
        <div
          className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-forest-700 bg-cream"
          style={{ left: `${fall}%` }}
        />
        <div
          className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-forest-700"
          style={{ left: `${spring}%` }}
        />
      </div>
      <div className="relative mt-1 h-10 text-sm text-ink/60">
        <span className="absolute left-0">0</span>
        <span className="absolute left-1/2 top-5 -translate-x-1/2 whitespace-nowrap">National average</span>
        <span className="absolute right-0">100</span>
      </div>
    </div>
  );
}

/** 100 dots, one per result, with `percent` of them filled. */
function DotGrid({ percent }: { percent: number }) {
  return (
    <div
      className="grid w-full grid-cols-[repeat(20,minmax(0,1fr))] gap-1 sm:w-[150px] sm:shrink-0 sm:grid-cols-10"
      aria-hidden="true"
    >
      {Array.from({ length: 100 }, (_, i) => (
        <span
          key={i}
          className={`aspect-square rounded-full ${i < percent ? "bg-forest-700" : "bg-forest-200"}`}
        />
      ))}
    </div>
  );
}

/** A ring filled to `percent`, with a tick where the national share would be. */
function ShareRing({ percent, expected }: { percent: number; expected: number }) {
  const r = 52;
  const c = 2 * Math.PI * r;
  // Tick at `expected`%, measured clockwise from 12 o'clock.
  const angle = (expected / 100) * 2 * Math.PI - Math.PI / 2;
  const tick = (d: number) => [60 + d * Math.cos(angle), 60 + d * Math.sin(angle)];
  const [x1, y1] = tick(r - 16);
  const [x2, y2] = tick(r + 16);
  return (
    <svg viewBox="0 0 120 120" className="h-32 w-32 shrink-0 sm:h-40 sm:w-40" aria-hidden="true">
      <circle cx="60" cy="60" r={r} fill="none" strokeWidth="14" className="stroke-forest-200" />
      <circle
        cx="60"
        cy="60"
        r={r}
        fill="none"
        strokeWidth="14"
        strokeDasharray={`${(percent / 100) * c} ${c}`}
        transform="rotate(-90 60 60)"
        className="stroke-forest-700"
      />
      <line x1={x1} y1={y1} x2={x2} y2={y2} strokeWidth="3" className="stroke-gold-500" />
      <text x="60" y="60" textAnchor="middle" dominantBaseline="central" className="fill-forest-800 font-display text-[30px] font-semibold">
        {percent}%
      </text>
    </svg>
  );
}

/**
 * APEX pilot-year results, each number drawn as its own small chart. Charts are aria-hidden;
 * the visible and sr-only text carry every number.
 */
export function ApexResults() {
  return (
    <section className="bg-sand py-14 sm:py-20">
      <div className="container-page">
        <h2 className="text-3xl font-semibold sm:text-4xl">Our first year of results</h2>
        <p className="prose-kairos mt-3 max-w-2xl">
          NWEA MAP Growth tests in reading and math, fall to spring, 2025-26 pilot year.
        </p>

        <div className="mt-10 grid gap-x-16 lg:grid-cols-2">
          <div className="border-t border-forest-300 py-8 sm:flex sm:items-end sm:gap-10 sm:py-10">
            <div className="sm:hidden">
              <GrowthBarsCompact />
            </div>
            <div className="hidden shrink-0 sm:block">
              <GrowthBars />
              <GrowthLegend />
            </div>
            <p className="mt-4 max-w-xs text-lg leading-snug text-forest-900 sm:mb-9 sm:mt-0">
              <span className="sr-only">{growthMultiple}x. </span>
              Students grew {growthMultiple} times as much as their projected growth.
            </p>
          </div>

          <div className="border-t border-forest-300 py-8 sm:py-10">
            <PercentileRuler />
            <p className="mt-3 max-w-md text-lg leading-snug text-forest-900">
              <span className="sr-only">
                {ordinal(percentile.fall)} in fall to {ordinal(percentile.spring)} in spring.{" "}
              </span>
              The class&apos;s average national percentile went from just below average to well above it.
            </p>
          </div>

          <div className="flex flex-col-reverse gap-5 border-t border-forest-300 py-8 sm:flex-row sm:items-center sm:gap-8 sm:py-10">
            <DotGrid percent={twiceProjected.percent} />
            <div>
              <p className="font-display text-5xl font-semibold leading-none text-forest-800 sm:text-6xl">
                {twiceProjected.percent}%
              </p>
              <p className="mt-2 text-base leading-snug text-forest-900 sm:text-lg">{twiceProjected.label}</p>
            </div>
          </div>

          <div className="flex items-center gap-5 border-t border-forest-300 py-8 sm:gap-8 sm:py-10">
            <ShareRing percent={topTenPercent.percent} expected={topTenPercent.expected} />
            <div>
              <p className="text-base leading-snug text-forest-900 sm:text-lg">
                <span className="sr-only">{topTenPercent.percent}% </span>
                {topTenPercent.label}.
              </p>
              <p className="mt-3 flex items-center gap-2 text-sm text-ink/75">
                <span className="inline-block h-3.5 w-1 rounded-sm bg-gold-500" aria-hidden="true" />
                Nationwide, only {topTenPercent.expected}% do.
              </p>
            </div>
          </div>
        </div>

        <p className="prose-kairos mt-4 max-w-3xl text-lg">{spectrum}</p>
      </div>
    </section>
  );
}
