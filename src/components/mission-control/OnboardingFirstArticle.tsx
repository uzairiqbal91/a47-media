'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowRight, Loader2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { GuideRenderer } from '@/components/handbook/GuideRenderer'
import {
  CHAPTER_BODY_CLASS,
  ChapterHeader,
  Eyebrow,
} from '@/components/mission-control/journey-chrome'
import type { FirstTopicCandidate, FirstTopicsResult } from '@/lib/clients/first-topics'

/**
 * ENG-477 screen 7 — pick a story, go live, and read the first article.
 *
 * ─── One button, because the gate says so ───
 *
 * Andre's flow ends: generate, then Go Live. Nothing can be generated for a workspace that has not
 * gone live — the O6 gate forbids it, fails closed, and widening it was rejected earlier in this
 * ticket. So the two are one action on his choice: **"Go live and write it."** The operator still
 * ends on the article, and the gate is untouched.
 *
 * ─── The turn is the ORDINARY chat turn ───
 *
 * The instruction goes down `/api/agent/{id}/chat` — the same transport the workspace uses, so the
 * first article is written by exactly the path every later article takes, and is held to the same
 * source and voice rules. Not `runWorkspaceAgentTurn`: that one strips `reframe_as_opinion` (the
 * tool for a topic with no verifiable sources) and instructs the model not to ask questions, which
 * is right for a 3am cron and wrong for a screen with a person in front of it.
 *
 * The stream is read to completion rather than abandoned. The turn is durable either way, but
 * holding it is what tells this screen when to go and look for the article.
 *
 * ─── No free-text topic ───
 *
 * Andre: *"Don't give them the option to write down a topic. They will simply select one of those
 * topics with sources already there."* Every topic offered has been checked against a real search,
 * so the operator cannot pick something the writer will then fail to source in front of the client.
 */

export interface OnboardingFirstArticleProps {
  workspaceId: string
  workspaceName: string
  live: boolean
}

interface FirstArticle {
  title: string | null
  body: string | null
  sources: string[]
}

type Phase = 'choosing' | 'working' | 'done' | 'failed'

/** How often to look for the finished article once the turn has ended. */
const POLL_MS = 4_000
/** How long to keep looking before saying so. The turn itself is capped well below this. */
const POLL_CEILING_MS = 180_000

