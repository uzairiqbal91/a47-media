'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { Loader2 } from 'lucide-react'

import type { WeeklyReviewView } from '@/lib/editorial/weekly-review'

import { TODAY_REVIEW_PARAM, todayReviewHref } from './today-date-param'
import {
  answerSpeedSentence,
  bucketSentence,
  costSentence,
  cumulativeSentence,
  failureSentences,
  formatFallbackSentence,
  gatesSentence,
  heldSentences,
  NO_REVIEW_YET,
  partialWeekSentence,
  pieceLine,
  piecesSentence,
  riskSentence,
  unreadLead,
  weekHeading,
  whatRanSentence,
} from './weekly-review-copy'

/**
 * ENG-539 (ENG-529 U8) — the weekly review, as a section under the Today card's history.
 *
 * ─── The Mobbin shape ───
 *
 * Life Reset's weekly screen: ONE number at the size of the page, one plain sentence under it, and
 * everything else as prose. The anti-pattern is a grid of stat tiles (GO Club's trend sheet), where
 * twenty numbers of equal weight leave the reader to work out which one mattered. Here exactly one
 * matters — how many days went out without anyone looking — so exactly one is big, and every other
 * fact is a sentence a client could read aloud.
 *
 * ─── A section, not a page ───
 *
 * The report is about the same routine the card above it is about, and a client who has just
 * confirmed today's plan is the person who should see how last week went. A separate page would be
 * a second thing to remember to open, which is the same failure `/mission-control` already made.
 *
 * ─── It does not poll ───
 *
 * `useTodayPlan` polls because the card moves under the browser — a sweep confirms it, a piece
 * publishes. A weekly report is written once and never changes, so polling it would spend a phone's
 * battery re-fetching a sentence that cannot move. It re-reads on demand: a new `?review=` week, or
 * after the staff button rebuilds it.
 *
 * ─── Nothing here decides anything ───
 *
 * Every number and every absence comes from the stored report. The component chooses no
 * denominators and invents no reach: when `report.reach.available` is false it PRINTS the report's
 * own reason, so the screen and the record cannot drift apart.
 */

