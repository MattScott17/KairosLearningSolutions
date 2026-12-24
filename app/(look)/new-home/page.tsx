import type { Metadata } from "next";
import { LookHome } from "@/components/look/LookHome";

// Preview of the next homepage. Unlisted: noindex, not in the sitemap, linked only from /landingpages.
export const metadata: Metadata = {
  title: "New homepage preview",
  robots: { index: false, follow: false },
};

export default function NewHomePage() {
  return <LookHome />;
}
