// Per-page metadata and schema.org JSON-LD, built from lib/site.ts and lib/content.ts.

import type { Metadata } from "next";
import { leadership } from "@/lib/content";
import { monterey } from "@/lib/monterey";
import { site } from "@/lib/site";

const defaultImage = "/images/photo-2.jpg";

type PageMetadataInput = {
  title: string;
  description: string;
  /** Path of this page, e.g. "/apex". Becomes the canonical URL. */
  path: string;
  /** Photo for link previews. Defaults to the sitewide one. */
  image?: { src: string; alt: string };
};

/** Title, description, self-referencing canonical and matching Open Graph / Twitter tags. */
export function pageMetadata({ title, description, path, image }: PageMetadataInput): Metadata {
  const fullTitle = `${title} | ${site.name}`;
  const img = image ?? { src: defaultImage, alt: site.name };
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      locale: "en_US",
      siteName: site.name,
      url: path,
      title: fullTitle,
      description,
      images: [{ url: img.src, alt: img.alt }],
    },
    twitter: {
      card: "summary_large_image",
      title: fullTitle,
      description,
      images: [img.src],
    },
  };
}

const orgId = `${site.url}/#organization`;
const montereyId = `${site.url}/monterey#location`;
const founderId = `${site.url}/about#jackie-scott`;

const cities = (names: readonly string[]) => names.map((name) => ({ "@type": "City", name }));

function postalAddress(a: { street: string; city: string; state: string; zip: string }) {
  return {
    "@type": "PostalAddress",
    streetAddress: a.street,
    addressLocality: a.city,
    addressRegion: a.state,
    postalCode: a.zip,
    addressCountry: "US",
  };
}

const [founder] = leadership;

/**
 * The business (the Salinas center), its founder, and the Monterey location, linked by id.
 * Monterey is not a LocalBusiness with hours yet because it isn't open. When it opens, give it
 * the same @type as Salinas plus openingHoursSpecification.
 */
export function organizationJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": ["EducationalOrganization", "LocalBusiness"],
        "@id": orgId,
        name: site.name,
        url: site.url,
        description: site.description,
        telephone: site.phone,
        email: site.email,
        logo: `${site.url}/images/logo.png`,
        image: `${site.url}${defaultImage}`,
        foundingDate: String(site.foundedYear),
        founder: { "@id": founderId },
        subOrganization: { "@id": montereyId },
        address: postalAddress(site.address),
        geo: {
          "@type": "GeoCoordinates",
          latitude: site.geo.latitude,
          longitude: site.geo.longitude,
        },
        hasMap: site.googleProfileUrl,
        openingHoursSpecification: [
          {
            "@type": "OpeningHoursSpecification",
            dayOfWeek: site.hoursSpec.days,
            opens: site.hoursSpec.opens,
            closes: site.hoursSpec.closes,
          },
        ],
        areaServed: cities(site.areasServed),
        sameAs: [site.social.instagram, site.social.facebook, site.googleProfileUrl],
      },
      {
        "@type": "EducationalOrganization",
        "@id": montereyId,
        name: `${site.name} Monterey`,
        url: `${site.url}/monterey`,
        description: `The Monterey location of ${site.name}. ${monterey.opening}, starting with private tutoring.`,
        telephone: site.phone,
        email: site.email,
        parentOrganization: { "@id": orgId },
        address: postalAddress(monterey.postal),
        geo: { "@type": "GeoCoordinates", ...monterey.geo },
        hasMap: monterey.mapHref,
        areaServed: cities(monterey.areasServed),
      },
      {
        "@type": "Person",
        "@id": founderId,
        name: founder.name,
        jobTitle: founder.role,
        description: founder.bio,
        image: `${site.url}${founder.image}`,
        url: `${site.url}/about`,
        worksFor: { "@id": orgId },
      },
      {
        "@type": "WebSite",
        "@id": `${site.url}/#website`,
        url: site.url,
        name: site.name,
        publisher: { "@id": orgId },
      },
    ],
  };
}

export function breadcrumbJsonLd(trail: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [{ name: "Home", path: "/" }, ...trail].map((item, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: item.name,
      item: `${site.url}${item.path === "/" ? "" : item.path}`,
    })),
  };
}

export function serviceJsonLd(input: {
  name: string;
  description: string;
  path: string;
  /** Which center offers it. Salinas unless told otherwise. */
  location?: "salinas" | "monterey";
}) {
  const inMonterey = input.location === "monterey";
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: input.name,
    description: input.description,
    url: `${site.url}${input.path}`,
    provider: {
      "@type": "EducationalOrganization",
      "@id": inMonterey ? montereyId : orgId,
      name: inMonterey ? `${site.name} Monterey` : site.name,
      url: inMonterey ? `${site.url}/monterey` : site.url,
    },
    areaServed: cities(inMonterey ? monterey.areasServed : site.areasServed),
  };
}

export type FaqItem = {
  question: string;
  answer: string;
  /** Optional link shown under the answer on the page (not sent to search engines). */
  link?: { label: string; href: string };
};

export function faqJsonLd(items: FaqItem[]) {
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: items.map((item) => ({
      "@type": "Question",
      name: item.question,
      acceptedAnswer: { "@type": "Answer", text: item.answer },
    })),
  };
}
