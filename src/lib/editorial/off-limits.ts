/**
 * ENG-538 (ENG-529 U7) — the four off-limits topic classes, in the words a client reads, and the
 * lines they become inside the editorial guideline.
 *
 * ── One list, three readers ──
 * The setup interview's toggles, the review page's sentence and the guideline mirror all read
 * {@link OFF_LIMITS_PROMPTS}. `OFF_LIMITS_KEYS` in `types.ts` is what that list is built FROM, so a
 * fifth topic class added there turns this module into a type error rather than shipping a toggle
 * nobody wrote copy for.
 *
 * ── Why the routine column and the guideline both hold this ──
 * `editorial_routines.off_limits` is AUTHORITATIVE: it is what the morning run's gates read, as
 * four booleans they cannot misread. The guideline copy exists because the WRITER never sees the
 * routine — it sees the brand document, assembled from `section_3.banned_beats` among others. A
 * class that is off limits for the morning run and invisible to the writer would be enforced at
 * selection and forgotten at drafting.
 *
 * The mirror is therefore a projection, not a second source of truth, and it is written so that it
 * can be recomputed from scratch every save: every line this module owns carries
 * {@link ROUTINE_OFF_LIMITS_PREFIX}, and {@link mergeRoutineOffLimitsLines} drops ALL of them before
 * adding back the ones that are currently on. Toggling a class twice therefore leaves one line, not
 * two, and un-toggling removes it — which a merge that only ever appended could not do.
 *
 * This module is PURE (no imports beyond `types.ts`, which is itself zod-only), because the setup
 * interview is a client component and imports the labels directly.
 */

import { OFF_LIMITS_KEYS, type OffLimits, type OffLimitsKey } from './types'

/**
 * The marker that makes a guideline line ours.
 *
 * It is a PREFIX rather than a suffix or a tag, so a human scanning `banned_beats` in the editor
 * sees at a glance which lines came from the routine and which they typed themselves — and so
 * {@link mergeRoutineOffLimitsLines} can find every line it owns with one `startsWith`, including
 * ones written by an older version of this file whose wording has since changed.
 */
export const ROUTINE_OFF_LIMITS_PREFIX = 'Routine off-limits: '

/**
 * The free-text line's own prefix, distinct from the four classes'.
 *
 * Same ownership marker, so the merge removes it too, plus a word that says where it came from. A
 * client who empties the box gets the line removed rather than left behind as a rule nobody can
 * find the switch for.
 */
export const ROUTINE_OFF_LIMITS_EXTRA_PREFIX = `${ROUTINE_OFF_LIMITS_PREFIX}also, `

export interface OffLimitsPrompt {
  /** The toggle's label. Short enough to read on a phone in one line. */
  title: string
  /** One plain sentence under the toggle: what turning it ON actually stops. */
  explanation: string
  /** What the line after {@link ROUTINE_OFF_LIMITS_PREFIX} says in the guideline. */
  bannedBeat: string
  /** How the class appears inside the review page's "I won't touch …" sentence. */
  reviewPhrase: string
}

/**
 * D9's four classes, in client language.
 *
 * Written as a full `Record<OffLimitsKey, …>` rather than an array so a new key in
 * `OFF_LIMITS_KEYS` fails the type check here. The ORDER the UI renders is `OFF_LIMITS_KEYS`, which
 * is also the order the guideline lines are written in — so two saves with the same answers produce
 * byte-identical `banned_beats`, and a diff of the guideline shows a real change or nothing.
 */
