// Content and logic for the new homepage preview at /new-home.

import { apex, getProgramList } from "@/lib/content";
import type { LandingInput } from "@/lib/landing-schema";
import { photos, type Photo } from "@/lib/photos";

export const grades = [
  "TK",
  "Kindergarten",
  "1st grade",
  "2nd grade",
  "3rd grade",
  "4th grade",
  "5th grade",
  "6th grade",
  "7th grade",
  "8th grade",
  "9th grade",
  "10th grade",
  "11th grade",
  "12th grade",
] as const;

export const needs = [
  "Help catching up",
  "A bigger challenge",
  "Homeschool help",
  "Full-time school",
  "A weekly class",
  "Not sure yet",
] as const;

/** The three reasons families come. `need` is the form answer each one picks. */
export const whoWeHelp: {
  title: string;
  body: string;
  need: (typeof needs)[number];
  action: string;
  photo: Photo;
}[] = [
  {
    title: "Catching up",
    body: "When school feels hard, we find what got missed and work on it one-on-one until it makes sense. Reading, writing, math or any other subject.",
    need: "Help catching up",
    action: "Help my child catch up",
    photo: { ...photos.worksheets, position: "50% 75%" },
  },
  {
    title: "Getting ahead",
    body: "If class moves too slowly, your child doesn't have to wait. Our tutoring goes up to AP science, and APEX students move ahead when they're ready.",
    need: "A bigger challenge",
    action: "Give my child a challenge",
    photo: { ...photos.whiteboard, position: "40% 45%" },
  },
  {
    title: "A different kind of school",
    body: "When regular school isn't working, a smaller room and a different pace can help. We support homeschool families, and we run our own full-time school for grades 3 to 9.",
    need: "Full-time school",
    action: "Ask about full-time school",
    photo: { ...photos.homework, position: "50% 60%" },
  },
];

export type PaperColor = "sun" | "pink" | "sky" | "orange";
type ProgramKey = "tutoring" | "homeschool" | "early" | "apex" | "classes";

export type LookProgram = {
  key: ProgramKey;
  /** The name the callback API and Jackie's email use. */
  apiName: LandingInput["program"];
  name: string;
  href: string;
  blurb: string;
  price: string;
  color: PaperColor;
};

const [tutoring, homeschool, early, apexRow, classes] = getProgramList();
const perMonth = (price: string) => price.replace(" / ", " a ");

export const lookPrograms: LookProgram[] = [
  { key: "tutoring", apiName: "Private Tutoring", color: "sun", ...pick(tutoring) },
  { key: "homeschool", apiName: "Homeschool Support", color: "sky", ...pick(homeschool) },
  { key: "early", apiName: "Early Learners", color: "pink", ...pick(early) },
  {
    key: "apex",
    apiName: "APEX",
    color: "orange",
    ...pick(apexRow),
    blurb: `${apexRow.blurb} The full program is ${perMonth(apex.tiers[0].price)}. Workshops only is ${perMonth(apex.tiers[2].price)}.`,
    price: `From ${perMonth(apex.tiers[2].price)}`,
  },
  { key: "classes", apiName: "Classes", color: "sun", ...pick(classes) },
];

function pick({ name, href, blurb, price }: { name: string; href: string; blurb: string; price: string }) {
  return { name, href, blurb, price };
}

const byKey = (key: ProgramKey) => lookPrograms.find((p) => p.key === key)!;

export type Match = { program: LookProgram | null; note?: string };

/** Which program fits what the parent picked. Null until they say what their child needs. */
export function matchProgram(grade: string, need: string): Match | null {
  const g = grades.indexOf(grade as (typeof grades)[number]); // TK = 0, K = 1, 1st = 2 ...
  switch (need) {
    case "Help catching up":
    case "A bigger challenge":
      return { program: byKey("tutoring") };
    case "Homeschool help":
      return { program: byKey("homeschool") };
    case "Full-time school":
      if (g >= 0 && g <= 3) return { program: byKey("early") };
      if (g > 10) return { program: byKey("homeschool"), note: "APEX, our full-time school, stops at 9th grade." };
      return { program: byKey("apex") };
    case "A weekly class":
      if (g === 0 || g > 8) return { program: byKey("tutoring"), note: "Our weekly classes are for grades K to 7." };
      return { program: byKey("classes") };
    case "Not sure yet":
      return { program: null };
    default:
      return null;
  }
}
