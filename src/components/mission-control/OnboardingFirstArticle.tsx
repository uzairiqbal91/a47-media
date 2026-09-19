'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { ArrowRight, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  CHAPTER_BODY_CLASS,
  ChapterHeader,
} from '@/components/mission-control/journey-chrome'
import { firstPieceTopicHref } from '@/components/workspace/first-piece-param'
import type { FirstTopicCandidate, FirstTopicsResult } from '@/lib/clients/first-topics'

/**
 * ENG-477 screen 7 — pick a story, go live, and hand the client to their own workspace.
 *
 * ─── The click ENDS onboarding rather than continuing it ───
 *
 * Andre, seventh run-through: *"as soon as the user clicks 'go live', it should link out directly
 * to the client's workspace chat. The prompt for the first content already input on the chat and
 * the research is happening. This way the client can see in action where and how the content is
 * actually created."*
 *
 * That reverses what this screen used to do. It ran the turn itself — go live, open a chat stream,
 * read it to completion, poll for the article, render it here — and the client watched a progress
 * list on a staff onboarding page. Everything they were being shown was a reconstruction of work
 * happening somewhere they had never seen.
 *
 * Now the button does two things and stops: takes the workspace live, then navigates to
 * `/w/{id}?prompt=first-piece&topic=…`. The workspace's own chat picks that up (`useFirstPiece`),
 * sends the brief as a visible message and streams the research and the writing in the product the
 * client will actually use. The demo IS the product, which is the whole point.
 *
 * ─── What this deletes, and why that is the good part ───
 *
 * The stream reader, the stage checklist, the article poll, the five-minute deadline and the
 * navigation lock are all gone. Every one of them existed to make a two-minute wait bearable on a
 * screen that should not have been waiting: the workspace chat already shows tool calls, progress
 * and the finished article, because that is its job for every article after this one.
 *
 * ─── No free-text topic ───
 *
 * Andre: *"Don't give them the option to write down a topic. They will simply select one of those
 * topics with sources already there."* Every topic offered has been checked against a real search,
 * so the operator cannot pick something the writer will then fail to source in front of the client.
 *
 * ─── Go-live still happens HERE, before the navigation ───
 *
 * Not in the workspace, and not as a side effect of the chat turn. The O6 gate forbids driving a
 * workspace that has not gone live, so arriving in the chat of a locked workspace would produce a
 * refusal instead of an article. The POST is awaited and its failure keeps the operator on this
 * screen with something to act on — the one thing worth waiting for here.
 */

export interface OnboardingFirstArticleProps {
  workspaceId: string
  workspaceName: string
  live: boolean
}

type Phase = 'choosing' | 'opening' | 'failed'

