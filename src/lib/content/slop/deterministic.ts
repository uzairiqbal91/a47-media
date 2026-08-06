/**
 * ENG-126 U2 — the deterministic stage: mask, scan, splice, guard (R4, R7, R8, R9, R25; KTD3).
 *
 * R4 IS THE PROPERTY THIS MODULE EXISTS TO HOLD: every character outside a matched span is
 * identical before and after. Not "almost identical", not "identical apart from tidying" — a filter
 * that recases a following word for neatness has edited outside its match, and the byte-identity
 * test would catch it. Recasing therefore rides INSIDE the matched span (see `buildDeletion` in
 * `rules.ts`).
 *
 * THE ORDER, AND WHY EACH STEP IS WHERE IT IS
 * -------------------------------------------
 *   1. compute protected ranges over the ORIGINAL
 *   2. mask, length-preservingly, with an unmatchable fill
 *   3. scan the MASKED copy — no rule ever sees a protected character
 *   4. discard any match intersecting a protected range (masking FUSES prose across the gap)
 *   5. guard each candidate edit against the ORIGINAL span
 *   6. splice accepted edits into the ORIGINAL, right to left, so earlier offsets stay valid
 *   7. guard the WHOLE result as a backstop, and discard everything if it fails
 *
 * Step 7 is belt and braces on purpose. Per-edit guards are precise — a figure can only move inside
 * the span that changed — but the composition of many small correct edits is a different object
 * from any one of them, and R9's piece floor is a statement about the composition.
 */

import { patternById, type PatternId } from './catalogue'
import {
  charCapGuard,
  combineVerdicts,
  deterministicAllowanceGuard,
  factGuard,
  linkGuard,
  protectedRangeGuard,
  type GuardRefusal,
} from './guards'
import { computeProtectedRanges, maskProtected, type ProtectedRange } from './protected-ranges'
import { scanText, type SlopFlag, type SlopRule } from './rules'

export interface AppliedEdit {
  readonly patternId: PatternId
  readonly start: number
  readonly end: number
  readonly before: string
  readonly after: string
  readonly subclass?: string
}

/** Why a flag did not become an edit. Every flag ends up in exactly one of these or in `applied`. */
export type SkipReason =
  | 'protected-range'
  | 'detect-only'
  | 'ambiguous'
  | 'structural'
  | 'overlap'
  | 'guard-refused'

export interface SkippedFlag {
  readonly patternId: PatternId
  readonly start: number
  readonly end: number
  readonly match: string
  readonly reason: SkipReason
  readonly subclass?: string
  readonly refusals?: readonly GuardRefusal[]
}

export interface DeterministicInput {
  readonly text: string
  readonly patternIds: readonly PatternId[]
  /** R28 — patterns that may detect but never edit. */
  readonly detectOnly: readonly PatternId[]
  /** R10 + R7 — required, so a caller cannot lose a protection by forgetting an argument. */
  readonly disclaimerTexts: readonly string[]
  readonly outletNames: readonly string[]
  /** A hard field ceiling (carousel slides, captions). Undefined for a body. */
  readonly charCap?: number
  /** ENG-245 — the client's lens-derived constraint rules, when resolved. See `scanText`. */
  readonly ruleOverrides?: ReadonlyMap<PatternId, SlopRule>
}

export interface DeterministicResult {
  readonly text: string
  readonly applied: readonly AppliedEdit[]
  readonly skipped: readonly SkippedFlag[]
  /** Advisory only (R19) — recorded observations that gated nothing. */
  readonly recorded: readonly GuardRefusal[]
  readonly protectedRanges: readonly ProtectedRange[]
  /** Flags whose sentence the structural stage may be offered (R25): ambiguous + structural. */
  readonly structuralCandidates: readonly SlopFlag[]
}

/** Sum of the character lengths of the spans that matched — R9 part one's allowance. */
function matchedChars(edits: readonly AppliedEdit[]): number {
  return edits.reduce((n, e) => n + (e.end - e.start), 0)
}

