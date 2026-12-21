import type { FaqItem } from "@/lib/seo";

// Everything about the Monterey location that is likely to change lives here, so the
// /monterey page and the homepage strip stay in step. Update `opening` once there is a firm date.

/** Jackie's partner and part owner of the Monterey location. Change the spelling here only. */
export const montereyPartner = { first: "Venessa", full: "Venessa Gilbride" } as const;

export const monterey = {
  /** Shown in the hero and the homepage strip. */
  opening: "Opening early 2027",
  /** Street address of the Monterey location. */
  address: "850 Munras Avenue, Monterey",
  mapHref: "https://www.google.com/maps/search/?api=1&query=850+Munras+Avenue+Monterey+CA",
  /** Who runs the Monterey location. */
  owners: `Jackie Scott and ${montereyPartner.full}`,
  ctaLabel: "Ask About Monterey Enrollment",
  ctaHref: "/monterey#enroll",
  /** Value sent as `interest` so Monterey leads are labeled in Jackie's inbox. */
  interest: "Monterey enrollment",
  startingWith: {
    title: "Private tutoring",
    body: "One-on-one help in every subject, for every age. We start by getting to know your child, then build a plan around where they are and where you want them to be.",
  },
  comingLater: ["Homeschool support", "Educational consulting", "Parent coaching"],
} as const;

/** The strip at the top of the homepage. */
export const montereyStrip = {
  headline: "Kairos is coming to Monterey",
  buttonText: "Ask about enrollment",
  href: "/monterey",
};

export const montereyFaqs: FaqItem[] = [
  {
    question: "When will the Monterey location open?",
    answer:
      "We're opening in early 2027. We'll post the exact date on this page as soon as we have it.",
  },
  {
    question: "Where in Monterey will you be?",
    answer:
      "We'll be at 850 Munras Avenue in Monterey. The doors open in early 2027, so please call or text us before stopping by.",
  },
  {
    question: "How much will tutoring cost in Monterey?",
    answer: "We're still setting Monterey prices. Reach out and we'll share them with you as soon as they're final.",
  },
  {
    question: "Can I sign up before you open?",
    answer:
      "Yes. Enrollment is open now. Fill out the form or call or text us, and we'll talk about your child and save you a spot as times open up.",
  },
  {
    question: "Can my child start in Salinas while we wait?",
    answer:
      "Yes. Our Salinas center at 836 South Main Street offers tutoring Monday to Thursday, 9 AM to 6 PM. Your child can start there and move to Monterey once it opens.",
  },
];
