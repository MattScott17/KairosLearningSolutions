"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { Menu, Phone, X } from "lucide-react";
import { site } from "@/lib/site";
import { FormLink } from "./FormLink";
import styles from "./look.module.css";

const links = [
  { label: "Programs and prices", href: "#programs" },
  { label: "Reviews", href: "/about#reviews" },
  { label: "About", href: "/about" },
  { label: "Monterey", href: "/monterey" },
];

export function LookHeader() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      toggle.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="relative z-40 bg-cream lg:sticky lg:top-0">
      <div className="mx-auto flex h-16 max-w-[90rem] items-center gap-2 px-5 sm:px-8 lg:h-[4.5rem] lg:gap-7 lg:px-12">
        <Link href="/new-home" className="mr-auto inline-flex min-h-11 items-center" aria-label={`${site.name}, home`}>
          <Image src="/images/logo.png" alt="" width={400} height={120} loading="eager" className="h-10 w-auto sm:h-11" />
        </Link>

        <nav aria-label="Main" className="hidden items-center gap-7 lg:flex">
          {links.map((l) => (
            <Link key={l.href} href={l.href} className={`${styles.navLink} inline-flex min-h-11 items-center font-semibold`}>
              {l.label}
            </Link>
          ))}
        </nav>
        <a
          href={site.phoneHref}
          className={`${styles.navLink} inline-flex min-h-11 items-center gap-2 px-2 font-semibold`}
        >
          <Phone className="h-[1.15rem] w-[1.15rem]" aria-hidden="true" />
          <span className="max-sm:sr-only">{site.phone}</span>
          <span className="sm:hidden" aria-hidden="true">Call</span>
        </a>
        <div className="hidden lg:block">
          <FormLink className={`${styles.button} ${styles.onLight} min-h-12 px-5`}>Interest form</FormLink>
        </div>
        <button
          ref={toggle}
          type="button"
          aria-expanded={open}
          aria-controls="look-menu"
          onClick={() => setOpen((v) => !v)}
          className="-mr-2 inline-flex min-h-11 items-center gap-2 px-2 font-semibold lg:hidden"
        >
          {open ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          Menu
        </button>
      </div>

      {open && (
        <nav id="look-menu" aria-label="Main" className="absolute inset-x-0 top-full bg-paper-sun px-5 pb-6 pt-2 sm:px-8 lg:hidden">
          <ul>
            {links.map((l) => (
              <li key={l.href} className="border-b-[3px] border-forest-950">
                <Link
                  href={l.href}
                  onClick={() => setOpen(false)}
                  className="flex min-h-16 items-center font-poster text-3xl font-black tracking-[-0.03em]"
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
          <FormLink onGo={() => setOpen(false)} className={`${styles.button} ${styles.onLight} mt-6 min-h-14 w-full text-lg`}>
            Fill out the interest form
          </FormLink>
        </nav>
      )}
    </header>
  );
}