export function runDeterministicStage(input: DeterministicInput): DeterministicResult {
  const { text } = input
  const protectedRanges = computeProtectedRanges({
    text,
    disclaimerTexts: input.disclaimerTexts,
    outletNames: input.outletNames,
  })
  const masked = maskProtected(text, protectedRanges)
  const flags = scanText(masked, input.patternIds, input.ruleOverrides)

  const applied: AppliedEdit[] = []
  const skipped: SkippedFlag[] = []
  const recorded: GuardRefusal[] = []
  const structuralCandidates: SlopFlag[] = []

  const skip = (flag: SlopFlag, reason: SkipReason, refusals?: readonly GuardRefusal[]) => {
    skipped.push({
      patternId: flag.patternId,
      start: flag.start,
      end: flag.end,
      match: text.slice(flag.start, flag.end),
      reason,
      ...(flag.subclass === undefined ? {} : { subclass: flag.subclass }),
      ...(refusals === undefined ? {} : { refusals }),
    })
  }

  for (const flag of flags) {
    // KTD3 invariant 2. Checked FIRST: a match that reaches into a protected region must not even be
    // considered, whatever its disposition.
    const rangeVerdict = protectedRangeGuard(flag.start, flag.end, protectedRanges)
    if (!rangeVerdict.ok) {
      skip(flag, 'protected-range', rangeVerdict.refusals)
      continue
    }

    // R28 — a detect-and-record-only rule "records instances and edits nothing", and BOTH stages
    // are edits. Checked BEFORE the disposition branch on purpose: a structural pattern that is
    // detect-only must not become a structural candidate either, or the deterministic stage would
    // decline to touch it while handing the very same span to a model to rewrite. That is the whole
    // rule, arriving through the other stage.
    if (input.detectOnly.includes(flag.patternId)) {
      skip(flag, 'detect-only')
      continue
    }

    if (flag.disposition !== 'mechanical') {
      // R25 — ambiguous and structural instances are the structural stage's input, or are recorded.
      structuralCandidates.push(flag)
      skip(flag, flag.disposition === 'ambiguous' ? 'ambiguous' : 'structural')
      continue
    }

    if (applied.some((e) => flag.start < e.end && flag.end > e.start)) {
      skip(flag, 'overlap')
      continue
    }

    const before = text.slice(flag.start, flag.end)
    const after = flag.replacement ?? ''
    const perEdit = combineVerdicts(factGuard(before, after), linkGuard(before, after))
    if (!perEdit.ok) {
      skip(flag, 'guard-refused', perEdit.refusals)
      continue
    }
    recorded.push(...perEdit.recorded)

    applied.push({
      patternId: flag.patternId,
      start: flag.start,
      end: flag.end,
      before,
      after,
      ...(flag.subclass === undefined ? {} : { subclass: flag.subclass }),
    })
  }

  // Splice right to left so an earlier edit's offsets are still valid when we reach it.
  let out = text
  for (const edit of [...applied].sort((a, b) => b.start - a.start)) {
    out = out.slice(0, edit.start) + edit.after + out.slice(edit.end)
  }

  // Step 7 — the whole-piece backstop. A composition of individually-guarded edits is a different
  // object from any one of them.
  const backstop = combineVerdicts(
    factGuard(text, out),
    linkGuard(text, out),
    deterministicAllowanceGuard(text, out, matchedChars(applied)),
    charCapGuard(out, input.charCap),
  )
  if (!backstop.ok) {
    return {
      text,
      applied: [],
      skipped: [
        ...skipped,
        ...applied.map((e) => ({
          patternId: e.patternId,
          start: e.start,
          end: e.end,
          match: e.before,
          reason: 'guard-refused' as const,
          refusals: backstop.refusals,
        })),
      ],
      recorded: [...recorded, ...backstop.recorded],
      protectedRanges,
      structuralCandidates,
    }
  }

  return { text: out, applied, skipped, recorded: [...recorded, ...backstop.recorded], protectedRanges, structuralCandidates }
}

/** Every catalogue pattern's repair class, for a caller deciding what to hand the structural stage. */
export function isStructuralPattern(id: PatternId): boolean {
  return patternById(id).repair === 'structural'
}
