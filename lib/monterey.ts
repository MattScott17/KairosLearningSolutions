import type { FaqItem } from "@/lib/seo";

// Everything about the Monterey location that is likely to change lives here, so the
// /monterey page and the homepage strip stay in step. Update `opening` when the permit clears.

/** Jackie's partner and part owner of the Monterey location. Change the spelling here only. */
export const montereyPartner = { first: "Venessa", full: "Venessa Gilbride" } as const;

export const monterey = {
  /** Shown in the hero and the homepage strip. Keep it honest: the date depends on the city permit. */
  opening: "Opening early 2027, pending city approval",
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
      "We hope to open in early 2027. We are working through the city's use permit now, so the exact date depends on that approval. We'll post it on this page as soon as we know.",
  },
  {
    question: "Where in Monterey will you be?",
    answer: "We'll share the address once the city approves our permit. Ask us and we'll tell you where things stand.",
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