export function OnboardingFirstArticle({
  workspaceId,
  workspaceName,
  live,
}: OnboardingFirstArticleProps) {
  const [topics, setTopics] = useState<FirstTopicsResult | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [phase, setPhase] = useState<Phase>('choosing')
  const [article, setArticle] = useState<FirstArticle | null>(null)
  const [error, setError] = useState<string | null>(null)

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

  const run = useCallback(async () => {
    if (!selected) return
    setPhase('working')
    setError(null)

    try {
      // 1 — take them live. Idempotent: a second click on an already-live workspace is fine.
      const openRes = await fetch(`/api/clients/${workspaceId}/go-live-and-write`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: selected }),
      })
      const openBody = (await openRes.json().catch(() => ({}))) as {
        ok?: boolean
        instruction?: string
        error?: string
      }
      if (!openRes.ok || !openBody.instruction) {
        setError(openBody.error ?? 'Could not open the workspace.')
        setPhase('failed')
        return
      }

      // 2 — the ordinary chat turn. Read to completion so we know when to go looking.
      const chat = await fetch(`/api/agent/${workspaceId}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: openBody.instruction,
          clientRequestId: crypto.randomUUID(),
        }),
      })
      if (chat.body) {
        const reader = chat.body.getReader()
        // Draining, not parsing. The article is read from the database afterwards — this loop only
        // needs to know the turn has ended.
        while (true) {
          const { done } = await reader.read()
          if (done) break
        }
      }

      // 3 — the article the turn produced.
      const found = await pollForArticle(workspaceId)
      if (found) {
        setArticle(found)
        setPhase('done')
      } else {
        // The workspace IS live and the turn may still be finishing. Never presented as a failed
        // onboarding: apply has already happened, so this is a retry on a live workspace (R14).
        setError('The article is taking longer than expected. It will appear in their workspace.')
        setPhase('failed')
      }
    } catch {
      setError('Something went wrong while writing it. Their workspace is open — try again there.')
      setPhase('failed')
    }
  }, [workspaceId, selected])

  const candidates: FirstTopicCandidate[] = topics?.status === 'ok' ? topics.topics : []

  if (phase === 'done' && article) {
    return (
      <div className={CHAPTER_BODY_CLASS}>
        <ChapterHeader
          kicker="Their first article"
          title={article.title ?? 'Their first article.'}
          lede={`Written in ${workspaceName}'s voice, from their own beat.`}
        />

        <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_16rem] lg:gap-12">
          <div className="max-w-prose" data-testid="first-article-body">
            {article.body ? <GuideRenderer markdown={article.body} /> : null}
          </div>

          <aside className="h-fit border-t-2 border-editorial-rust pt-5">
            <Eyebrow>Sources</Eyebrow>
            <ul className="mt-4 space-y-2">
              {article.sources.map((s, i) => (
                <li key={s} className="flex gap-2.5 font-sans text-[13px] text-editorial-ink">
                  <span className="font-semibold text-editorial-rust">{i + 1}</span>
                  <span className="break-all">{s}</span>
                </li>
              ))}
            </ul>
          </aside>
        </div>

        <div className="border-t border-editorial-rule pt-6">
          <p className="mb-4 font-display text-xl font-medium text-editorial-ink">
            {workspaceName} is live.
          </p>
          <Button asChild size="lg" className="gap-2">
            <Link href={`/w/${workspaceId}`}>
              Open their workspace
              <ArrowRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className={CHAPTER_BODY_CLASS}>
      <ChapterHeader
        kicker="Their first article"
        title={`What should ${workspaceName} publish first?`}
        lede="Each of these already has sources behind it. Pick one — it takes them live and writes it."
      />

      {topics === null && (
        <p className="flex items-center gap-2.5 font-sans text-sm text-editorial-muted">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <span>Looking for a story they could run today…</span>
        </p>
      )}

      {topics !== null && candidates.length === 0 && (
        <p className="max-w-prose font-sans text-sm text-editorial-muted">
          {quietMessage(topics)}
        </p>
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
                  disabled={phase === 'working'}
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
                  {candidate.sourceCount > 0 && (
                    <span className="mt-auto font-sans text-[11px] uppercase tracking-[0.14em] text-editorial-muted">
                      {candidate.sourceCount} sources found
                    </span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      )}

      <div className="border-t border-editorial-rule pt-6">
        <Button
          onClick={() => void run()}
          disabled={!selected || phase === 'working'}
          size="lg"
          className="gap-2"
        >
          {phase === 'working' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {phase === 'working'
            ? 'Writing it…'
            : live
              ? 'Write it'
              : 'Go live and write it'}
        </Button>

        {phase === 'working' && (
          <p className="mt-3 font-sans text-sm text-editorial-muted" aria-live="polite">
            {workspaceName} is open. Researching the story and writing it — about two minutes.
          </p>
        )}

        {phase === 'failed' && error && (
          <div className="mt-4 space-y-3">
            <p className="max-w-prose font-sans text-sm text-editorial-ink">{error}</p>
            {/* The workspace is live either way. A failed article is never a stuck onboarding. */}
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

/** Look for the article the turn produced. Returns null once the ceiling is reached. */
async function pollForArticle(workspaceId: string): Promise<FirstArticle | null> {
  const until = Date.now() + POLL_CEILING_MS

  while (Date.now() < until) {
    try {
      const res = await fetch(`/api/clients/${workspaceId}/first-article`)
      if (res.ok) {
        const body = (await res.json()) as { article?: FirstArticle | null }
        if (body.article?.body) return body.article
      }
    } catch {
      // A dropped poll is not news; the next tick retries.
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS))
  }

  return null
}

/** What to say when there is nothing to offer. Honest, specific, never an apology twice. */
function quietMessage(result: FirstTopicsResult): string {
  switch (result.status) {
    case 'no_topics_covered':
      return 'The interview did not capture what they write about, so we cannot suggest a first story. Open their workspace and ask for one there.'
    case 'beat_is_quiet':
      // NOT "we found nothing" — we looked at their beat, and their beat is quiet. And we did not
      // widen the search to fill the space (ENG-176).
      return 'Nothing is running on their beat today. Open their workspace and pick a story there.'
    default:
      return 'We could not suggest a story just now. Open their workspace and ask for one there.'
  }
}
