"use client";

import Image from "next/image";
import { cutouts } from "@/lib/photos";
import { useLook } from "./LookProvider";
import styles from "./look.module.css";

// `sink` tucks a photo's cut-off edge under the floor so a hop never shows it.
const kids = [
  { photo: cutouts.blockTower, made: "Block tower", bg: "bg-paper-sun", sink: "0%" },
  { photo: cutouts.rollerCoaster, made: "Paper roller coaster", short: "Roller coaster", bg: "bg-paper-pink", sink: "-8%" },
  { photo: cutouts.robot, made: "Robot", bg: "bg-paper-sky", sink: "0%" },
  { photo: cutouts.candles, made: "Candles", bg: "bg-paper-orange", sink: "-8%" },
];

export function MadeStage() {
  const { status } = useLook();
  return (
    <ul className={`${styles.stage} ${status === "success" ? styles.cheer : ""}`}>
      {kids.map(({ photo, made, short, bg, sink }, i) => (
        <li
          key={made}
          className={`${styles.kid} ${bg}`}
          style={{ "--sink": sink, "--delay": `${0.1 + i * 0.09}s`, "--turn": i } as React.CSSProperties}
        >
          <div className={styles.floor}>
            <span>
              <span>
                <Image
                  src={photo.src}
                  alt={photo.alt}
                  width={photo.width}
                  height={photo.height}
                  loading="eager"
                  fetchPriority={i === 1 ? "high" : "auto"}
                  sizes="(max-width: 640px) 32vw, 25vw"
                />
              </span>
            </span>
          </div>
          <p className="absolute bottom-0 left-2.5 z-10 hidden translate-y-[62%] rounded-md bg-cream px-3 py-1.5 text-[0.9375rem] font-semibold sm:block sm:left-8 lg:left-12">
            <span className={short ? "hidden lg:inline" : ""}>{made}</span>
            {short && <span className="lg:hidden">{short}</span>}
          </p>
        </li>
      ))}
    </ul>
  );
}
