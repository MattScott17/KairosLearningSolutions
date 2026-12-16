import { BannerCard, type BannerVariant } from "@/components/home/BannerCard";
import { getBanner } from "@/lib/banner";
import { montereyStrip } from "@/lib/monterey";

/** The Monterey strip, always on the homepage while the location is opening. */
export function MontereyBanner({ variant, className }: { variant?: BannerVariant; className?: string }) {
  return <BannerCard banner={montereyStrip} variant={variant} className={className} />;
}

/** The announcement banner, as set on /landingpages. Renders nothing when it's switched off,
 *  or when it just points at /monterey (the Monterey strip already does). */
export async function FallClassesBanner({
  variant,
  className,
}: {
  variant?: BannerVariant;
  className?: string;
}) {
  const banner = await getBanner();
  if (!banner.enabled || banner.href === montereyStrip.href) return null;
  return <BannerCard banner={banner} variant={variant} className={className} />;
}
