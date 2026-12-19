import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/seo";
import { PageHero } from "@/components/ui/PageHero";
import { ClassSignupForm } from "@/components/ClassSignupForm";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Sign up for a class",
    description: "Sign up for a class at Kairos in Salinas, CA. See what's open, pick your classes, and we'll confirm your spot.",
    path: "/register",
  }),
  // Like the other registration pages, kept out of search; class pages link here.
  robots: { index: false, follow: true },
};

export default function RegisterPage() {
  return (
    <>
      <PageHero
        title="Sign up for a class"
        mark="a class"
        variant="plain"
        intro={
          <>
            About two minutes, one child at a time. Looking for APEX, tutoring or homeschool support instead?{" "}
            <Link href="/services" className="link-underline inline-block py-2 -my-2">
              See all programs
            </Link>{" "}
            or call{" "}
            <a href={site.phoneHref} className="link-underline inline-block py-2 -my-2">
              {site.phone}
            </a>
            .
          </>
        }
      />
      <section className="py-10 sm:py-14">
        <div className="container-narrow">
          <ClassSignupForm />
        </div>
      </section>
    </>
  );
}
