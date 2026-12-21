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

// Bell curve geometry, in a 600 x 220 box: z from -3 to 3 across, baseline at y 200, peak at y 70.
const BELL = { w: 600, base: 200, peak: 70 };
const bellX = (z: number) => ((z + 3) / 6) * BELL.w;
const bellY = (z: number) => BELL.base - (BELL.base - BELL.peak) * Math.exp((-z * z) / 2);
function bellPath(from: number, to: number) {
  const pts: string[] = [];
  for (let z = from; z <= to + 1e-9; z += 0.05) pts.push(`${bellX(z).toFixed(1)},${bellY(z).toFixed(1)}`);
  return `M${bellX(from).toFixed(1)},${BELL.base} L${pts.join(" L")} L${bellX(to).toFixed(1)},${BELL.base} Z`;
}
// The 90th percentile of a normal curve.
const Z90 = 1.2816;
const BELL_ALL = bellPath(-3, 3);
const BELL_TOP = bellPath(Z90, 3);

/** Growth of students nationwide as a bell curve, with the top 10% shaded and our share called out. */
function TopTenBell({ percent, label }: { percent: number; label: string }) {
  const markX = (bellX(Z90) / BELL.w) * 100;
  const arrowX = bellX(1.9);
  return (
    <div aria-hidden="true">
      <div className="relative h-[200px] sm:h-[220px]">
        <svg viewBox={`0 0 ${BELL.w} 220`} preserveAspectRatio="none" className="absolute inset-0 h-full w-full">
          <path d={BELL_ALL} className="fill-forest-200" />
          <path d={BELL_TOP} className="fill-forest-700" />
          <line
            x1={arrowX}
            x2={arrowX}
            y1={92}
            y2={bellY(1.9) - 8}
            strokeWidth="2"
            vectorEffect="non-scaling-stroke"
            className="stroke-forest-800"
          />
          <line
            x1="0"
            x2={BELL.w}
            y1={BELL.base}
            y2={BELL.base}
            strokeWidth="1"
            vectorEffect="non-scaling-stroke"
            className="stroke-forest-300"
          />
        </svg>
        <div className="absolute right-0 top-0 text-right">
          <span className="block font-display text-4xl font-semibold leading-none text-forest-800 sm:text-5xl">
            {percent}%
          </span>
          <span className="mt-1 block text-sm font-semibold text-forest-900">{label}</span>
        </div>
      </div>
      <div className="relative mt-1.5 h-5 text-sm text-ink/60">
        <span className="absolute left-0">Less growth</span>
        <span
          className="absolute -translate-x-1/2 whitespace-nowrap font-semibold text-forest-900"
          style={{ left: `${markX}%` }}
        >
          90th percentile
        </span>
        <span className="absolute right-0 hidden sm:inline">More growth</span>
      </div>
    </div>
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

          <div className="border-t border-forest-300 py-8 sm:py-10">
            <TopTenBell percent={topTenPercent.percent} label={topTenPercent.label} />
            <p className="mt-4 text-base leading-snug text-forest-900 sm:text-lg">
              <span className="sr-only">
                {topTenPercent.percent}% {topTenPercent.label}.{" "}
              </span>
              {topTenPercent.caption}
            </p>
          </div>
        </div>

        <p className="prose-kairos mt-4 max-w-3xl text-lg">{spectrum}</p>
      </div>
    </section>
  );
}
