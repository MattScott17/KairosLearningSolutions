"use client";

/** Jumps to the interest form and puts the cursor in its first blank, so the click always shows. */
export function FormLink({
  children,
  className,
  onGo,
  tabIndex,
}: {
  children: React.ReactNode;
  className: string;
  onGo?: () => void;
  tabIndex?: number;
}) {
  return (
    <a
      href="#interest"
      className={className}
      tabIndex={tabIndex}
      onClick={(e) => {
        onGo?.();
        const form = document.getElementById("interest");
        if (!form) return;
        // The browser's own jump would drop the focus we set, so do both here.
        e.preventDefault();
        const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
        form.scrollIntoView({ block: "center", behavior: calm ? "auto" : "smooth" });
        form.querySelector("select")?.focus({ preventScroll: true });
      }}
    >
      {children}
    </a>
  );
}
