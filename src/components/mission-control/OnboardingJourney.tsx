import type { ReactNode } from 'react'

import type { ChapterView } from '@/lib/clients/onboarding-chapter'

/**
 * ENG-477 U1 (R1, R18, R19; KD11, KD13) — the frame onboarding is read inside.
 *
 * ─── Why this exists at all ───
 *
 * Onboarding is the only surface in this product an outside customer looks at: it is run on a
 * screen-share with the client watching (KD1). Every other product screen is drawn in the dense
 * operator register — `text-sm` bodies, `text-xs` captions — which is right for someone at their
 * own desk and wrong for something a customer is being shown. `DESIGN.md` §4.3 already defines the
 * editorial register for exactly this, so nothing new is invented here; it is applied.
 *
 * ─── The rail can light TWO segments (KD13) ───
 *
 * It takes `ChapterView[]` and renders whatever states it is handed — it does not compute a
 * "current step", because there is not always one. Read and Interview are concurrently active for
 * most of a session, and that is the correct, normal state rather than an error to hide.
 *
 * A row of dashes, not a bar: a bar can only be in one place, and this flow genuinely is in two.
 *
 * ─── Accessibility (R18, R19) ───
 *
 * Every state carries a text label, never colour alone — the visible chapter name plus an
 * `aria-current` and a visually-hidden state word, so the rail reads the same to a screen reader as
 * it does on screen. There is no animation here at all: chapter transitions are the page's job, and
 * a rail that moved while two chapters were live would be lying about which one to look at.
 */

export interface OnboardingJourneyProps {
  chapters: ChapterView[]
  /** The client's name. The rail is read by that client, so it is named rather than "workspace". */
  workspaceName: string
  children: ReactNode
}

/** What each state is called out loud. Text, never colour alone (R18). */
const STATE_WORD: Record<ChapterView['state'], string> = {
  done: 'done',
  active: 'in progress',
  pending: 'not started',
}

export function OnboardingJourney({ chapters, workspaceName, children }: OnboardingJourneyProps) {
  return (
    <div className="min-h-full bg-editorial-bg">
      {/*
        No masthead. It said "A47 Media — ONBOARDING — TORCHLIGHT AI" above the rail, and every
        word of it was already known to both people looking at the screen: the operator knows which
        product they are in, and the client knows their own name. It cost a full row of height at
        the top of every chapter to tell nobody anything.

        The rail stays, because it is the one thing here that carries information — where you are,
        and what is left.
      */}
      <header className="border-t-[3px] border-editorial-rust bg-editorial-bg">
        <div className="mx-auto w-full max-w-5xl px-6">
          <nav aria-label={`Onboarding progress — ${workspaceName}`} className="py-5">
            <ol className="flex flex-wrap gap-x-7 gap-y-3">
              {chapters.map((chapter) => (
                <li key={chapter.id} className="flex flex-col gap-1.5">
                  <span
                    aria-hidden="true"
                    className={`block h-[3px] w-14 rounded-sm ${
                      chapter.state === 'pending' ? 'bg-editorial-rule' : 'bg-editorial-rust'
                    } ${chapter.state === 'active' ? 'opacity-100' : ''} ${
                      chapter.state === 'done' ? 'opacity-45' : ''
                    }`}
                  />
                  <span
                    // `aria-current="step"` on every active chapter, deliberately: there can be two,
                    // and naming only one of them would hide the other from a screen reader exactly
                    // as a single-index rail would hide it on screen.
                    aria-current={chapter.state === 'active' ? 'step' : undefined}
                    className={`font-sans text-[11px] font-semibold uppercase tracking-[0.16em] ${
                      chapter.state === 'pending'
                        ? 'text-editorial-muted'
                        : 'text-editorial-ink'
                    }`}
                  >
                    {chapter.label}
                    <span className="sr-only"> — {STATE_WORD[chapter.state]}</span>
                  </span>
                </li>
              ))}
            </ol>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-5xl px-6 pb-16 pt-8">{children}</main>
    </div>
  )
}
