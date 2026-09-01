'use client'

import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { ArrowLeft, ArrowRight } from 'lucide-react'

import type { ChapterView, OnboardingChapterId } from '@/lib/clients/onboarding-chapter'
import { chapterHref, nextChapter, previousChapter } from '@/lib/clients/onboarding-step-param'

/**
 * ENG-477 — the frame onboarding is read inside: one chapter per screen.
 *
 * ─── Why this exists at all ───
 *
 * Onboarding is the only surface in this product an outside customer looks at: it is run on a
 * screen-share with the client watching (KD1). Every other product screen is drawn in the dense
 * operator register — `text-sm` bodies, `text-xs` captions — which is right for someone at their own
 * desk and wrong for something a customer is being shown. `DESIGN.md` §4.3 already defines the
 * editorial register for exactly this, so nothing new is invented here; it is applied.
 *
 * ─── ONE bar, filling in sequence ───
 *
 * Andre, fourth run-through: *"I want to adjust this tracker that we have at the top... All these
 * things here need to follow in sequence, and a little red bar on the top should follow in sequence
 * as well."*
 *
 * It used to be seven separate dashes, each coloured by its own chapter's state — which read as
 * seven independent lights rather than as one journey, and, because a later chapter can open while
 * an earlier one is still working, they did not even light left-to-right. Now there is a single
 * track with a single fill, and it only ever moves forward.
 *
 * The fill is honest about half-finished work: it reaches the END of the current screen's segment
 * when that screen's own work is done, and the MIDDLE of it while there is still something to do
 * there. So the bar answers both questions a glance asks — how far along, and is this one finished.
 *
 * ─── Navigation never blocks (KD13) ───
 *
 * `nextChapter` skips anything still `pending`. A `pending` chapter is not a link: its inputs do not
 * exist yet, so opening it would render an empty state that reads as a fault rather than as a step
 * that has not started.
 *
 * ─── Why this frame is a CLIENT component ───
 *
 * Only for the lock. Screen 7 writes the client's first article — a two-to-three minute run that
 * cannot be resumed and is not idempotent. Andre, fourth run-through: *"I can still press back...
 * I'm not sure if the article here is being written at all."* Leaving mid-write abandoned a run
 * that kept going, and coming back showed no sign of it.
 *
 * So the screen doing the work can shut the way out, through {@link useJourneyNavLock}. The lock
 * lives here rather than in that screen because Back and the rail live here — a screen cannot
 * disable navigation it does not render. Everything below the lock is still ordinary server work:
 * `children` is server-rendered and passed straight through.
 *
 * ─── Accessibility (R18, R19) ───
 *
 * The bar is decoration — `aria-hidden`, with the same facts carried in text: a visually-hidden
 * "step N of 7" on the current chapter and a state word on every entry, so the rail reads the same
 * to a screen reader as it does on screen. No animation on the labels; the fill's width transition
 * is the only movement, and it is dropped under `prefers-reduced-motion`.
 *
 * A locked rail is `inert`, not merely dimmed: the mouse, the keyboard and a screen reader all lose
 * the links at once, so there is no path out that the screen has not accounted for.
 */

interface JourneyNavLock {
  locked: boolean
  setLocked: (locked: boolean) => void
}

const JourneyNavLockContext = createContext<JourneyNavLock>({
  // Outside a journey — a screen mounted on its own, or in a test — locking is a no-op rather than
  // a crash. The screen still renders; it simply has no navigation to shut.
  locked: false,
  setLocked: () => {},
})

/**
 * Shut the way out of the current screen while it is doing something that must not be interrupted.
 *
 * Used by screen 7 for the duration of the first-article write. Call `setLocked(false)` in the same
 * component's cleanup — a lock nobody lifts is a page nobody can leave.
 */
export function useJourneyNavLock(): JourneyNavLock {
  return useContext(JourneyNavLockContext)
}

export interface OnboardingJourneyProps {
  chapters: ChapterView[]
  current: OnboardingChapterId
  /** The client's name. Used for the progress label, which a screen reader reads aloud. */
  workspaceName: string
  /**
   * Hides Next on a chapter that owns its own forward action — the brief has a Submit, the verdict
   * has "Looks right — apply". Two competing ways forward on one screen is how an operator ends up
   * clicking the one that does less.
   */
  hideNext?: boolean
  children: ReactNode
}

/** What each state is called out loud. Text, never colour alone (R18). */
const STATE_WORD: Record<ChapterView['state'], string> = {
  done: 'done',
  active: 'in progress',
  pending: 'not started',
}

