"use client";

import { useEffect, useRef, type ReactNode } from "react";

type Props = {
  as?: "div" | "section" | "li" | "ol" | "ul";
  className?: string;
  children: ReactNode;
  /** Extra attributes for the element, such as id or aria-label. */
  [attribute: `aria-${string}`]: string | undefined;
  id?: string;
};

/**
 * Plays the entrance animations inside it (see "Entrances" in look.module.css) once, on scroll.
 *
 * Content is never left hidden: the page arrives fully visible, and only something that is still
 * below the screen is set to "wait". Without JavaScript, or with reduced motion, nothing waits.
 */
export function InView({ as: Tag = "div", children, ...rest }: Props) {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || !("IntersectionObserver" in window)) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (el.getBoundingClientRect().top < innerHeight) return;

    el.dataset.motion = "wait";
    const observer = new IntersectionObserver(
      ([entry]) => {
        // Also play when someone jumped straight past it.
        if (!entry.isIntersecting && entry.boundingClientRect.top > 0) return;
        el.dataset.motion = "go";
        observer.disconnect();
      },
      { rootMargin: "0px 0px -14% 0px" }
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      delete el.dataset.motion;
    };
  }, []);

  return (
    <Tag ref={ref as never} {...rest}>
      {children}
    </Tag>
  );
}
