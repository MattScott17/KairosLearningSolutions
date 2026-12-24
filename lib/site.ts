// Central business information — edit here to update it everywhere on the site.

export const site = {
  name: "Kairos Learning Solutions",
  shortName: "Kairos",
  // Old slogan. No longer shown anywhere on the site; kept in case the owner wants it back.
  tagline: "Raising Future World Changers",
  description:
    "Tutoring, homeschool support, classes and APEX, a full-time program for grades 3 to 9, at 836 South Main Street in Salinas, CA. Monterey opens in early 2027.",
  url: "https://www.kairoslearningsolutions.com",
  foundedYear: 2020,
  phone: "(831) 500-2520",
  phoneHref: "tel:+18315002520",
  email: "jackie@kairoslearningsolutions.com",
  emailHref: "mailto:jackie@kairoslearningsolutions.com",
  address: {
    street: "836 South Main Street",
    city: "Salinas",
    state: "CA",
    zip: "93901",
    full: "836 South Main Street, Salinas, CA 93901",
    mapUrl:
      "https://www.google.com/maps/search/?api=1&query=836+South+Main+Street+Salinas+CA+93901",
  },
  // Used for schema.org markup only. Matches the pin on the Google Maps listing (checked Dec 2026).
  geo: { latitude: 36.6647, longitude: -121.6575 },
  /** The Salinas center's own Google Maps listing, with its reviews. schema.org markup only. */
  googleProfileUrl: "https://www.google.com/maps?cid=8649713707358858901",
  // Towns families drive in from. Used for schema.org areaServed only.
  areasServed: ["Salinas", "Monterey", "Seaside", "Marina", "Castroville", "Prunedale", "Gonzales"],
  // Same hours as below, in the shape schema.org wants. Keep the two in step.
  hoursSpec: {
    days: ["Monday", "Tuesday", "Wednesday", "Thursday"],
    opens: "09:00",
    closes: "18:00",
  },
  hours: [
    { day: "Monday – Thursday", time: "9:00 AM – 6:00 PM" },
    { day: "Friday", time: "By appointment" },
    { day: "Saturday – Sunday", time: "Closed" },
  ],
  social: {
    instagram: "https://instagram.com/kairoslearningsolutions",
    facebook: "https://facebook.com/KairosLearningSolutions",
  },
  fallClassesDateRange: "August 5 – December 18, 2026",
  // Midnight Pacific after the last fall class. From then on /fall-classes shows a
  // "spring classes are on the way" interest form instead of the fall schedule.
  fallClassesOverAt: "2026-12-19T08:00:00Z",
  // Where families sign in to see their kids, schedule and invoices: this site's own /portal.
  // The "Parent login" links show only when NEXT_PUBLIC_PARENT_PORTAL_ENABLED=true, the same
  // switch that turns the /portal page on. Leave it unset and every link stays hidden.
  parentPortalUrl: process.env.NEXT_PUBLIC_PARENT_PORTAL_ENABLED === "true" ? "/portal" : "",
} as const;

export const parentLoginLabel = "Parent login";

/** True once the fall session has ended. Pages that use it revalidate hourly so they flip on their own. */
export function fallClassesAreOver(now: Date = new Date()) {
  return now.getTime() >= new Date(site.fallClassesOverAt).getTime();
}

export type NavItem = {
  label: string;
  href: string;
  children?: { label: string; href: string; description?: string }[];
};

export const mainNav: NavItem[] = [
  {
    label: "Programs",
    href: "/services",
    children: [
      {
        label: "APEX",
        href: "/apex",
        description: "Full-time learning program",
      },
      {
        label: "Early Learners",
        href: "/early-learners",
        description: "Half-day program, TK – 2nd grade",
      },
      {
        label: "Private Tutoring",
        href: "/services/private-tutoring",
        description: "One-on-one help, all ages and subjects",
      },
      {
        label: "Homeschool Support",
        href: "/services/homeschool-support",
        description: "Flexible packages for homeschool families",
      },
      {
        label: "District Partnerships",
        href: "/district-partnerships",
        description: "Working with schools and districts",
      },
      {
        label: "Classes",
        href: "/fall-classes",
        description: "Weekly enrichment classes for K to 7th grade",
      },
      {
        label: "Summer",
        href: "/summer",
        description: "Summer program at Kairos",
      },
    ],
  },
  { label: "About", href: "/about" },
  { label: "Contact", href: "/contact" },
];