export function TodayWeeklyReview({
  workspaceId,
  week,
}: {
  workspaceId: string
  /** The `?review=` week, or `null` for the latest report. */
  week: string | null
}) {
  const [view, setView] = useState<(WeeklyReviewView & { canGenerate?: boolean }) | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [generating, setGenerating] = useState(false)

  const mountedRef = useRef(true)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      abortRef.current?.abort()
    }
  }, [])

  const load = useCallback(async () => {
    // The controller is created here and aborted only by the unmount effect above. An abort keyed on
    // this callback's identity would tear down its OWN request the moment the callback changed,
    // which is the permanent-spinner bug in `ChatAttachments` — the fetch dies with no error path.
    const controller = new AbortController()
    abortRef.current = controller
    try {
      const query = week ? `?${TODAY_REVIEW_PARAM}=${encodeURIComponent(week)}` : ''
      const res = await fetch(`/api/w/${workspaceId}/today/review${query}`, {
        signal: controller.signal,
      })
      if (controller.signal.aborted || !mountedRef.current) return

      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setError(body.error || 'Could not load the weekly review.')
        return
      }
      const data = (await res.json()) as WeeklyReviewView & { canGenerate?: boolean }
      if (!mountedRef.current) return
      setError(null)
      setView(data)
    } catch (err) {
      if ((err as Error).name === 'AbortError') return
      if (mountedRef.current) setError('Could not reach the server.')
    } finally {
      if (abortRef.current === controller) abortRef.current = null
      if (mountedRef.current) setLoading(false)
    }
  }, [workspaceId, week])

  useEffect(() => {
    setLoading(true)
    void load()
  }, [load])

  const generate = useCallback(async () => {
    setGenerating(true)
    setError(null)
    try {
      const res = await fetch(`/api/w/${workspaceId}/today/review/run-now`, { method: 'POST' })
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        setError(body.error || 'Could not build the weekly review.')
        return
      }
      await load()
    } catch {
      setError('Could not reach the server.')
    } finally {
      if (mountedRef.current) setGenerating(false)
    }
  }, [workspaceId, load])

  // A workspace with no routine already sees the "set up my newsroom" screen above. A second empty
  // state under it would answer a question nobody asked.
  if (!loading && view && !view.hasRoutine) return null

  if (loading && !view) {
    return (
      <Section>
        <p className="text-[12.5px] text-muted-foreground">Loading the weekly review…</p>
      </Section>
    )
  }

  if (error && !view?.report) {
    return (
      <Section>
        <p role="alert" className="text-[12.5px] leading-relaxed text-muted-foreground">
          {error}
        </p>
      </Section>
    )
  }

  if (!view) return null

  const report = view.report
  const staffButton = view.canGenerate ? (
    <button
      type="button"
      onClick={() => void generate()}
      disabled={generating}
      data-testid="weekly-review-run-now"
      className="mt-3 inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-black/15 bg-card px-4 text-[13px] font-semibold disabled:opacity-50"
    >
      {generating && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
      Generate this week’s review now
    </button>
  ) : null

  if (!report) {
    return (
      <Section>
        <p className="text-[12.5px] leading-relaxed text-muted-foreground">{NO_REVIEW_YET}</p>
        {staffButton}
      </Section>
    )
  }

  const lead = unreadLead(report.week)
  const held = heldSentences(report.week)
  const failures = failureSentences(report.week)
  const partial = partialWeekSentence(report)
  const answerSpeed = answerSpeedSentence(report.week)
  const buckets = bucketSentence(report.week)
  const gates = gatesSentence(report.week)
  const risk = riskSentence(report.week)
  const cost = costSentence(report.week, report.cumulative)
  const otherWeeks = view.availableWeeks.filter((value) => value !== report.week_start).slice(0, 6)

  return (
    <Section heading={weekHeading(report.week_start ?? null, report.week_end ?? null)}>
      {/* The one number. Everything below is context for it. */}
      <div className="rounded-xl border border-black/10 bg-card p-5">
        <p
          data-testid="weekly-review-lead-number"
          className="font-display text-[52px] font-bold leading-none text-foreground lg:text-[64px]"
        >
          {lead.value}
        </p>
        <p className="mt-2 text-[14px] leading-relaxed text-foreground">{lead.caption}</p>
        <p className="mt-3 text-[12.5px] leading-relaxed text-muted-foreground">
          {cumulativeSentence(report.cumulative, report.routine_started_on ?? null)}
        </p>
        {partial && (
          <p className="mt-2 text-[12.5px] leading-relaxed text-muted-foreground">{partial}</p>
        )}
      </div>

      <Prose title="What ran">
        <p>{whatRanSentence(report.week)}</p>
        <p>{piecesSentence(report.week)}</p>
        {answerSpeed && <p>{answerSpeed}</p>}
        {buckets && <p>{buckets}</p>}
        {gates && <p>{gates}</p>}
        {risk && <p>{risk}</p>}
      </Prose>

      {(held.length > 0 || failures.length > 0 || report.week.made_as_something_else.length > 0) && (
        <Prose title="What did not go out as planned">
          {held.map((sentence) => (
            <p key={sentence}>{sentence}</p>
          ))}
          {failures.map((sentence) => (
            <p key={sentence}>{sentence}</p>
          ))}
          {report.week.made_as_something_else.map((entry) => (
            <p key={`${entry.plan_date}-${entry.headline}`}>{formatFallbackSentence(entry)}</p>
          ))}
        </Prose>
      )}

      {report.published_pieces.length > 0 && (
        <div className="mt-5">
          <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
            What went out
          </h3>
          <ul className="mt-2 divide-y divide-black/5 rounded-lg border border-black/10 bg-card">
            {report.published_pieces.map((piece, index) => (
              <li key={`${piece.plan_date}-${index}`} className="px-3 py-2.5">
                <p className="text-[13px] font-semibold leading-snug text-foreground">
                  {piece.headline}
                </p>
                <p className="mt-0.5 text-[11.5px] text-muted-foreground">{pieceLine(piece)}</p>
                {piece.published_url && (
                  <a
                    href={piece.published_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex min-h-[32px] items-center text-[12px] font-semibold text-foreground underline underline-offset-2"
                  >
                    Open the post
                  </a>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}

      {cost && (
        <Prose title="What it cost">
          <p>{cost}</p>
        </Prose>
      )}

      {/* The stated absence. Printed from the report's own words so the screen and the record
          cannot drift — an omitted reach would read as reach of zero. */}
      <Prose title="Reach">
        <p data-testid="weekly-review-reach">{report.reach.reason}</p>
        <p>{report.best_and_worst.reason}</p>
      </Prose>

      {otherWeeks.length > 0 && (
        <div className="mt-5">
          <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
            Earlier weeks
          </h3>
          <ul className="mt-2 flex flex-wrap gap-2">
            {otherWeeks.map((value) => (
              <li key={value}>
                <Link
                  href={todayReviewHref(workspaceId, value)}
                  className="inline-flex min-h-[36px] items-center rounded-lg border border-black/15 bg-card px-3 text-[12.5px] font-semibold"
                >
                  {weekHeading(value, null)}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {error && (
        <p role="alert" className="mt-3 text-[12.5px] leading-relaxed text-destructive">
          {error}
        </p>
      )}
      {staffButton}
    </Section>
  )
}

function Section({ heading, children }: { heading?: string; children: React.ReactNode }) {
  return (
    <section className="mt-8" aria-label="Weekly review">
      <h2 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
        Weekly review
      </h2>
      {heading && (
        <p className="mt-0.5 mb-2 font-display text-[18px] font-bold leading-snug text-foreground">
          {heading}
        </p>
      )}
      {children}
    </section>
  )
}

/** A titled run of plain sentences. Deliberately not a tile: see the file docblock. */
function Prose({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-5">
      <h3 className="text-[11px] font-bold uppercase tracking-[0.12em] text-muted-foreground">
        {title}
      </h3>
      <div className="mt-1.5 space-y-1.5 text-[13px] leading-relaxed text-foreground">{children}</div>
    </div>
  )
}
