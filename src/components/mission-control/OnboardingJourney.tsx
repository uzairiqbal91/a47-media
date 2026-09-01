import type { ReactNode } from 'react'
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
 * ─── One step per screen, and the rail can still light TWO ───
 *
 * Andre asked for a step-by-step flow rather than one long page. That is what the Next control
 * below gives. But the rail keeps showing every chapter's own state, because progress and position
 * are different facts: the READ can be running while you work on the INTERVIEW, and a rail that
 * only showed "where you are" would hide that the machine is still busy behind you.
 *
 * So a chapter can be *shown* while others are *active*, and the rail marks both — the current one
 * by weight and `aria-current`, the active ones by colour and their state word.
 *
 * ─── Navigation never blocks (KD13) ───
 *
 * `nextChapter` skips anything still `pending`, which is what lets an operator leave the read
 * running and move on immediately — the behaviour Andre chose. Nothing here waits for a machine
 * that the data says nobody is waiting on.
 *
 * A `pending` chapter is not a link. Its inputs do not exist yet, so opening it would render an
 * empty state that reads as a fault rather than as a step that has not started.
 *
 * ─── Accessibility (R18, R19) ───
 *
 * Every state carries a text label, never colour alone — a visually-hidden state word on each rail
 * entry, so the rail reads the same to a screen reader as it does on screen. No animation: the rail
 * must not move while two chapters are live.
 */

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

  return (
    <div className="min-h-full bg-editorial-bg">
      {/*
        No masthead. It said "A47 Media — ONBOARDING — {CLIENT}" above the rail, and every word was
        already known to both people looking at the screen. The rail stays, because it is the one
        thing here carrying information — where you are, and what is left.
      */}
      <header className="border-t-[3px] border-editorial-rust bg-editorial-bg">
        <div className="mx-auto w-full max-w-5xl px-6">
          <nav aria-label={`Onboarding progress — ${workspaceName}`} className="py-5">
            <ol className="flex flex-wrap gap-x-7 gap-y-3">
              {chapters.map((chapter) => {
                const isCurrent = chapter.id === current
                const reachable = chapter.state !== 'pending'
                const label = (
                  <>
                    <span
                      aria-hidden="true"
                      className={`mb-1.5 block h-[3px] w-14 rounded-sm ${
                        chapter.state === 'pending'
                          ? 'bg-editorial-rule'
                          : chapter.state === 'done'
                            ? 'bg-editorial-rust/40'
                            : 'bg-editorial-rust'
                      }`}
                    />
                    <span
                      className={`font-sans text-[11px] uppercase tracking-[0.16em] ${
                        isCurrent
                          ? 'font-bold text-editorial-ink'
                          : reachable
                            ? 'font-semibold text-editorial-ink/70'
                            : 'font-semibold text-editorial-muted'
                      }`}
                    >
                      {chapter.label}
                      <span className="sr-only"> — {STATE_WORD[chapter.state]}</span>
                    </span>
                  </>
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

      {(back || (next && !hideNext)) && (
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
  )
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