export function OnboardingJourney({
  chapters,
  current,
  workspaceName,
  hideNext = false,
  children,
}: OnboardingJourneyProps) {
  const next = nextChapter(chapters, current)
  const back = previousChapter(chapters, current)
  const [locked, setLocked] = useState(false)
  const lock = useMemo(() => ({ locked, setLocked }), [locked])

  return (
    <JourneyNavLockContext.Provider value={lock}>
    <div className="min-h-full bg-editorial-bg">
      {/*
        No masthead. It said "A47 Media — ONBOARDING — {CLIENT}" above the rail, and every word was
        already known to both people looking at the screen. The rail stays, because it is the one
        thing here carrying information — where you are, and what is left.
      */}
      <header className="border-t-[3px] border-editorial-rust bg-editorial-bg">
        <div className="mx-auto w-full max-w-5xl px-6">
          <nav aria-label={`Onboarding progress — ${workspaceName}`} className="py-5">
            {/* The bar. One track, one fill, and it only ever moves forward. */}
            <div
              aria-hidden="true"
              className="h-[3px] w-full rounded-sm bg-editorial-rule"
              data-testid="journey-track"
            >
              <div
                className="h-full rounded-sm bg-editorial-rust transition-[width] duration-500 ease-out motion-reduce:transition-none"
                style={{ width: `${fillPercent(chapters, current)}%` }}
                data-testid="journey-fill"
              />
            </div>

            <ol
              className={`mt-3 grid grid-cols-4 gap-x-4 gap-y-2 sm:grid-cols-7 ${
                locked ? 'opacity-50' : ''
              }`}
              inert={locked || undefined}
            >
              {chapters.map((chapter, index) => {
                const isCurrent = chapter.id === current
                const reachable = chapter.state !== 'pending'
                const label = (
                  <span
                    className={`font-sans text-[11px] uppercase leading-tight tracking-[0.14em] ${
                      isCurrent
                        ? 'font-bold text-editorial-ink'
                        : reachable
                          ? 'font-semibold text-editorial-ink/70'
                          : 'font-semibold text-editorial-muted'
                    }`}
                  >
                    {chapter.label}
                    <span className="sr-only">
                      {' '}
                      — step {index + 1} of {chapters.length}, {STATE_WORD[chapter.state]}
                    </span>
                  </span>
                )

                return (
                  <li key={chapter.id}>
                    {reachable ? (
                      <Link
                        href={chapterHref(chapter.id)}
                        aria-current={isCurrent ? 'step' : undefined}
                        className="block rounded-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-editorial-rust"
                      >
                        {label}
                      </Link>
                    ) : (
                      <span className="block cursor-default">{label}</span>
                    )}
                  </li>
                )
              })}
            </ol>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl px-6 pb-16 pt-8">{children}</main>

      {(back || (next && !hideNext)) && !locked && (
        <footer className="mx-auto w-full max-w-5xl px-6 pb-16">
          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-editorial-rule pt-6">
            {back ? (
              <Link
                href={chapterHref(back)}
                className="inline-flex items-center gap-2 font-sans text-sm text-editorial-muted hover:text-editorial-ink"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                Back
              </Link>
            ) : (
              <span />
            )}

            {next && !hideNext ? (
              <Link
                href={chapterHref(next)}
                className="inline-flex items-center gap-2 bg-editorial-rust px-5 py-2.5 font-sans text-sm font-semibold text-white hover:bg-editorial-rust-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-editorial-rust"
              >
                {nextLabel(chapters, next)}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
            ) : null}
          </div>
        </footer>
      )}
    </div>
    </JourneyNavLockContext.Provider>
  )
}

/**
 * How far along the bar has filled, as a percentage of its width.
 *
 * The end of the current screen's segment once that screen's work is finished; the middle of it
 * while something there is still owing. A chapter the derivation cannot place at all leaves the bar
 * empty rather than guessing — an unknown position is not progress.
 */
function fillPercent(chapters: ChapterView[], current: OnboardingChapterId): number {
  const index = chapters.findIndex((c) => c.id === current)
  if (index < 0 || chapters.length === 0) return 0
  const segment = 100 / chapters.length
  const finished = chapters[index].canAdvance
  return Math.round((index + (finished ? 1 : 0.5)) * segment)
}

/**
 * What Next says.
 *
 * Named rather than generic, because moving on while the machine is still working is the thing an
 * operator will hesitate over — "Next" leaves them wondering whether they are abandoning the read.
 * Naming the destination answers it before they ask.
 */
function nextLabel(chapters: ChapterView[], next: OnboardingChapterId): string {
  const chapter = chapters.find((c) => c.id === next)
  return chapter ? `Go to ${chapter.label.toLowerCase()}` : 'Next'
}
