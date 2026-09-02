'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { AlertCircle, CheckCircle2, Circle, Loader2, MinusCircle } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import { useBoardRetry } from '@/components/mission-control/useBoardRetry'
import { useBoardSkip } from '@/components/mission-control/useBoardSkip'
import {
  CHAPTER_BODY_CLASS,
  ChapterHeader,
  Eyebrow,
  FactRow,
} from '@/components/mission-control/journey-chrome'
import type { OnboardingFinding } from '@/lib/clients/onboarding-findings'
import { summaryHasContent, type LearnedSummary } from '@/lib/clients/learned-summary'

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
 *
 * ─── A summary, with the document behind a click ───
 *
 * Andre, fourth run-through: *"Screen number two should be showing a summary about everything that
 * it has learned from the writings and from the website links."*
 *
 * This screen used to print the whole sample-lens document — six prose sections that nobody reads
 * aloud on a call, and which the operator meets again on screen 4 anyway. The summary
 * (`learned-summary.ts`) leads instead, and the full read sits under a disclosure for the operator
 * who wants to check a line. Every fact in the summary is lifted or measured, never generated for
 * this screen.
 *
 * ─── A source that never started has to be startable HERE ───
 *
 * Found by running the flow end to end (2026-09-02). Torchlight 9's Instagram read 30 posts and its
 * website never started at all — the two reads were kicked concurrently and contended on the
 * ingest route's per-brand-kit advisory lock, so the loser was refused before its run row was
 * inserted. That race is fixed in `OnboardingIntake`.
 *
 * What made it a DEAD END rather than a hiccup was this screen. The board it replaced already
 * returned `retryable: true, skippable: true` for exactly this state ("A source on file with NO run
 * is not 'about to start' — nothing is going to start it"), and the seven-screen rebuild collapsed
 * every non-terminal board state into one `pending` with no button. So the gate held — correctly,
 * because the read genuinely had not happened — and there was nothing on screen that could make it
 * happen. Next never appeared, and the client could not be onboarded at all.
 *
 * The two controls are the board's own, through its own hooks: start it again, or build without it.
 * A retry alone is not enough — a website whose host refuses to serve us at all is a retry that can
 * never succeed, and the skip is the only way past.
 *
 * ─── It does not advance itself ───
 *
 * The read finishing is not the operator deciding to move on: *"I should only advance to screen
 * number three once I click next on screen number two."* The polling below pulls a fresh render and
 * nothing else — the page pins the current screen into the URL, so a refresh cannot move it.
 */

export interface OnboardingLearnedProps {
  /** Needed for the retry and skip actions on a source that never started. */
  workspaceId: string
  workspaceName: string
  /** The voice read from their samples. Null until the sample lens exists. */
  sampleLensMarkdown: string | null
  /**
   * The short read-back that leads this screen.
   *
   * Built server-side from the same document `sampleLensMarkdown` holds, plus the measured sample
   * length and the ingest counts — so the summary and the full read can never disagree.
   */
  summary: LearnedSummary
  /** Established facts, in arrival order. Empty early on, and that is honest. */
  findings: OnboardingFinding[]
  /** Whether every source has settled. Drives the header rather than hiding anything. */
  complete: boolean
  /**
   * The three sources and where each has got to.
   *
   * ENG-477 — from the third run-through: *"There's a spinner on the reading... There's no
   * indication of the progress of this analysis here at all to a user who is looking at it. They
   * may simply feel that the page is jammed."*
   *
   * A single spinner says "something is happening" and nothing else, for a minute, on a screen a
   * client is watching. Naming each source and its state turns that minute into visible progress —
   * and a source that has finished stays finished on screen instead of being hidden behind one
   * spinner that only clears when the slowest of them lands.
   */
  steps: Array<{
    id: string
    label: string
    state: 'done' | 'working' | 'pending' | 'failed' | 'skipped'
    /**
     * Why a `failed` read failed, in the board's own words.
     *
     * Carried, not re-derived. `ingestFailureText` already turns `private_or_unavailable` into
     * "That account is private or no longer available." — the sentence that tells an operator
     * whether "Start this read" is worth pressing.
     */
    detail?: string | null
    /**
     * Whether this source can be started again from here.
     *
     * Straight off the board row's own `retryable`, never re-derived: the board decides what is
     * startable, and a second opinion on this screen is how the two come to disagree about whether
     * an operator is stuck.
     */
    retryable?: boolean
    /** Whether the operator may choose to build without it. The board's `skippable`. */
    skippable?: boolean
  }>
}

/** Attribution labels, in the same client-readable language the steps use. */
const SOURCE_LABEL: Record<string, string> = {
  website: 'Their website',
  instagram: 'Their Instagram',
  sample_lens: 'Their writing',
  interview_questions: 'Interview questions',
}

/** Look for finished work while the read runs. Matches every other long-run surface here. */
const POLL_MS = 8_000

const STEP_ICON = {
  done: CheckCircle2,
  working: Loader2,
  pending: Circle,
  failed: AlertCircle,
  skipped: MinusCircle,
} as const

/**
 * `failed` is its own word, and that is the whole point of it being here.
 *
 * These four states used to be five collapsed into four: the page mapped anything that was not
 * done/working/not_applicable to `pending`, so a read that RAN AND FAILED was announced as
 * "Not started". Caught on the production run-through (2026-09-02) — an Instagram read failed with
 * `private_or_unavailable`, the board had the sentence ready, and the screen told the operator it
 * had never begun.
 *
 * The difference is not cosmetic. "Not started" invites "Start this read", which for a private or
 * deleted account fails again the same way; "Could not read" plus the reason tells the operator to
 * take the other button. This screen is run in front of the client.
 */
const STEP_WORD = {
  done: 'Done',
  working: 'Reading',
  pending: 'Not started',
  failed: 'Could not read',
  skipped: 'Not applicable',
} as const

export function OnboardingLearned({
  workspaceId,
  workspaceName,
  sampleLensMarkdown,
  summary,
  findings,
  complete,
  steps,
}: OnboardingLearnedProps) {
  const router = useRouter()
  const retry = useBoardRetry(workspaceId)
  const skip = useBoardSkip(workspaceId)
  const [busy, setBusy] = useState<string | null>(null)

  /** Start a stuck source, or build without it, then pull a fresh render either way. */
  const act = useCallback(
    async (id: string, what: 'retry' | 'skip') => {
      setBusy(id)
      try {
        if (what === 'retry') await retry(id as never)
        else await skip(id as never, true)
        router.refresh()
      } finally {
        setBusy(null)
      }
    },
    [retry, skip, router],
  )

  /**
   * Pull a fresh server render while anything is still reading.
   *
   * The analysis arrives as a server-rendered prop, so nothing on this screen can produce it —
   * `router.refresh()` is the only way it appears without the operator pressing F5. That was the
   * reported defect exactly: *"after I refreshed the page, then the analysis from what we learned
   * came out."*
   */
  useEffect(() => {
    if (complete) return
    const id = setInterval(() => router.refresh(), POLL_MS)
    return () => clearInterval(id)
  }, [complete, router])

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

      {/* Where each source has got to. Shown until everything settles, then it stops competing
          with the result it was waiting for. */}
      {!complete && (
        <ol className="space-y-2.5" aria-live="polite" aria-label="Reading progress">
          {steps.map((step) => {
            const Icon = STEP_ICON[step.state]
            return (
              <li key={step.id} className="flex items-center gap-3" data-testid={`learn-step-${step.id}`}>
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    step.state === 'working'
                      ? 'animate-spin text-editorial-teal'
                      : step.state === 'done'
                        ? 'text-emerald-700'
                        : step.state === 'failed'
                          ? 'text-editorial-rust'
                          : 'text-editorial-muted'
                  }`}
                  aria-hidden="true"
                />
                <span className="font-sans text-sm text-editorial-ink">{step.label}</span>
                {/* R18 — the state in words, never colour alone. */}
                <span className="font-sans text-[11px] uppercase tracking-[0.14em] text-editorial-muted">
                  {STEP_WORD[step.state]}
                </span>
                {/* The board's own sentence for WHY, so the operator can tell a retry from a dead end. */}
                {step.state === 'failed' && step.detail && (
                  <span className="font-sans text-[13px] text-editorial-muted">{step.detail}</span>
                )}

                {/*
                  The way out of a source that is never going to start on its own, or that started
                  and failed. Only on a row the BOARD says is startable — this screen does not decide
                  that.
                */}
                {(step.state === 'pending' || step.state === 'failed')
                  && (step.retryable || step.skippable) && (
                  <span className="ml-auto flex items-center gap-2">
                    {step.retryable && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy !== null}
                        onClick={() => void act(step.id, 'retry')}
                      >
                        {busy === step.id ? 'Starting…' : 'Start this read'}
                      </Button>
                    )}
                    {step.skippable && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy !== null}
                        onClick={() => void act(step.id, 'skip')}
                      >
                        Build without it
                      </Button>
                    )}
                  </span>
                )}
              </li>
            )
          })}
        </ol>
      )}

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem] lg:gap-12">
        <div className="space-y-6">
          {summaryHasContent(summary) ? (
            <>
              <dl className="border-y border-editorial-rule">
                {summary.voice && <FactRow label="Voice">{summary.voice}</FactRow>}
                {summary.audience && <FactRow label="Audience">{summary.audience}</FactRow>}
                {summary.covers.length > 0 && (
                  <FactRow label="Covers">{summary.covers.join(' · ')}</FactRow>
                )}
                {summary.never.length > 0 && (
                  <FactRow label="Never">{summary.never.join(' · ')}</FactRow>
                )}
                {summary.typicalWords !== null && (
                  <FactRow label="Length">
                    About {summary.typicalWords.toLocaleString()} words a piece
                  </FactRow>
                )}
              </dl>

              {summary.sources.length > 0 && (
                <ul className="flex flex-wrap gap-x-6 gap-y-1" data-testid="learned-sources">
                  {summary.sources.map((source) => (
                    <li key={source.label} className="font-sans text-[13px] text-editorial-muted">
                      <span className="text-editorial-ink">{source.label}</span> — {source.detail}
                    </li>
                  ))}
                </ul>
              )}

              {sampleLensMarkdown && (
                <details className="border-t border-editorial-rule pt-4">
                  <summary className="cursor-pointer font-sans text-sm font-semibold text-editorial-rust marker:text-editorial-rust hover:text-editorial-rust-hover">
                    Read the full analysis
                  </summary>
                  <div className="mt-5 max-w-prose" data-testid="learned-voice">
                    <GuideRenderer markdown={sampleLensMarkdown} />
                  </div>
                </details>
              )}
            </>
          ) : (
            <p className="font-sans text-sm text-editorial-muted">
              Their voice appears here once we have read their writing.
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

