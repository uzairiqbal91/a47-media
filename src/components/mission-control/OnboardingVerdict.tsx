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

function VerdictSection({
  title,
  changeHref,
  changeLabel,
  children,
}: {
  title: string
  changeHref: string
  changeLabel: string
  children: React.ReactNode
}) {
  return (
    <section className="border-t border-editorial-rule pt-6">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="font-display text-xl font-medium leading-tight text-editorial-ink">
          {title}
        </h2>
        {/* The way back. Named after what it changes rather than "edit", so it is obvious which
            screen it opens and what will be different when you get there. */}
        <Link
          href={changeHref}
          className="font-sans text-sm text-editorial-rust hover:text-editorial-rust-hover"
        >
          {changeLabel}
        </Link>
      </div>
      {children}
    </section>
  )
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
