import { ChevronDown } from "lucide-react";
import type { TeamMember } from "@/lib/content";
import { TutorAvatar } from "@/components/TutorCard";

/** One plain sentence per person: the first sentence of the bio, never cut off mid-line. */
const firstSentence = (text: string) => text.split(/(?<=[a-z]{3}\.)\s+/)[0];

function Who({ member }: { member: TeamMember }) {
  return (
    <>
      <TutorAvatar member={member} sizes="64px" className="h-16 w-16 shrink-0 rounded-lg" textClassName="text-xl" />
      <div className="min-w-0 flex-1">
        <h3 className="text-lg font-semibold leading-snug">{member.name}</h3>
        <p className="text-sm text-forest-700">{member.role}</p>
      </div>
    </>
  );
}

/** A short, scannable team list. Initials stand in until a headshot exists. */
export function TeamList({ members, columns = 2 }: { members: TeamMember[]; columns?: 2 | 4 }) {
  return (
    <ul className={`grid gap-x-10 gap-y-3 sm:grid-cols-2 sm:gap-y-6 ${columns === 4 ? "lg:grid-cols-4" : ""}`}>
      {members.map((member) => (
        <li key={member.name} className="sm:border-t sm:border-forest-200 sm:pt-4">
          {/* Phones: a card per person, the bio opens on a tap. */}
          <div className="rounded-lg bg-cream p-3 sm:hidden">
            {member.bio ? (
              <details className="group">
                <summary className="flex cursor-pointer list-none items-center gap-3 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-forest-500 [&::-webkit-details-marker]:hidden">
                  <Who member={member} />
                  <span className="flex shrink-0 flex-col items-center text-xs font-semibold text-forest-800">
                    <ChevronDown className="h-6 w-6 transition-transform group-open:rotate-180" aria-hidden="true" />
                    <span className="group-open:hidden">Read bio</span>
                    <span className="hidden group-open:inline">Close</span>
                  </span>
                </summary>
                <p className="mt-3 border-t border-forest-100 pt-3 text-base text-ink">{firstSentence(member.bio)}</p>
              </details>
            ) : (
              <div className="flex items-center gap-3">
                <Who member={member} />
              </div>
            )}
          </div>
          <div className="hidden grid-cols-[4rem_1fr] content-start items-start gap-x-4 sm:grid">
            <Who member={member} />
            {member.bio && <p className="col-start-2 mt-1 text-base text-ink/85">{firstSentence(member.bio)}</p>}
          </div>
        </li>
      ))}
    </ul>
  );
}