export function OnboardingFirstArticle({
  workspaceId,
  workspaceName,
  live,
}: OnboardingFirstArticleProps) {
  const router = useRouter()
  const [topics, setTopics] = useState<FirstTopicsResult | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>('choosing')
  const [error, setError] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const res = await fetch(`/api/clients/${workspaceId}/first-topics`, { method: 'POST' })
        const body = (await res.json().catch(() => null)) as FirstTopicsResult | null
        if (!cancelled) setTopics(body ?? { status: 'unavailable' })
      } catch {
        if (!cancelled) setTopics({ status: 'unavailable' })
      }
    })()
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  /** An in-flight go-live must not outlive the screen. */
  useEffect(() => () => abortRef.current?.abort(), [])

  const goLiveAndHandOff = useCallback(async () => {
    if (!selected) return
    setPhase('opening')
    setError(null)

    const abort = new AbortController()
    abortRef.current = abort

    try {
      // Take them live. Idempotent: a second click on an already-live workspace is fine, which is
      // what makes a retry after a failed navigation safe.
      const res = await fetch(`/api/clients/${workspaceId}/go-live-and-write`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: selected }),
        signal: abort.signal,
      })
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string }

      if (!res.ok) {
        setError(body.error ?? 'Could not open their workspace.')
        setPhase('failed')
        return
      }

      /**
       * The instruction is NOT carried through the URL — only the topic is.
       *
       * The route composes the brief server-side so a caller cannot choose what the agent is asked,
       * and `useFirstPiece` composes the identical text from the same pure function at the other
       * end. Putting the composed instruction in a query string would make it editable by anyone
       * who can read the address bar, on the one turn that sets a client's first impression.
       */
      router.push(firstPieceTopicHref(workspaceId, selected))
    } catch (err) {
      if ((err as Error)?.name === 'AbortError') return
      setError('Could not open their workspace. Try again in a moment.')
      setPhase('failed')
    }
  }, [workspaceId, selected, router])

  const candidates: FirstTopicCandidate[] = topics?.status === 'ok' ? topics.topics : []
  /**
   * Whether the search ANSWERED for these topics, or could not be reached.
   *
   * `suggestFirstTopics` offers the angles unverified when a check was unavailable rather than
   * claiming the beat is quiet — so `verified` is the difference between "we looked" and "we could
   * not look", and the card has to say which.
   */
  const verified = topics?.status === 'ok' ? topics.verified : false
  const opening = phase === 'opening'

  return (
    <div className={CHAPTER_BODY_CLASS}>
      <ChapterHeader
        kicker="Their first article"
        title={`What should ${workspaceName} publish first?`}
        lede="Each of these already has sources behind it. Pick one — it takes them live and writes it in their own workspace, where you can both watch it happen."
      />

      {topics === null && (
        <p className="flex items-center gap-2.5 font-sans text-sm text-editorial-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Looking for a story they could run today…</span>
        </p>
      )}

      {topics !== null && candidates.length === 0 && (
        <p className="max-w-prose font-sans text-sm text-editorial-muted">{quietMessage(topics)}</p>
      )}

      {candidates.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-3">
          {candidates.map((candidate) => {
            const isSelected = selected === candidate.topic
            return (
              <li key={candidate.topic}>
                <button
                  type="button"
                  aria-pressed={isSelected}
                  disabled={opening}
                  onClick={() => setSelected(candidate.topic)}
                  className={`flex h-full w-full flex-col gap-2 border p-4 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-editorial-rust ${
                    isSelected
                      ? 'border-2 border-editorial-rust'
                      : 'border-editorial-rule hover:border-editorial-rust'
                  }`}
                >
                  <span className="font-display text-base font-medium leading-snug text-editorial-ink">
                    {candidate.topic}
                  </span>
                  <span className="font-sans text-[13px] leading-relaxed text-editorial-muted">
                    {candidate.reason}
                  </span>
                  {/*
                    ENG-477 → ENG-513 — what this number IS, said on the card.

                    It read "{n} sources found" from a ranking search with no date filter and no
                    quality floor, and on the production run (2026-09-02) a topic advertising 8
                    was refused by the writer at 1, seconds after go-live, with the client
                    watching. ENG-513 (Andre, 2026-09-18) converged the two: the check now runs
                    the writer's own search (`first-topics.ts`, `searchAsTheWriterWould`) and
                    counts independent sites, so this is the number the writer will find — an
                    upper bound, since the writer still fetches and verifies each page.
                  */}
                  <span className="mt-auto flex flex-col gap-0.5">
                    {candidate.sourceCount > 0 && (
                      <span className="font-sans text-[11px] uppercase tracking-[0.14em] text-editorial-muted">
                        {candidate.sourceCount} independent {candidate.sourceCount === 1 ? 'source' : 'sources'}
                      </span>
                    )}
                    <span className="font-sans text-[12px] leading-snug text-editorial-muted">
                      {verified
                        ? 'Counted the way the writer counts; each page is still verified when we write it.'
                        : 'Not checked yet — sourcing is checked when we write it.'}
                    </span>
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <div className="border-t border-editorial-rule pt-6">
        <Button
          onClick={() => void goLiveAndHandOff()}
          disabled={!selected || opening}
          size="lg"
          className="gap-2"
        >
          {opening && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {opening ? 'Opening their workspace…' : live ? 'Write it' : 'Go live and write it'}
        </Button>

        <p className="mt-3 max-w-prose font-sans text-sm text-editorial-muted">
          {opening
            ? `Taking ${workspaceName} live, then opening their workspace.`
            : `This opens ${workspaceName} for good and takes you both into their workspace, where the brief is sent and the article is researched and written in front of you.`}
        </p>

        {phase === 'failed' && error && (
          <div className="mt-4 space-y-3" role="alert">
            <p className="max-w-prose font-sans text-sm text-editorial-ink">{error}</p>
            {/*
              The workspace link is offered on failure too. Go-live is idempotent and may well have
              landed before whatever failed — leaving an operator with only a button that just
              failed is the dead end this ticket keeps finding.
            */}
            <Button asChild variant="outline" className="gap-2">
              <Link href={`/w/${workspaceId}`}>
                Open their workspace
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}

/** What to say when there is nothing to offer. Honest, specific, never an apology twice. */
function quietMessage(result: FirstTopicsResult): string {
  switch (result.status) {
    case 'no_topics_covered':
      return 'The interview did not capture what they write about, so we cannot suggest a first story. Open their workspace and ask for one there.'
    case 'beat_is_quiet':
      // Says what was MEASURED, not what the writer can do: every angle was run through the writer's
      // search at every window it would try (ENG-513) and none reached the client's minimum of
      // independent outlets. The writer, asked directly, may still find a way (a second provider, a
      // single outlet); the operator can ask it. And we did not widen the QUESTION to fill the space
      // (ENG-176).
      return 'None of the angles we tried had enough independent coverage in the writer\'s search. Open their workspace and pick a story there.'
    default:
      return 'We could not suggest a story just now. Open their workspace and ask for one there.'
  }
}
