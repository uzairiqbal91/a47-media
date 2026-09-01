'use client'

import { Loader2 } from 'lucide-react'

import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import {
  CHAPTER_BODY_CLASS,
  ChapterHeader,
  Eyebrow,
} from '@/components/mission-control/journey-chrome'
import type { OnboardingFinding } from '@/lib/clients/onboarding-findings'

/**
 * ENG-477 screen 2 — what we learned about how they write.
 *
 * Andre's flow: *"The results that it has analyzed from the writings over there."* This is the
 * payoff for the brief, and the first screen a client on the call has a reason to lean in for: it
 * is their own voice, read back to them, before anyone has asked them a single question.
 *
 * ─── It waits, deliberately ───
 *
 * Next stays shut until the read is finished (`deriveChapters` owns that gate). Andre chose the
 * wait over moving on early: the result IS the screen, and arriving at an empty one and being told
 * to carry on would waste the moment entirely.
 *
 * So the unfinished state has to be worth looking at too, which is what the findings column is for
 * — real facts, arriving as each source lands. Every line is read back from a table that already
 * stores it; nothing here is generated to fill the wait.
 */

export interface OnboardingLearnedProps {
  workspaceName: string
  /** The voice read from their samples. Null until the sample lens exists. */
  sampleLensMarkdown: string | null
  /** Established facts, in arrival order. Empty early on, and that is honest. */
  findings: OnboardingFinding[]
  /** Whether every source has settled. Drives the header rather than hiding anything. */
  complete: boolean
}

/** Attribution labels, in the same client-readable language the steps use. */
const SOURCE_LABEL: Record<string, string> = {
  website: 'Their website',
  instagram: 'Their Instagram',
  sample_lens: 'Their writing',
  interview_questions: 'Interview questions',
}

export function OnboardingLearned({
  workspaceName,
  sampleLensMarkdown,
  findings,
  complete,
}: OnboardingLearnedProps) {
  return (
    <div className={CHAPTER_BODY_CLASS}>
      <ChapterHeader
        kicker="What we learned"
        title={
          complete
            ? `This is how ${workspaceName} writes.`
            : `Reading ${workspaceName}.`
        }
        lede={
          complete
            ? 'Read from the pieces you pasted, plus their site and their Instagram. You can change any of it later.'
            : 'Reading their writing, their site and their Instagram. This takes about a minute.'
        }
      />

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-12">
        <div>
          {sampleLensMarkdown ? (
            <div className="max-w-prose" data-testid="learned-voice">
              <GuideRenderer markdown={sampleLensMarkdown} />
            </div>
          ) : (
            <p className="flex items-center gap-2.5 font-sans text-sm text-editorial-muted">
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              <span>Reading their writing…</span>
            </p>
          )}
        </div>

        <aside className="h-fit border-t-2 border-editorial-rust pt-5">
          <Eyebrow>What we found</Eyebrow>
          {findings.length === 0 ? (
            <p className="mt-4 font-sans text-sm leading-relaxed text-editorial-muted">
              Nothing to report yet. Findings appear here as each source comes back.
            </p>
          ) : (
            <ul className="mt-4 space-y-4" aria-live="polite" aria-label="What we found">
              {findings.map((finding) => (
                <li
                  key={finding.id}
                  className="animate-in fade-in slide-in-from-bottom-1 border-l-2 border-editorial-rule pl-3 duration-300 motion-reduce:animate-none"
                >
                  <p className="font-sans text-[10px] uppercase tracking-[0.14em] text-editorial-muted">
                    {SOURCE_LABEL[finding.source] ?? finding.source}
                  </p>
                  <p className="font-sans text-[13px] leading-relaxed text-editorial-ink">
                    {finding.text}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  )
}
