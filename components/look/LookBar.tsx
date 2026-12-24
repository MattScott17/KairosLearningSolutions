"use client";

import { useEffect, useState } from "react";
import { Phone } from "lucide-react";
import { site } from "@/lib/site";
import { FormLink } from "./FormLink";
import styles from "./look.module.css";

/** Phone bar with both ways to reach us. It steps aside whenever an interest form is on screen. */
export function LookBar() {
  const [show, setShow] = useState(false);

  useEffect(() => {
    const visible = new Set<Element>();
    const observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) visible.add(e.target);
        else visible.delete(e.target);
      }
      setShow(visible.size === 0);
    });
    document.querySelectorAll("[data-form-area]").forEach((el) => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  return (
    <div
      className={`sticky-call-bar ${styles.bar} fixed inset-x-0 bottom-0 z-50 grid grid-cols-[auto_1fr] gap-2.5 bg-cream px-3 pt-3 sm:hidden ${
        show ? "" : "invisible translate-y-full"
      }`}
    >
      <a
        href={site.phoneHref}
        className="inline-flex min-h-[52px] items-center gap-2 rounded-lg border-[3px] border-forest-950 px-5 font-bold"
      >
        <Phone className="h-[1.15rem] w-[1.15rem]" aria-hidden="true" />
        Call
      </a>
      <FormLink className={`${styles.button} ${styles.onLight} min-h-[52px]`}>Interest form</FormLink>
    </div>
  );
}
