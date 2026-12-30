"use client";

import Image from "next/image";
import { ArrowUp } from "lucide-react";
import { whoWeHelp } from "@/lib/look";
import { FormLink } from "./FormLink";
import { InView } from "./InView";
import { useLook } from "./LookProvider";
import styles from "./look.module.css";

// Each photo sits a little lower than the one before it on wide screens.
const drop = ["", "lg:mt-20", "lg:mt-40"];

/** The three reasons families come. Each one opens the form with that answer already picked. */
export function WhoWeHelp() {
  const { setAnswer } = useLook();
  return (
    <ul className="mt-10 grid items-start gap-x-6 gap-y-14 lg:mt-14 lg:grid-cols-3 lg:gap-x-10">
      {whoWeHelp.map(({ title, body, need, action, photo }, i) => (
        <InView as="li" key={title} className={drop[i]}>
          <div className={`${styles.photo} relative aspect-[4/3] overflow-hidden rounded-lg lg:aspect-square`} style={{ "--i": i } as React.CSSProperties}>
            <Image
              src={photo.src}
              alt={photo.alt}
              fill
              sizes="(max-width: 1024px) 100vw, 33vw"
              className={`${styles.drift} object-cover`}
              style={{ objectPosition: photo.position }}
            />
          </div>
          <div className={styles.rise} style={{ "--i": i * 2 + 3 } as React.CSSProperties}>
            <h3 className="mt-5 font-poster text-[2.125rem] font-black leading-none tracking-[-0.03em] text-forest-950 lg:text-[clamp(2.25rem,3.1vw,3rem)]">
              {title}
            </h3>
            <p className="mt-3 max-w-md text-lg">{body}</p>
            <FormLink
              onGo={() => setAnswer("need", need)}
              className={`${styles.textLink} mt-2 inline-flex min-h-11 items-center gap-2`}
            >
              {action}
              <ArrowUp className={`${styles.arrowUp} h-5 w-5`} strokeWidth={2.5} aria-hidden="true" />
            </FormLink>
          </div>
        </InView>
      ))}
    </ul>
  );
}
