import {
  ONBOARDING_CHAPTERS,
  type ChapterView,
  type OnboardingChapterId,
} from './onboarding-chapter'

/**
 * ENG-477 — which chapter is on screen, and how it survives a refresh.
 *
 * ─── Why the URL and not component state ───
 *
 * Andre asked for one step per screen. The moment a flow has screens, "which screen" becomes state
 * — and putting it in a component would mean every `router.refresh()` (the board fires one whenever
 * a step finishes) snapped the operator back to whatever the derivation thought was current. That
 * is worse than the single long page it replaces.
 *
 * In the URL it survives refresh, browser back, and a link pasted to a colleague, and it costs no
 * storage.
 *
 * ─── Derived first, chosen second ───
 *
 * `deriveChapters` still owns what is REACHABLE — that is a fact about the workspace's data. This
 * only decides which reachable chapter is being looked at. A param naming an unreachable chapter is
 * ignored rather than honoured: a stale link must not drop someone onto a screen whose inputs do
 * not exist yet.
 */

export const ONBOARDING_STEP_PARAM = 'step'

/** The chapter to show: the requested one if it is reachable, else the furthest one that is. */
export function resolveCurrentChapter(
  chapters: ChapterView[],
  requested: string | string[] | undefined,
): OnboardingChapterId {
  const asked = typeof requested === 'string' ? requested : undefined

  if (asked && isChapterId(asked)) {
    const match = chapters.find((c) => c.id === asked)
    // `pending` is refused. Its inputs do not exist yet, so the screen would render an empty state
    // that looks like a fault rather than a step that has not started.
    if (match && match.state !== 'pending') return asked
  }

  return defaultChapter(chapters)
}

/**
 * Where to land with no param: the LAST chapter still active, else the last one done.
 *
 * Last-active rather than first-active, deliberately. Read and Interview are concurrently active
 * for most of a session (KD13), and landing on Read every time would put the operator back on the
 * machine's screen each time it finishes a step and the page refreshes — while the work they were
 * actually doing sat one screen forward.
 */
export function defaultChapter(chapters: ChapterView[]): OnboardingChapterId {
  const active = chapters.filter((c) => c.state === 'active')
  if (active.length > 0) return active[active.length - 1].id

  const done = chapters.filter((c) => c.state === 'done')
  if (done.length > 0) return done[done.length - 1].id

  return ONBOARDING_CHAPTERS[0]
}

/** The chapter after this one, or null at the end — what a Next button points at. */
export function nextChapter(
  chapters: ChapterView[],
  current: OnboardingChapterId,
): OnboardingChapterId | null {
  const index = ONBOARDING_CHAPTERS.indexOf(current)
  for (let i = index + 1; i < ONBOARDING_CHAPTERS.length; i += 1) {
    const candidate = chapters.find((c) => c.id === ONBOARDING_CHAPTERS[i])
    // Skips over anything still pending, so Next never lands on a dead screen. Notably this is what
    // lets an operator leave the READ running and move to the interview: the read stays active
    // behind them rather than blocking the step after it.
    if (candidate && candidate.state !== 'pending') return candidate.id
  }
  return null
}

/** The chapter before this one, or null at the start. */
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

/** The address of one chapter on the onboarding route. */
export function chapterHref(chapter: OnboardingChapterId): string {
  return `?${ONBOARDING_STEP_PARAM}=${chapter}`
}

function isChapterId(value: string): value is OnboardingChapterId {
  return (ONBOARDING_CHAPTERS as readonly string[]).includes(value)
}
