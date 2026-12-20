import type { Metadata } from "next";
import Link from "next/link";
import { pageMetadata } from "@/lib/seo";
import { PageHero } from "@/components/ui/PageHero";
import { ClassSignupForm } from "@/components/ClassSignupForm";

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
            Pick your classes, tell me who&apos;s coming, and I&apos;ll confirm your spot. Looking for APEX, tutoring or homeschool support?{" "}
            <Link href="/services" className="link-underline inline-block py-2 -my-2">
              See all programs
            </Link>
            .
          </>
        }
      />
      <section className="py-10 sm:py-14">
        <div className="container-page">
          <ClassSignupForm />
        </div>
      </section>
    </>
  );
}
