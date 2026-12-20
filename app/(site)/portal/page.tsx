import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ParentPortal } from "@/components/portal/ParentPortal";

export const metadata: Metadata = {
  title: "Parent portal",
  description: "Sign in to see your kids' classes and the schedule, and pay invoices.",
  // Personal, and the sign-in link carries a one-time code, so: out of search, and no referrer.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// Off until a deploy sets NEXT_PUBLIC_PARENT_PORTAL_ENABLED=true (after Firebase allows this
// domain for email-link sign-in). Off means /portal is a plain 404.
export default function PortalPage() {
  if (process.env.NEXT_PUBLIC_PARENT_PORTAL_ENABLED !== "true") notFound();
  return <ParentPortal />;
}
