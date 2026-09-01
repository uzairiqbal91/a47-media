import Link from 'next/link'

import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import {
  CHAPTER_BODY_CLASS,
  ChapterHeader,
  FactRow,
} from '@/components/mission-control/journey-chrome'
import { chapterHref } from '@/lib/clients/onboarding-step-param'
import type { ReceiptSummaryItem } from '@/components/mission-control/OnboardingReceipt'

/**
 * ENG-477 screen 6 — everything we know, read-only.
 *
 * Andre: *"the verdict page, which will show cases of the house lens, the editorial guideline, and
 * the writing constraints. From there... they cannot edit anything. It's read-only."*
 *
 * ─── Read-only is the design, and the way back is a link ───
 *
 * The old page let the same documents be edited from two places, which is what made it confusing —
 * an operator could change a lens here and in the Brand Book and have no idea which they had
 * touched. So each section states what it says and offers "change this", pointing at the ONE screen
 * that owns it. Read-only stays true, and every fix has a single home.
 *
 * ─── No decision on this screen ───
 *
 * Go-live used to happen here. It has moved to the last screen, where it is the same click that
 * writes the first article — so this screen has nothing to approve, and offers no button that could
 * be mistaken for approval. It exists to be read before the one decision that follows it.
 */

export interface OnboardingVerdictProps {
  workspaceName: string
  /** The plain-English summary the receipt already composes. */
  summary: ReceiptSummaryItem[]
  /** Their voice guide, rendered. Null only if something upstream failed. */
  voiceGuideMarkdown: string | null
  /** The editorial guideline, rendered as prose. */
  guidelineMarkdown: string | null
  /** The confirmed writing limits, already turned into sentences. */
  constraintLines: string[]
}

export function OnboardingVerdict({
  workspaceName,
  summary,
  voiceGuideMarkdown,
  guidelineMarkdown,
  constraintLines,
}: OnboardingVerdictProps) {
  return (
    <div className={CHAPTER_BODY_CLASS}>
      <ChapterHeader
        kicker="The verdict"
        title={`Here is what we know about ${workspaceName}.`}
        lede="Everything the writer will read. Nothing on this page can be edited — each part links back to where it is changed."
      />

      <dl data-testid="verdict-summary" className="border-t border-editorial-rule">
        {summary.map((item) => (
          <FactRow key={item.label} label={item.label}>
            {item.value}
          </FactRow>
        ))}
      </dl>

      <VerdictSection
        title="Their voice guide"
        summary={summarise(voiceGuideMarkdown, 'Not built yet.')}
        changeHref={chapterHref('voice')}
        changeLabel="Change their voice guide"
      >
        {voiceGuideMarkdown ? (
          <div className="max-w-prose">
            <GuideRenderer markdown={voiceGuideMarkdown} />
          </div>
        ) : (
          <Missing what="voice guide" />
        )}
      </VerdictSection>

      <VerdictSection
        title="Their editorial rules"
        summary={summarise(guidelineMarkdown, 'Not written yet.')}
        changeHref={chapterHref('guideline')}
        changeLabel="Change their rules"
      >
        {guidelineMarkdown ? (
          <div className="max-w-prose">
            <GuideRenderer markdown={guidelineMarkdown} />
          </div>
        ) : (
          <Missing what="editorial guideline" />
        )}
      </VerdictSection>

      <VerdictSection
        title="Their writing limits"
        summary={
          constraintLines.length > 0 ? constraintLines.join(' · ') : 'None confirmed yet.'
        }
        changeHref={chapterHref('guideline')}
        changeLabel="Change their limits"
      >
        {constraintLines.length > 0 ? (
          <ul className="max-w-prose space-y-1.5">
            {constraintLines.map((line) => (
              <li key={line} className="font-sans text-[15px] leading-relaxed text-editorial-ink">
                {line}
              </li>
            ))}
          </ul>
        ) : (
          <Missing what="writing limits" />
        )}
      </VerdictSection>
    </div>
  )
}

/**
 * One collapsed section, with a one-line summary of what is inside.
 *
 * ENG-477, from the third run-through: *"On the verdict page, put this whole thing into an
 * accordion... I know it's just one super long page."* Three full documents stacked is not a page
 * anyone reads; it is a page people scroll past, which is the opposite of what a final check is for.
 *
 * The summary line is what makes collapsing safe rather than merely shorter: each heading says what
 * is inside it, so an operator can tell at a glance whether they need to open it. A bare list of
 * three headings would hide the same information behind three more clicks.
 *
 * `<details>` rather than a custom disclosure — keyboard, screen readers and find-in-page all work
 * on it for free, and this is the last screen before a client goes live.
 */
function VerdictSection({
  title,
  summary,
  changeHref,
  changeLabel,
  children,
}: {
  title: string
  summary: string
  changeHref: string
  changeLabel: string
  children: React.ReactNode
}) {
  return (
    <details className="group border-t border-editorial-rule py-4">
      <summary className="cursor-pointer list-none marker:content-none">
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
          <div className="min-w-0">
            <h2 className="font-display text-xl font-medium leading-tight text-editorial-ink">
              {title}
            </h2>
            <p className="mt-1 max-w-prose font-sans text-sm leading-relaxed text-editorial-muted">
              {summary}
            </p>
          </div>
          <span className="shrink-0 font-sans text-sm text-editorial-rust">
            <span className="group-open:hidden">Read it</span>
            <span className="hidden group-open:inline">Hide it</span>
          </span>
        </div>
      </summary>

      <div className="mt-5">
        {children}
        {/* The way back. Named after what it changes rather than "edit", so it is obvious which
            screen it opens and what will be different when you get there. */}
        <p className="mt-5">
          <Link
            href={changeHref}
            className="font-sans text-sm text-editorial-rust hover:text-editorial-rust-hover"
          >
            {changeLabel}
          </Link>
        </p>
      </div>
    </details>
  )
}

/** A one-line description of a document, for the collapsed heading. */
function summarise(markdown: string | null, fallback: string): string {
  if (!markdown) return fallback
  const firstProse = markdown
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line && !line.startsWith('#') && !line.startsWith('|') && !line.startsWith('>'))
  if (!firstProse) return fallback
  return firstProse.length > 140 ? `${firstProse.slice(0, 137)}…` : firstProse
}

/**
 * A document that should exist and does not.
 *
 * Said plainly rather than rendered as an empty section: a blank space here reads as "there is
 * nothing to say about this", when the truth is that something upstream did not finish.
 */
function Missing({ what }: { what: string }) {
  return (
    <p className="max-w-prose font-sans text-sm text-editorial-muted">
      There is no {what} yet. Go back and finish that step — the writer needs it.
    </p>
  )
}
