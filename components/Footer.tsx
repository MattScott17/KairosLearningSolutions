import Link from "next/link";
import { ChevronDown, Facebook, Instagram, Mail, MapPin, Phone } from "lucide-react";
import { parentLoginLabel, site } from "@/lib/site";

// Only listed once the portal is turned on (see parentPortalUrl in lib/site.ts).
const portalNav = site.parentPortalUrl ? [{ label: parentLoginLabel, href: site.parentPortalUrl }] : [];

const footerNav = [
  { label: "All programs", href: "/services" },
  { label: "About", href: "/about" },
  { label: "Reviews", href: "/about#reviews" },
  { label: "Contact", href: "/contact" },
  { label: "Monterey, opening 2027", href: "/monterey" },
  ...portalNav,
];

const programNav = [
  { label: "APEX full-time", href: "/apex" },
  { label: "Early Learners", href: "/early-learners" },
  { label: "Private Tutoring", href: "/services/private-tutoring" },
  { label: "Homeschool Support", href: "/services/homeschool-support" },
  { label: "Enrichment Classes", href: "/fall-classes" },
  { label: "Summer", href: "/summer" },
  { label: "District Partnerships", href: "/district-partnerships" },
];

const contactLink = "flex min-h-11 items-center gap-3 transition-colors hover:text-cream";

/** One titled column of links (tablet and up). */
function FooterLinks({ title, items }: { title: string; items: { label: string; href: string }[] }) {
  return (
    <div>
      <h3 className="font-semibold text-cream">{title}</h3>
      <ul className="mt-3 text-sm">
        {items.map((item) => (
          <li key={item.href}>
            <Link href={item.href} className="inline-flex min-h-11 min-w-11 items-center transition-colors hover:text-cream">
              {item.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SocialLinks() {
  const cls =
    "inline-flex h-11 w-11 items-center justify-center rounded-full bg-forest-800 text-cream transition-colors hover:bg-forest-700";
  return (
    <>
      <a href={site.social.instagram} target="_blank" rel="noopener noreferrer" className={cls} aria-label="Kairos on Instagram">
        <Instagram className="h-5 w-5" />
      </a>
      <a href={site.social.facebook} target="_blank" rel="noopener noreferrer" className={cls} aria-label="Kairos on Facebook">
        <Facebook className="h-5 w-5" />
      </a>
    </>
  );
}

// Short labels for the phone footer.
const phoneNav = [
  { label: "All programs", href: "/services" },
  { label: "APEX", href: "/apex" },
  { label: "Early Learners", href: "/early-learners" },
  { label: "Tutoring", href: "/services/private-tutoring" },
  { label: "Homeschool", href: "/services/homeschool-support" },
  { label: "Classes", href: "/fall-classes" },
  { label: "Summer", href: "/summer" },
  { label: "Districts", href: "/district-partnerships" },
  { label: "About", href: "/about" },
  { label: "Reviews", href: "/about#reviews" },
  { label: "Contact", href: "/contact" },
  { label: "Monterey", href: "/monterey" },
  ...portalNav,
];

/** Phones: name and socials, three ways to reach us, and the page links folded into one row. */
function PhoneFooter({ year }: { year: number }) {
  const action =
    "flex min-h-11 items-center justify-center gap-2 rounded-md text-sm font-semibold";
  return (
    <div className="container-page py-6 md:hidden">
      <div className="flex items-center justify-between gap-4">
        <p className="font-display text-xl font-semibold text-cream">Kairos</p>
        <div className="flex gap-2">
          <SocialLinks />
        </div>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-2">
        <a href={site.phoneHref} className={`${action} bg-gold-500 text-ink`} aria-label={`Call ${site.phone}`}>
          <Phone className="h-4 w-4" aria-hidden="true" />
          Call
        </a>
        <a href={site.address.mapUrl} target="_blank" rel="noopener noreferrer" className={`${action} border border-cream/50`}>
          <MapPin className="h-4 w-4" aria-hidden="true" />
          Map
        </a>
        <a href={`mailto:${site.footerEmail}`} className={`${action} border border-cream/50`}>
          <Mail className="h-4 w-4" aria-hidden="true" />
          Email
        </a>
      </div>

      <details className="group mt-4 border-y border-cream/20">
        <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-sm font-semibold text-cream [&::-webkit-details-marker]:hidden">
          All pages
          <ChevronDown className="h-4 w-4 text-forest-300 transition-transform group-open:rotate-180" aria-hidden="true" />
        </summary>
        <ul className="grid grid-cols-2 gap-x-4 pb-2 text-sm text-cream">
          {phoneNav.map((item) => (
            <li key={item.href}>
              <Link href={item.href} className="flex min-h-11 items-center">
                {item.label}
              </Link>
            </li>
          ))}
        </ul>
      </details>

      <p className="mt-4 text-balance text-center text-sm leading-relaxed text-cream">
        {site.address.street}, {site.address.city}, {site.address.state} {site.address.zip}
        <br />© {year} {site.name}
      </p>
    </div>
  );
}

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="bg-forest-950 text-cream/80">
      <PhoneFooter year={year} />

      <div className="container-page hidden py-16 md:block">
        <div className="grid gap-12 md:grid-cols-2 lg:grid-cols-4">
          {/* Brand */}
          <div className="lg:col-span-1">
            <p className="font-display text-2xl font-semibold text-cream">Kairos</p>
            <p className="mt-1 text-sm text-forest-300">Learning Solutions</p>
            <p className="mt-4 max-w-xs text-pretty text-sm leading-relaxed text-cream/75">
              Tutoring, homeschool support and full‑time school on South Main Street in Salinas,
              since {site.foundedYear}.
            </p>
            <div className="mt-5 flex items-center gap-3">
              <SocialLinks />
            </div>
          </div>

          <div className="lg:order-last">
            <h3 className="font-semibold text-cream">Visit</h3>
            <ul className="mt-4 space-y-3 text-sm">
              <li>
                <a href={site.phoneHref} className={contactLink}>
                  <Phone className="h-4 w-4 shrink-0 text-forest-300" />
                  {site.phone}
                </a>
              </li>
              <li>
                <a href={site.address.mapUrl} target="_blank" rel="noopener noreferrer" className={contactLink}>
                  <MapPin className="h-4 w-4 shrink-0 text-forest-300" />
                  <span>
                    {site.address.street}
                    <br />
                    {site.address.city}, {site.address.state} {site.address.zip}
                  </span>
                </a>
              </li>
              <li>
                <a href={`mailto:${site.footerEmail}`} className={contactLink}>
                  <Mail className="h-4 w-4 shrink-0 text-forest-300" />
                  <span className="min-w-0 break-words">
                    {site.footerEmail.split("@")[0]}
                    <wbr />@{site.footerEmail.split("@")[1]}
                  </span>
                </a>
              </li>
            </ul>
          </div>

          <FooterLinks title="Programs" items={programNav} />
          <FooterLinks title="Explore" items={footerNav} />
        </div>

        <div className="mt-14 flex items-center justify-between gap-3 border-t border-forest-800 pt-6 text-xs text-cream/70">
          <p className="text-balance">
            © {year} {site.name}
          </p>
          <p>Salinas, California</p>
        </div>
      </div>
    </footer>
  );
}
