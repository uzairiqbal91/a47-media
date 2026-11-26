/**
 * ENG-2397 — the per-automation "story_mode" switch for Reel automations: story/character mode
 * with no product page required.
 *
 * Story mode uses the brand's saved characters, voices, and brand photos. Characters act out the
 * story on screen following the automation instruction, instead of falling back to product-ad beats.
 */

/** Stored on `automations.selection_criteria`. Only `true` turns it on. */
export const STORY_MODE_KEY = 'story_mode'

export function isStoryMode(selectionCriteria: unknown): boolean {
  return Boolean(
    selectionCriteria
    && typeof selectionCriteria === 'object'
    && (selectionCriteria as Record<string, unknown>)[STORY_MODE_KEY] === true,
  )
}
