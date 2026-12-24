"use client";

import Image from "next/image";
import { cutouts } from "@/lib/photos";
import { useLook } from "./LookProvider";
import styles from "./look.module.css";

// The laptop photo is cut off at his shoulder, so it sits against the left edge of the screen.
// Phones only have room for the first two.
const scenes = [
  { photo: cutouts.laptop, label: "Science", bg: "bg-paper-sun", scene: styles.flushLeft },
  { photo: cutouts.workbook, label: "One-on-one help", bg: "bg-paper-sky", scene: "" },
  { photo: cutouts.storyTime, label: "Reading", bg: "bg-paper-pink", scene: "max-sm:hidden" },
];

export function HeroStage() {
  const { status } = useLook();
  return (
    <ul className={`${styles.stage} ${status === "success" ? styles.cheer : ""}`}>
      {scenes.map(({ photo, label, bg, scene }, i) => (
        <li
          key={label}
          className={`${styles.kid} ${bg} ${scene}`}
          style={{ "--delay": `${0.15 + i * 0.12}s`, "--turn": i } as React.CSSProperties}
        >
          <div className={styles.floor}>
            <span>
              <span>
                <Image
                  src={photo.src}
                  alt={photo.alt}
                  width={photo.width}
                  height={photo.height}
                  loading={i < 2 ? "eager" : "lazy"}
                  fetchPriority={i === 1 ? "high" : "auto"}
                  sizes="(max-width: 640px) 48vw, 36vw"
                />
              </span>
            </span>
          </div>
          <p className="absolute bottom-0 left-2.5 z-10 hidden translate-y-[62%] rounded-md bg-cream px-3 py-1.5 text-[0.9375rem] font-semibold sm:block sm:left-8 lg:left-12">
            {label}
          </p>
        </li>
      ))}
    </ul>
  );
}