export const OFF_LIMITS_PROMPTS: Record<OffLimitsKey, OffLimitsPrompt> = {
  war_conflict: {
    title: 'War and active conflict',
    explanation:
      'Nothing about live fighting, casualties or military operations — including the business '
      + 'and market angles on them.',
    bannedBeat: 'war and active conflict, including its business and market angles',
    reviewPhrase: 'war and active conflict',
  },
  politics_elections: {
    title: 'Politics and elections',
    explanation:
      'No party politics, campaigns, elections or who-should-win commentary. Policy that changes '
      + 'how a business operates is still fair game.',
    bannedBeat: 'party politics, campaigns and elections (operational policy changes are allowed)',
    reviewPhrase: 'politics and elections',
  },
  religion_beyond_practical: {
    title: 'Religion beyond practical information',
    explanation:
      'Prayer times, holiday dates and opening hours are fine. Doctrine, interpretation and '
      + 'religious commentary are not.',
    bannedBeat:
      'religion beyond practical information such as prayer times, holiday dates and opening hours',
    reviewPhrase: 'religion beyond the practical',
  },
  private_individuals_crime: {
    title: 'Named private individuals in crime or court',
    explanation:
      'No naming a private person accused, charged or on trial. Public officials acting in office '
      + 'are a different matter.',
    bannedBeat:
      'naming private individuals in crime or court stories (public officials acting in office are not covered by this)',
    reviewPhrase: 'naming private people in crime or court stories',
  },
}

/** The longest free-text line we will mirror. A rule, not an essay. */
export const OFF_LIMITS_EXTRA_MAX_CHARS = 300

/**
 * Normalise the client's free "anything else" line into ONE guideline line, or nothing.
 *
 * Newlines are collapsed rather than preserved. `banned_beats` is a `multi_string_list` — one rule
 * per element — so a three-line paste stored as one element renders as a single run-on bullet in
 * the guideline markdown and reads as one rule anyway. Collapsing makes what is stored and what is
 * displayed the same thing.
 *
 * The text is NOT stripped of anything else: it is the client's own words, and this is the only
 * place they are recorded. See the module note in `routine-setup.ts` for what happens to it at the
 * one boundary where it becomes prompt-bound.
 */
export function normalizeOffLimitsExtra(raw: string | null | undefined): string | null {
  const collapsed = (raw ?? '').replace(/\s+/g, ' ').trim()
  if (!collapsed) return null
  return collapsed.slice(0, OFF_LIMITS_EXTRA_MAX_CHARS)
}

/** Every `banned_beats` line the routine owns for a given set of answers, in `OFF_LIMITS_KEYS` order. */
export function routineOffLimitsLines(
  offLimits: OffLimits,
  extra: string | null | undefined,
): string[] {
  const lines = OFF_LIMITS_KEYS.filter((key) => offLimits[key]).map(
    (key) => `${ROUTINE_OFF_LIMITS_PREFIX}${OFF_LIMITS_PROMPTS[key].bannedBeat}`,
  )
  const normalizedExtra = normalizeOffLimitsExtra(extra)
  if (normalizedExtra) lines.push(`${ROUTINE_OFF_LIMITS_EXTRA_PREFIX}${normalizedExtra}`)
  return lines
}

/** True for a line this module wrote, whatever its wording. */
export function isRoutineOffLimitsLine(line: unknown): boolean {
  return typeof line === 'string' && line.trimStart().startsWith(ROUTINE_OFF_LIMITS_PREFIX)
}

/**
 * Recover the client's free "anything else" line from a stored `banned_beats` list.
 *
 * The routine column cannot hold this text — `routinePatchSchema` is `.strict()` and `off_limits` is
 * four booleans — so the guideline line IS the stored form, and reading it back is the only way the
 * settings screen can open pre-filled. Without this, a client who reopened the interview would see
 * an empty box, save, and have {@link mergeRoutineOffLimitsLines} silently delete a rule they wrote:
 * a settings screen that destroys what it fails to display.
 *
 * Returns the LAST such line if somehow there are two, because that is the one a later save wrote.
 */
export function readRoutineOffLimitsExtra(existing: unknown): string | null {
  if (!Array.isArray(existing)) return null
  let found: string | null = null
  for (const line of existing) {
    if (typeof line !== 'string') continue
    const trimmed = line.trimStart()
    if (!trimmed.startsWith(ROUTINE_OFF_LIMITS_EXTRA_PREFIX)) continue
    const text = trimmed.slice(ROUTINE_OFF_LIMITS_EXTRA_PREFIX.length).trim()
    if (text) found = text
  }
  return found
}

