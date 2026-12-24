"use client";

import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { lookPrograms, type PaperColor } from "@/lib/look";
import { InView } from "./InView";
import { useLook } from "./LookProvider";
import styles from "./look.module.css";

const rowColor: Record<PaperColor, string> = {
  sun: "[--row:theme(colors.paper.sun)]",
  pink: "[--row:theme(colors.paper.pink)]",
  sky: "[--row:theme(colors.paper.sky)]",
  orange: "[--row:theme(colors.paper.orange)]",
};

export function ProgramRows() {
  const { match } = useLook();
  return (
    <InView as="ul" className="mt-10 border-b-[3px] border-forest-950 lg:mt-14">
      {lookPrograms.map((p, i) => {
        const fits = match?.program?.key === p.key;
        return (
          <li key={p.key} className={`${styles.rule} pt-[3px]`} style={{ "--i": i } as React.CSSProperties}>
            <Link
              href={p.href}
              data-match={fits}
              className={`${styles.row} ${rowColor[p.color]} grid gap-x-8 gap-y-2 px-5 py-6 sm:px-8 lg:grid-cols-[1.15fr_1.25fr_auto] lg:items-center lg:px-12 lg:py-7`}
            >
              <span className={`${styles.rowName} block font-poster text-[2.125rem] font-black leading-none tracking-[-0.03em] lg:text-[clamp(2.25rem,3.4vw,3.25rem)]`}>
                {p.name}
              </span>
              <span className="block max-w-md">
                {fits && <span className="block font-bold">Fits what you picked.</span>}
                {p.blurb}
              </span>
              <span className="flex items-center justify-between gap-4 text-xl font-bold lg:min-w-[15rem] lg:justify-end">
                {p.price}
                <ArrowRight className={`${styles.arrow} h-6 w-6 shrink-0`} strokeWidth={2.5} aria-hidden="true" />
              </span>
            </Link>
          </li>
        );
      })}
    </InView>
  );
}
