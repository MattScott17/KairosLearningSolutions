import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { PageHero } from "@/components/ui/PageHero";
import { WaiverForm } from "@/components/WaiverForm";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  ...pageMetadata({
    title: "Sign your Kairos forms",
    description: "Sign the Kairos liability waiver and photo consent form.",
    path: "/sign-waiver",
  }),
  // A personal link from an email, never something to find in search.
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

type Props = { searchParams: Promise<{ token?: string | string[] }> };

export default async function SignWaiverPage({ searchParams }: Props) {
  const raw = (await searchParams).token;
  const token = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";

  return (
    <>
      <PageHero
        title="Sign your Kairos forms"
        variant="plain"
        intro={
          <>
            Two short forms, about three minutes. Questions? Call{" "}
            <a href={site.phoneHref} className="link-underline inline-block py-2 -my-2">
              {site.phone}
            </a>
            .
          </>
        }
      />
      <section className="py-10 sm:py-14">
        <div className="container-narrow">
          <WaiverForm token={token} />
        </div>
      </section>
    </>
  );
}
