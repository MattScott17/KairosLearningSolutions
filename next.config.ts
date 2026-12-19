import path from "node:path";
import { fileURLToPath } from "node:url";
import type { NextConfig } from "next";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));
const parentPortalUrl = process.env.NEXT_PUBLIC_PARENT_PORTAL_URL?.trim() || "";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // Pin the workspace root to this project so Next doesn't infer a parent
  // directory's lockfile (keeps file tracing correct on Vercel).
  outputFileTracingRoot: projectRoot,
  turbopack: {
    root: projectRoot,
  },
  images: {
    formats: ["image/avif", "image/webp"],
  },
  // The old Wix site used different URL paths for several pages. Redirect
  // them permanently so bookmarks, backlinks, and Google's existing index
  // don't 404 when this site replaces it.
  async redirects() {
    return [
      { source: "/salinas-apex", destination: "/apex", permanent: true },
      { source: "/summerprogramsatkairos", destination: "/summer", permanent: true },
      { source: "/fall-26-classes", destination: "/fall-classes", permanent: true },
      { source: "/fall-25-classes", destination: "/fall-classes", permanent: true },
      // Homework Club is discontinued.
      { source: "/homeworkclub", destination: "/services", permanent: true },
      { source: "/services/homework-club", destination: "/services", permanent: true },
      { source: "/tutors", destination: "/services/private-tutoring", permanent: true },
      // The concepts overview and banner editor now live on the landing pages hub.
      { source: "/concepts", destination: "/landingpages", permanent: false },
      // Retired homepage drafts: old preview links go to the live homepage.
      { source: "/concepts/:draft(a|b|d)", destination: "/", permanent: false },
      // Reviews moved onto the About page.
      { source: "/testimonials", destination: "/about#reviews", permanent: true },
      {
        source: "/homeschool-support",
        destination: "/services/homeschool-support",
        permanent: true,
      },
      // Short link for families (kairoslearningsolutions.com/portal) that forwards to the
      // parent portal. Only exists once NEXT_PUBLIC_PARENT_PORTAL_URL is set.
      ...(parentPortalUrl
        ? [{ source: "/portal", destination: parentPortalUrl, permanent: false }]
        : []),
    ];
  },
};

export default nextConfig;
