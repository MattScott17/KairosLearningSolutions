import Link from "next/link";
import { ChevronDown } from "lucide-react";
import { Section, SectionHeading } from "@/components/ui/Section";
import { JsonLd } from "@/components/JsonLd";
import { faqJsonLd, type FaqItem } from "@/lib/seo";

/** Visible question list plus matching FAQPage markup, both from the same items. */
export function Faq({ items, title = "Common questions" }: { items: FaqItem[]; title?: string }) {
  return (
    <Section container="narrow">
      <JsonLd data={faqJsonLd(items)} />
      <SectionHeading title={title} />
      <div className="mt-8 divide-y divide-forest-100 border-y border-forest-100">
        {items.map((item) => (
          <details key={item.question} className="group py-2">
            <summary className="flex min-h-11 cursor-pointer list-none items-center py-3 justify-between gap-4 rounded-lg font-display text-xl font-semibold text-forest-900 marker:hidden focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-forest-600 [&::-webkit-details-marker]:hidden">
              {item.question}
              <ChevronDown className="h-5 w-5 shrink-0 text-forest-600 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <p className="prose-kairos mt-3 text-base sm:text-lg">{item.answer}</p>
            {item.link && (
              <Link href={item.link.href} className="link-underline mt-2 inline-block py-2 text-base">
                {item.link.label}
              </Link>
            )}
          </details>
        ))}
      </div>
    </Section>
  );
}
