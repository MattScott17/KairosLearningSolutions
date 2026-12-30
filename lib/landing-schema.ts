import { z } from "zod";

export const landingSchema = z.object({
  name: z.string().trim().min(2, "Please enter your name").max(100),
  phone: z.string().trim().min(7, "Please enter a valid phone number").max(30),
  program: z.enum([
    "APEX",
    "Private Tutoring",
    "Homeschool Support",
    "Early Learners",
    "Classes",
    "Fall Classes",
    "Spring Classes",
    "Not sure yet",
  ]),
  page: z.string().trim().max(100),
  // Class sign-ups and /new-home: the student's grade. Class sign-ups also send the class.
  grade: z.string().trim().max(30).optional().or(z.literal("")),
  // /new-home only: what the parent picked in "my child needs ...".
  need: z.string().trim().max(100).optional().or(z.literal("")),
  classInterest: z.string().trim().max(100).optional().or(z.literal("")),
  // Honeypot — must stay empty (bots fill it in).
  company: z.string().max(0).optional().or(z.literal("")),
});

export type LandingInput = z.infer<typeof landingSchema>;
