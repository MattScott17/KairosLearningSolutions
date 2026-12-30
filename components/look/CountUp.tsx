"use client";

import { useEffect, useRef } from "react";

const ordinal = (n: number) => {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  return `${n}${teen ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th")}`;
};

const DURATION = 1600;

/** Counts from one percentile to another when it scrolls into view. The real text is always the final number. */
export function CountUp({ from, to }: { from: number; to: number }) {
  const final = useRef<HTMLSpanElement>(null);
  const counter = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const real = final.current;
    const shown = counter.current;
    if (!real || !shown || !("IntersectionObserver" in window)) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (real.getBoundingClientRect().top < innerHeight) return;

    let frame = 0;
    const finish = () => {
      real.style.color = "";
      shown.textContent = "";
    };
    real.style.color = "transparent";
    shown.textContent = ordinal(from);

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return;
        observer.disconnect();
        let begin: number | undefined;
        const tick = (now: number) => {
          begin ??= now;
          const t = Math.min((now - begin) / DURATION, 1);
          if (t === 1) return finish();
          shown.textContent = ordinal(Math.round(from + (to - from) * (1 - (1 - t) ** 4)));
          frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
      },
      { rootMargin: "0px 0px -20% 0px" }
    );
    observer.observe(real);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      finish();
    };
  }, [from, to]);

  // The final number holds the space, so nothing around it moves while the count runs.
  return (
    <span className="relative inline-block">
      <span ref={final}>{ordinal(to)}</span>
      <span ref={counter} aria-hidden="true" className="absolute left-0 top-0" />
    </span>
  );
}
