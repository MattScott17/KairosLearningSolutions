import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Clock, Users } from "lucide-react";
import { getProgramList } from "@/lib/content";
import { programPhotos } from "@/lib/photos";
import { getPrices } from "@/lib/prices";

/** Every program on one list, each with its own photo: who it's for, when it runs, what it costs. */
export async function ProgramList() {
  const rows = getProgramList(await getPrices());
  return (
    <ul className="space-y-5 sm:space-y-6">
      {rows.map((row) => {
        const photo = programPhotos[row.href];
        return (
          <li key={row.name}>
            <Link
              href={row.href}
              className="group grid overflow-hidden rounded-lg border border-forest-200 bg-cream transition-colors hover:border-forest-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-500 focus-visible:ring-offset-2 md:grid-cols-[18rem_1fr]"
            >
              {photo && (
                <span className="relative block aspect-[8/3] md:aspect-auto md:min-h-48">
                  <Image
                    src={photo.src}
                    alt=""
                    fill
                    sizes="(max-width: 768px) 100vw, 18rem"
                    className="object-cover"
                    style={{ objectPosition: photo.position }}
                  />
                </span>
              )}
              <span className="flex min-w-0 flex-col">
                <span className="flex flex-1 flex-col justify-center p-5 sm:px-7">
                  <span className="font-display text-2xl font-semibold text-forest-900 sm:text-3xl">{row.name}</span>
                  {/* Phones get two facts to scan; wider screens get the sentence. */}
                  <span className="mt-3 flex flex-col gap-2 sm:hidden">
                    {row.facts.map((fact, i) => {
                      const Icon = i === 0 ? Users : Clock;
                      return (
                        <span key={fact} className="flex items-center gap-3 text-base text-ink">
                          <Icon aria-hidden="true" className="h-5 w-5 shrink-0 text-forest-600" />
                          {fact}
                        </span>
                      );
                    })}
                  </span>
                  <span className="mt-2 hidden text-base text-ink/85 sm:block">{row.blurb}</span>
                </span>
                {/* Price bar */}
                <span className="flex items-center justify-between gap-3 bg-forest-900 px-5 py-3 sm:px-7">
                  <span className="font-display text-xl font-semibold text-cream">{row.price}</span>
                  <span className="inline-flex shrink-0 items-center gap-1.5 rounded-md bg-gold-500 px-3 py-2 text-sm font-semibold text-ink">
                    Details
                    <ArrowRight
                      aria-hidden="true"
                      className="h-4 w-4 transition-transform group-hover:translate-x-1"
                    />
                  </span>
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
