import { BannerCard, type BannerVariant } from "@/components/home/BannerCard";
import { getBanner } from "@/lib/banner";
import { montereyStrip } from "@/lib/monterey";

/** The Monterey strip, always on the homepage while the location is opening. */
export function MontereyBanner({ variant, className }: { variant?: BannerVariant; className?: string }) {
  return <BannerCard banner={montereyStrip} variant={variant} className={className} />;
}

/** Pages the banner no longer promotes, even if the saved setting still points at them.
 *  Fall 2026 classes are over, so an old "Fall classes are here" banner stays hidden. */
const retiredBannerHrefs = new Set(["/fall-classes"]);

/** The announcement banner, as set on /landingpages. Renders nothing when it's switched off,
 *  when it still points at a retired page, or when it just points at /monterey (the Monterey
 *  strip already does). */
export async function FallClassesBanner({
  variant,
  className,
}: {
  variant?: BannerVariant;
  className?: string;
}) {
  const banner = await getBanner();
  if (!banner.enabled || banner.href === montereyStrip.href || retiredBannerHrefs.has(banner.href)) return null;
  return <BannerCard banner={banner} variant={variant} className={className} />;
}
