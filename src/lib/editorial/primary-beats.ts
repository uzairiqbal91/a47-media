/**
 * ENG-538 (ENG-529 U7) — `client_workspaces.primary_beats`: the shape a chip may take.
 *
 * ── Why this is its own file, and why that is not tidiness ──
 * The setup wizard is a CLIENT component and needs these two caps to bound its input. They started
 * out exported from `routine-setup.ts`, which reaches `addWorkspaceFeed` → `safeFetch` → `node:dns`.
 * A value import of two numbers pulled that whole chain into the browser bundle and the build
 * refused it outright:
 *
 *   the chunking context (unknown) does not support external modules (request: node:dns)
 *
 * `tsc --noEmit` and the entire vitest suite were green while that was true — only `npm run build`
 * says so, which is the same lesson `tool-registrations.ts` carries about the workflow bundle. So
 * the constants and the pure normaliser live here, where a client component can reach them, and
 * `routine-setup.ts` re-exports them for the server.
 *
 * ── Why the shape is constrained at the WRITE ──
 * `primary_beats` reaches a model prompt WRAPPED at `guided-questions.ts:317`
 * (`wrapUserContent('client', …)`) and UNWRAPPED at `master-lens-generator.ts:328`,
 * `interview-question-generator.ts:180` and `qa-lens-generator.ts:170`, which interpolate it
 * straight into a `CLIENT METADATA` block. Those three predate this unit — but this unit WIDENS who
 * can write the column, from staff-only through `/api/clients/[workspaceId]` to any workspace
 * owner. Widening a path activates assumptions that were inert, so the containment those readers do
 * not apply is applied here instead: one line, capped, tag-stripped, and few. A multi-line
 * instruction block is not representable as a chip.
 *
 * That is a mitigation, not a fix. Wrapping those three read sites is still the right change and is
 * named as follow-up; it is simply not this unit's to make.
 *
 * PURE: `@/lib/ai/prompt-safety`, which is regex-only and imports nothing.
 */

import { stripPromptTags } from '@/lib/ai/prompt-safety'

/** A beat is a topic label, not a paragraph. */
export const PRIMARY_BEAT_MAX_CHARS = 60
export const PRIMARY_BEATS_MAX = 12

/**
 * Normalise a chip list for storage.
 *
 * Deduplicated case-insensitively so "Fintech" and "fintech" do not both reach a `CLIENT METADATA`
 * line; the FIRST spelling wins, because it is the one the client typed first and the casing is
 * theirs.
 */
export function normalizePrimaryBeats(input: readonly unknown[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of input) {
    if (typeof raw !== 'string') continue
    const beat = stripPromptTags(raw).replace(/\s+/g, ' ').trim().slice(0, PRIMARY_BEAT_MAX_CHARS)
    if (!beat) continue
    const key = beat.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(beat)
    if (out.length >= PRIMARY_BEATS_MAX) break
  }
  return out
}
