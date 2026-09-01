/**
 * ENG-477 (KTD5) — the search param that asks the workspace to write the first article.
 *
 * ─── Why this file exists ───
 *
 * `OnboardingReceipt` shipped a "Write my first piece" button pointing at
 * `/w/{id}?prompt=first-piece`. **Nothing ever read it.** Grepped across `src/` on 2026-09-01, the
 * string `first-piece` appeared exactly once — at the link that emitted it. The workspace page took
 * no `searchParams` at all. Clicking the button landed you in an empty chat with a dangling query
 * string, and had done since the day it shipped.
 *
 * The exit was drawn; the destination was never built. So this follows `open-piece-param.ts`'s
 * precedent: one module owns the spelling, the emitter and the reader both import it, and the
 * mistake becomes impossible to repeat silently — a renamed constant breaks the build instead of
 * quietly breaking the link.
 *
 * **The constant is not the fix.** The fix is that a reader exists and a test proves it. A param
 * with a named constant and no consumer is the same dead link with better spelling, which is
 * exactly what a "reusable helper with zero callers" always is. See
 * `__tests__/first-piece-param-has-a-reader.test.ts`.
 */
export const FIRST_PIECE_PARAM = 'prompt'

/** The value that means "write this client's first article". */
export const FIRST_PIECE_VALUE = 'first-piece'

/** The workspace, asked to write the first article. */
export function firstPieceHref(workspaceId: string): string {
  return `/w/${encodeURIComponent(workspaceId)}?${FIRST_PIECE_PARAM}=${FIRST_PIECE_VALUE}`
}

/**
 * Whether a resolved search param is the first-article request.
 *
 * Strict equality against the single string, so an array (`?prompt=a&prompt=b`) or any other value
 * fails closed — no first-article turn rather than a wrong one. The same fail-closed reading the
 * onboarding page already applies to its `?locked=` param.
 */
export function isFirstPieceRequest(value: string | string[] | undefined): boolean {
  return value === FIRST_PIECE_VALUE
}

/** The chosen story rides alongside the intent, so the workspace knows what to write about. */
export const FIRST_PIECE_TOPIC_PARAM = 'topic'

/** The workspace, asked to write the first article about one specific story. */
export function firstPieceTopicHref(workspaceId: string, topic: string): string {
  return (
    `${firstPieceHref(workspaceId)}` +
    `&${FIRST_PIECE_TOPIC_PARAM}=${encodeURIComponent(topic)}`
  )
}

/**
 * The topic carried by a resolved search param, or null.
 *
 * Fails closed on an array exactly as `isFirstPieceRequest` does: a repeated param yields no topic
 * rather than an arbitrary one of them.
 */
export function readFirstPieceTopic(value: string | string[] | undefined): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}