/**
 * Recompute `section_3.banned_beats` from the client's answers, keeping everything they typed.
 *
 * REMOVE-THEN-ADD, not append. An append-only mirror is the shape that cannot express "we changed
 * our mind": toggling a class off would leave its line in place forever, and toggling it on twice
 * would say it twice. Because every line we own is identifiable by prefix, dropping all of them
 * first makes this function idempotent AND makes it able to un-say something.
 *
 * Lines the client typed themselves are preserved in their original order and come FIRST — they are
 * the ones a human wrote, and the routine's lines are generated and belong under them.
 *
 * A non-array stored value (a legacy string, or a field that was never filled in) is treated as an
 * empty list rather than thrown away wholesale — the caller compares the result with what was there
 * and skips the write when nothing changed, so an unusual stored shape cannot cause a save loop.
 */
export function mergeRoutineOffLimitsLines(
  existing: unknown,
  offLimits: OffLimits,
  extra: string | null | undefined,
  /**
   * ENG-644 — the client's OWN lines as step 4 now edits them. When given, they replace the kept
   * lines wholesale: a chip removed on the screen is a rule removed from the book. When absent
   * (an older caller, or a save that never showed the list), the stored lines are kept as before.
   */
  ownLines?: readonly string[],
): string[] {
  const kept = ownLines
    ? ownLines.map((line) => line.trim()).filter((line) => line.length > 0 && !isRoutineOffLimitsLine(line))
    : Array.isArray(existing)
      ? existing
          .filter((line): line is string => typeof line === 'string')
          .filter((line) => line.trim().length > 0 && !isRoutineOffLimitsLine(line))
      : []
  return [...kept, ...routineOffLimitsLines(offLimits, extra)]
}

/** The client's own `banned_beats` lines: what is stored, minus every line this module wrote. */
export function ownBannedBeatLines(existing: unknown): string[] {
  return Array.isArray(existing)
    ? existing
        .filter((line): line is string => typeof line === 'string')
        .map((line) => line.trim())
        .filter((line) => line.length > 0 && !isRoutineOffLimitsLine(line))
    : []
}

/** A chip is one line: bounded, and never a rule this module owns pretending to be the client's. */
export const BANNED_BEAT_MAX_CHARS = 200
export const BANNED_BEATS_MAX = 30

/**
 * ENG-644 — which of the four safeguards the brand book already states in its own words.
 *
 * ⚠ CONSERVATIVE, on purpose. A safeguard read as "covered" is shown as a note instead of a switch,
 * so a match here quietly takes a control off the screen; the ticket's rule is "when unsure, show
 * the switch". Whole words, the plainest ones a brand book would use for each class, and nothing
 * that could be a beat rather than a ban ("court" alone is a sports word; "party" is a listing).
 */
const COVERED_BY: Readonly<Record<OffLimitsKey, RegExp>> = Object.freeze({
  war_conflict: /\b(war|wars|warfare|armed conflict|military conflict|terror(?:ism|ist)?)\b/i,
  politics_elections: /\b(politics|political(?:ly)?|elections?|electoral|partisan)\b/i,
  religion_beyond_practical: /\b(religion|religious|sectarian)\b/i,
  private_individuals_crime: /\b(crime|criminal|court cases?|accused|defendants?|suspects?)\b/i,
})

export function safeguardsCoveredByBrandBook(ownLines: readonly string[]): Set<OffLimitsKey> {
  const covered = new Set<OffLimitsKey>()
  for (const key of OFF_LIMITS_KEYS) {
    if (ownLines.some((line) => COVERED_BY[key].test(line))) covered.add(key)
  }
  return covered
}

/** True when two `banned_beats` lists say the same thing in the same order. */
export function sameBannedBeats(a: unknown, b: readonly string[]): boolean {
  if (!Array.isArray(a) || a.length !== b.length) return false
  return a.every((line, index) => line === b[index])
}
