import {
  ONBOARDING_CHAPTERS,
  type ChapterView,
  type OnboardingChapterId,
} from './onboarding-chapter'

/**
 * ENG-477 — which screen is on show, and when Next is allowed to work.
 *
 * ─── Why the URL ───
 *
 * The board fires a `router.refresh()` whenever a step finishes. Held in component state, "which
 * screen" would be thrown away on every one of those, snapping the operator back mid-task. In the
 * URL it survives that, plus a refresh, browser back, and a link sent to a colleague.
 *
 * ─── Next respects the gate, and the gate belongs to the chapter ───
 *
 * `deriveChapters` answers both "can this be opened" (`state`) and "is its work finished"
 * (`canAdvance`). This module only routes. It never re-derives a gate of its own — two places
 * deciding whether a screen may be left is how they end up disagreeing, and the disagreement would
 * show up as a Next that works on one render and not the next.
 */

export const ONBOARDING_STEP_PARAM = 'step'

/** The screen to show: the requested one if it can be opened, else the furthest one that can. */
export function resolveCurrentChapter(
  chapters: ChapterView[],
  requested: string | string[] | undefined,
): OnboardingChapterId {
  const asked = typeof requested === 'string' ? requested : undefined

  if (asked && isChapterId(asked)) {
    const match = chapters.find((c) => c.id === asked)
    // `pending` is refused. Its inputs do not exist, so it would render an empty state that reads
    // as a fault rather than as a step that has not started.
    if (match && match.state !== 'pending') return asked
  }

  return defaultChapter(chapters)
}

/**
 * Where to land when the URL names no screen — the FIRST landing, and only that.
 *
 * ─── Why the page pins this into the URL immediately ───
 *
 * ENG-477, third run-through: *"the page automatically advances to the next screen... I should only
 * advance to screen number three once I click next on screen number two."*
 *
 * The cause was this function plus polling. Screen 2 refreshes itself while the read runs; the
 * moment the read settled, screen 2 became `done`, screen 3 became openable, and the next refresh
 * — with no `step` in the URL — recomputed "furthest openable" and moved the operator on. The
 * screen advanced because the WORK finished, which is exactly the decision the operator was
 * supposed to make.
 *
 * So the page redirects to an explicit `?step=` on first landing, and every refresh after that
 * preserves it. This function then answers one question, once: where does a link with no step go?
 *
 * Furthest openable, because everything behind it is finished and dropping someone back to the
 * start after a reload is the opposite failure.
 */
export function defaultChapter(chapters: ChapterView[]): OnboardingChapterId {
  const openable = chapters.filter((c) => c.state !== 'pending')
  if (openable.length === 0) return ONBOARDING_CHAPTERS[0]
  return openable[openable.length - 1].id
}

/**
 * The screen after this one, or null — what Next points at.
 *
 * Returns null when the CURRENT screen's work is unfinished. That is the whole gate: Next is not
 * merely disabled-looking, it has nowhere to point, so there is no path forward to find by other
 * means. `blockedReason` on the same chapter says why, in the operator's language.
 */
export function nextChapter(
  chapters: ChapterView[],
  current: OnboardingChapterId,
): OnboardingChapterId | null {
  const here = chapters.find((c) => c.id === current)
  if (!here || !here.canAdvance) return null

  const index = ONBOARDING_CHAPTERS.indexOf(current)
  const after = ONBOARDING_CHAPTERS[index + 1]
  if (!after) return null

  const candidate = chapters.find((c) => c.id === after)
  // The flow is strictly sequential: no skipping over a screen whose inputs are missing. If the
  // next one is not open yet, the answer is "not yet", not "skip it".
  return candidate && candidate.state !== 'pending' ? candidate.id : null
}

/** Why Next is unavailable here, or null. Read straight off the chapter — never recomputed. */
export function nextBlockedReason(
  chapters: ChapterView[],
  current: OnboardingChapterId,
): string | null {
  return chapters.find((c) => c.id === current)?.blockedReason ?? null
}

/** The screen before this one, or null. Always available — going back is never gated. */
export function previousChapter(
  chapters: ChapterView[],
  current: OnboardingChapterId,
): OnboardingChapterId | null {
  const index = ONBOARDING_CHAPTERS.indexOf(current)
  for (let i = index - 1; i >= 0; i -= 1) {
    const candidate = chapters.find((c) => c.id === ONBOARDING_CHAPTERS[i])
    if (candidate && candidate.state !== 'pending') return candidate.id
  }
  return null
}

/** The address of one screen on the onboarding route. */
export function chapterHref(chapter: OnboardingChapterId): string {
  return `?${ONBOARDING_STEP_PARAM}=${chapter}`
}

function isChapterId(value: string): value is OnboardingChapterId {
  return (ONBOARDING_CHAPTERS as readonly string[]).includes(value)
}
