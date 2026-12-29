// Real Kairos photos. Do not re-add img-0929 from the Drive folder: it was removed on request.
// Most come from the photo
// library in public/images/library (see docs/redesign/photo-library.md for the full list).
// Pages reference photos by role, so swapping a picture is a one-line change here.

import { montereyPartner } from "@/lib/monterey";

export type Photo = { src: string; alt: string; /** CSS object-position, to keep faces in the crop. */ position?: string };

const p = (src: string, alt: string): Photo => ({ src, alt });
const lib = (file: string, alt: string): Photo => p(`/images/library/${file}`, alt);

export const photos = {
  studentsLearning: lib("pxl-20250917-200019803.jpg", "Students working on laptops in the main Kairos classroom"),
  smallGroup: lib("pxl-20250929-162713766.jpg", "Students working at laptops around the classroom tables"),
  craftProject: lib("img-4840.jpg", "An early learner smiling beside the pattern-block design she made"),
  presenting: lib("pxl-20250922-172151783.jpg", "A student holding up the name plaque he designed and 3D printed"),
  outdoors: p("/images/photo-5.jpg", "Kairos students enjoying an outdoor picnic together"),
  readingTogether: lib("img-3659.jpg", "A teacher reading a picture book with two young students"),
  homework: lib("img-3385.jpg", "Students reading and writing at the long classroom tables"),
  threeDPrinting: lib("pxl-20250915-180157921.jpg", "Two students at the 3D printer with the models they printed"),
  cooking: lib("img-0945.jpg", "A student cooking pancakes on the griddle during a cooking class"),
  handprints: { ...lib("img-0928.jpg", "A young student getting her palm painted orange for a handprint craft"), position: "50% 30%" },
  circleTime: lib("img-3593.jpg", "Young children holding up colored blocks during a Spanish colors lesson"),
  teamwork: lib("pxl-20250912-161414960.jpg", "Students passing a hula hoop around a circle in a team-building game"),
  staff: lib("img-3526.jpg", "Kairos teachers together in the library, dressed in red and pink"),
  craftTable: lib("img-9490.jpg", "Students gluing paper shapes at a table in front of the rainbow mural"),
  rollerCoaster: lib("img-3343.jpg", "A student holding up her paper roller-coaster project"),
  planting: lib("img-3527.jpg", "Planting seeds in a labeled seedling tray"),
  gym: lib("img-4731.jpg", "A student hanging from gymnastic rings at the gym"),
  smilingGirl: lib("img-0216.jpg", "A young student smiling up from her seat at the table"),
  worksheets: lib("img-0206.jpg", "Students tracing and coloring worksheets together at a table"),
  blockPlay: lib("img-0197.jpg", "Students building with colorful blocks on the alphabet rug"),
  playDough: lib("img-0299.jpg", "Young students playing with play-doh and small animals at a table"),
  teacherGirl: lib("img-9251.jpg", "A teacher helping a young student write at a desk"),
  smallTable: lib("img-0304.jpg", "A teacher with a small group of young students at a low table"),
  movement: lib("img-0215.jpg", "Students taking a movement break at the walking desk"),
  whiteboard: lib("pxl-20251001-204425880-b.jpg", "A student presenting at the whiteboard while two classmates work"),
  candles: lib("img-5443.jpg", "A student holding the candles he dipped himself"),
};

const cutout = (file: string, alt: string, width: number, height: number) => ({
  ...p(`/images/cutouts/${file}.webp`, alt),
  width,
  height,
});

/** People cut out of their photo background, for the bright blocks on /new-home. */
export const cutouts = {
  laptop: cutout("laptop", "A student smiling and holding up a laptop that says Outstanding", 875, 1000),
  workbook: cutout("workbook", "A teacher sitting beside a young student who is writing numbers in a workbook", 1140, 790),
  storyTime: cutout("story-time", "A teacher reading a picture book to two young students", 1170, 800),
  smilingGirl: cutout("smiling-girl", "A young student smiling at the table", 482, 653),
};

/** Jackie and Venessa, the Monterey location's owners. */
export const montereyOwners: Photo = {
  src: "/images/monterey/jackie-and-venessa.jpg",
  alt: `Jackie Scott and ${montereyPartner.full}, owners of Kairos Monterey, standing together in a glass doorway`,
};

export const heroPhotos = {
  main: photos.craftTable,
  secondary: photos.presenting,
};

/** The one feature photo on each interior page. */
export const pagePhotos = {
  about: { ...photos.staff, position: "50% 25%" } as Photo,
  apex: photos.threeDPrinting,
  earlyLearners: photos.smilingGirl,
  summer: photos.homework,
  fallClasses: photos.worksheets,
};

/** Photo strip and the photo-led concepts (B and D). */
export const galleryPhotos: Photo[] = [
  photos.craftTable,
  photos.threeDPrinting,
  photos.handprints,
  photos.readingTogether,
  photos.cooking,
  photos.teamwork,
  photos.circleTime,
  photos.rollerCoaster,
  photos.planting,
  photos.gym,
  photos.candles,
  photos.playDough,
  photos.blockPlay,
  photos.teacherGirl,
  photos.movement,
];

export type HeroVideo = { mp4: string; webm?: string };


/** Photo shown beside each row of the programs-and-prices list, keyed by the row's link. */
export const programPhotos: Record<string, Photo> = {
  "/services/private-tutoring": { ...photos.readingTogether, position: "50% 30%" },
  "/services/homeschool-support": photos.studentsLearning,
  "/early-learners": photos.playDough,
  "/apex": { ...photos.threeDPrinting, position: "50% 39%" },
  "/fall-classes": photos.worksheets,
};
