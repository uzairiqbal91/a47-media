'use client'

import { useCallback, useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Eyebrow } from '@/components/mission-control/journey-chrome'
import { firstPieceTopicHref } from '@/components/workspace/first-piece-param'
import type { FirstTopicCandidate, FirstTopicsResult } from '@/lib/clients/first-topics'

/**
 * ENG-477 U6/U7 (R8, R24; KD9) — pick the first story, on the verdict screen.
 *
 * ─── Why it lives here and not after the apply click ───
 *
 * Andre, 2026-09-01: the suggestions may appear before apply. That removes a screen and, more
 * usefully, moves the search off the critical path — it runs while the operator reads the summary,
 * so the article starts the instant the workspace goes live rather than a minute afterwards.
 *
 * ─── Every story offered is already known to be writable ───
 *
 * The endpoint checks each candidate against the search path and drops the ones nothing backs, so
 * the source count on each card is real. That is the point: an on-beat topic with no live story is
 * the ENG-176 failure relocated to the worst possible moment — in front of the client, at the end
 * of onboarding, after they have just been told the setup worked.
 *
 * ─── Three honest empty states, and none of them is an error ───
 *
 *   no_topics_covered  the interview never captured what they cover — type one
 *   beat_is_quiet      angles were checked and nothing is running today — type one
 *   unverified         the search could not be reached, so these are unchecked — say so
 *
 * All three land on the same plain text box. Nothing here renders an error card: this screen is
 * being watched by the client, and a red box at that moment is a worse outcome than a text field.
 */

export interface FirstTopicPickerProps {
  workspaceId: string
  /** Only fetch once the workspace can actually be written for. */
  disabled?: boolean
}

export function FirstTopicPicker({ workspaceId, disabled = false }: FirstTopicPickerProps) {
  const router = useRouter()
  const [result, setResult] = useState<FirstTopicsResult | null>(null)
  const [loading, setLoading] = useState(true)
  const [typed, setTyped] = useState('')

  useEffect(() => {
    if (disabled) return
    let cancelled = false

    void (async () => {
      try {
        const res = await fetch(`/api/clients/${workspaceId}/first-topics`, { method: 'POST' })
        const body = (await res.json().catch(() => null)) as FirstTopicsResult | null
        if (!cancelled) setResult(body ?? { status: 'unavailable' })
      } catch {
        // Silent — the fallback is the text box, which is already on screen.
        if (!cancelled) setResult({ status: 'unavailable' })
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()

    return () => {
      cancelled = true
    }
  }, [workspaceId, disabled])

  const go = useCallback(
    (topic: string) => {
      const trimmed = topic.trim()
      if (!trimmed) return
      router.push(firstPieceTopicHref(workspaceId, trimmed))
    },
    [router, workspaceId],
  )

  const topics: FirstTopicCandidate[] =
    result?.status === 'ok' ? result.topics : []
  const unverified = result?.status === 'ok' && !result.verified

  return (
    <section className="space-y-4 border-t border-editorial-rule pt-6">
      <div className="space-y-1.5">
        <Eyebrow>And write this first</Eyebrow>
        <p className="max-w-prose font-sans text-sm leading-relaxed text-editorial-muted">
          {loading
            ? 'Looking for a story they could run today…'
            : topics.length > 0
              ? unverified
                ? 'We could not check these for sources just now — worth a look before you pick.'
                : 'Each of these already has sources behind it.'
              : quietMessage(result)}
        </p>
      </div>

      {loading ? (
        <p className="flex items-center gap-2 font-sans text-sm text-editorial-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Checking their beat…</span>
        </p>
      ) : null}

      {topics.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-3">
          {topics.map((candidate) => (
            <li key={candidate.topic}>
              <button
                type="button"
                onClick={() => go(candidate.topic)}
                className="flex h-full w-full flex-col gap-2 border border-editorial-rule p-4 text-left transition-colors hover:border-editorial-rust focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-editorial-rust"
              >
                <span className="font-display text-base font-medium leading-snug text-editorial-ink">
                  {candidate.topic}
                </span>
                <span className="font-sans text-[13px] leading-relaxed text-editorial-muted">
                  {candidate.reason}
                </span>
                {candidate.sourceCount > 0 && (
                  <span className="mt-auto font-sans text-[11px] uppercase tracking-[0.14em] text-editorial-muted">
                    {candidate.sourceCount} sources found
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
      )}

      {/* Always present, never only a fallback: the operator may know a better story than we do. */}
      <form
        className="flex flex-wrap items-center gap-3 pt-1"
        onSubmit={(e) => {
          e.preventDefault()
          go(typed)
        }}
      >
        <label htmlFor="first-topic" className="sr-only">
          Or type the story to write first
        </label>
        <input
          id="first-topic"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Or type a story…"
          className="min-w-0 flex-1 border border-editorial-rule bg-card px-3 py-2 font-sans text-sm text-editorial-ink placeholder:text-editorial-muted focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-editorial-rust"
        />
        <Button type="submit" variant="outline" disabled={!typed.trim()}>
          Write it
        </Button>
      </form>
    </section>
  )
}

/** What to say when there is nothing to offer. Honest, specific, never an apology twice. */
function quietMessage(result: FirstTopicsResult | null): string {
  switch (result?.status) {
    case 'no_topics_covered':
      return 'The interview did not capture what they write about, so pick the first story yourself.'
    case 'beat_is_quiet':
      // NOT "we found nothing" — we looked at their beat and their beat is quiet. And we did not
      // widen the search to fill the space (R15 / ENG-176).
      return 'Nothing is running on their beat today. Pick a story yourself.'
    default:
      return 'We could not suggest a story just now. Type one and we will write it.'
  }
}
