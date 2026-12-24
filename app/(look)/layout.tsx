import { Gabarito } from "next/font/google";
import { Footer } from "@/components/Footer";
import { LookHeader } from "@/components/look/LookHeader";
import { LookProvider } from "@/components/look/LookProvider";

const gabarito = Gabarito({
  subsets: ["latin"],
  weight: ["700", "900"],
  variable: "--font-poster",
  display: "swap",
});

export default function LookLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${gabarito.variable} bg-cream text-forest-950`}>
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[60] focus:rounded-lg focus:bg-forest-950 focus:px-4 focus:py-3 focus:text-cream"
      >
        Skip to content
      </a>
      <LookProvider>
        <LookHeader />
        <main id="main">{children}</main>
      </LookProvider>
      <Footer />
    </div>
  );
}
