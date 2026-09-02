import type { EditorialGuidelineVersion } from '@/types/database'
import type { EditorialGuidelinePayload } from './editorial-guideline-types'

/**
 * ENG-477 — read a guideline version's payload, spelled once.
 *
 * ─── Why this is a module and not two inline reads ───
 *
 * It was two inline reads, and both spelled the column `payload`. The column is `json_payload`
 * (`EditorialGuidelineVersion`). So both answered null for every client, and the two things that
 * depend on them broke together in a way that looked like two unrelated bugs:
 *
 *   - "Check and save these rules" was permanently disabled — its guard is `!guidelineText.trim()`
 *   - `guidelineHasContent` was false for everyone, so the verdict refused to release and the
 *     article screen never opened
 *
 * Andre, sixth run-through, on a client whose research had just filled four sections: *"there is
 * this section but it is marked as inactive, I am not able to click it at all. I AM NOT able to
 * proceed to the next page."*
 *
 * The test fixture said `payload` too, so the suite agreed with the mistake — a mock spelled the
 * way the reader guesses is not a check on the reader. One function, typed against the row, is what
 * makes the spelling checkable at all.
 *
 * ─── Tolerant on purpose ───
 *
 * The column is jsonb and has held more than one shape over its life. An unreadable payload answers
 * null, which every caller renders as "nothing written yet" — honest, and never a thrown page.
 */
export function readGuidelinePayload(
  version: EditorialGuidelineVersion | null | undefined,
): EditorialGuidelinePayload | null {
  const payload = version?.json_payload as unknown
  if (!payload || typeof payload !== 'object') return null
  const sections = (payload as { sections?: unknown }).sections
  if (!sections || typeof sections !== 'object') return null
  return payload as EditorialGuidelinePayload
}

/**
 * The payload as a string for the coherence check to read.
 *
 * JSON rather than prose: the check compares the rules against the voice guide, and the field
 * structure is part of what it is comparing. An empty string means "nothing to check", which the
 * gate's own guard reads as "nothing to save" — and which is now true only when it is true.
 */
export function guidelinePayloadAsText(
  version: EditorialGuidelineVersion | null | undefined,
): string {
  const payload = readGuidelinePayload(version)
  if (!payload) return ''
  try {
    return JSON.stringify(payload)
  } catch {
    // A payload with a cycle cannot occur through jsonb, but a stringify that throws must not take
    // the screen down over a check that is allowed to be skipped.
    return ''
  }
}
