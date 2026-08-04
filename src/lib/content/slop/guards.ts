/**
 * ENG-126 U2/U3 — the guards (R7, R8, R9, R24; KTD9, KTD12, KTD13, KTD14).
 *
 * These exist to do nothing, most of the time. That is the population a normal test pass cannot
 * see, which is why every one of them carries a negative control that deletes exactly one thing.
 *
 * R24 IS ENFORCED AT THE TYPE BOUNDARY, NOT BY INSPECTING A REQUEST (KTD9)
 * -----------------------------------------------------------------------
 * "No input to any filter function can change a guard's verdict on a given span." This is
 * BEHAVIORAL, not lexical: a rule forbidding a parameter *named* like an override is satisfied by
 * one called `relaxFloor` or `trustedCaller`, which is the vacuous-guard shape this repo has
 * shipped before. So no exported signature here accepts an options object at all, and no result
 * type carries a bypass. There is nothing to pass.
 *
 * The ENG-227 rewrite route has an operator override and is right to: every caller there is a human
 * at the keyboard. This filter runs inside generation with nobody watching the sentence, so that
 * rationale does not transfer.
 *
 * THE GUARDS COMPARE THE ORIGINAL SPAN, NEVER THE SANITISED COPY (KTD12)
 * ---------------------------------------------------------------------
 * `wrapUserContent` calls `sanitizeForPrompt`, which truncates, strips tags, collapses whitespace
 * and trims — so the string the model saw is not the string the splice replaces. Comparing against
 * the sanitised copy would let a figure disappear in the sanitisation and read as preserved. A span
 * whose sanitised form differs from the original is refused outright, which is the operand-parity
 * rule ENG-170 established for the writer and the claim check.
 */

import { factDiff, type FactDiffReport } from '../fact-diff'
import { intersectingKind, type ProtectedRange } from './protected-ranges'

// ── the floors (R9), named so tests can assert against an INDEPENDENT constant (KTD14) ──────────

/**
 * R9, part two. A structural rewrite may not return a sentence below this fraction of the
 * original's characters. The matched span covers the whole sentence by definition, so the
 * deterministic allowance in part one would permit any shortening at all — this is the bound that
 * actually applies to a rewrite.
 */
export const STRUCTURAL_SENTENCE_FLOOR = 0.7

/**
 * R9, part three, and the part that bounds COMPOSITION. Without it a piece at the R26 cap can lose
 * cap-many sentence fragments with every per-sentence guard green — the composed version of the
 * 20.7% over-trim this plan exists to prevent.
 */
export const PIECE_FLOOR = 0.9

/** The floor a rewritten sentence must clear, as a character count. */
export function sentenceFloorChars(original: string): number {
  return Math.ceil(original.length * STRUCTURAL_SENTENCE_FLOOR)
}

/** The floor the whole piece must clear after every rewrite has run. */
export function pieceFloorChars(originalPiece: string): number {
  return Math.ceil(originalPiece.length * PIECE_FLOOR)
}

// ── verdicts ────────────────────────────────────────────────────────────────────────────────────

export type GuardName =
  | 'protected-range'
  | 'invented-number'
  | 'dropped-number'
  | 'fact-diff-outage'
  | 'unverifiable-numerals'
  | 'link-injection'
  | 'deterministic-allowance'
  | 'sentence-floor'
  | 'piece-floor'
  | 'char-cap'
  | 'sanitisation-drift'

export interface GuardRefusal {
  readonly guard: GuardName
  readonly detail: string
}

export interface GuardVerdict {
  readonly ok: boolean
  readonly refusals: readonly GuardRefusal[]
  /**
   * R8 — proper-noun and citation drift is RECORDED, not gated. The entity matcher misses
   * sentence-initial capitals, which is exactly what a re-opened sentence produces, so gating on it
   * would refuse correct rewrites at a rate nothing has measured.
   */
  readonly recorded: readonly GuardRefusal[]
}

function verdict(refusals: GuardRefusal[], recorded: GuardRefusal[] = []): GuardVerdict {
  return { ok: refusals.length === 0, refusals, recorded }
}

// ── R7: protected-range intersection ────────────────────────────────────────────────────────────

export function protectedRangeGuard(
  start: number,
  end: number,
  ranges: readonly ProtectedRange[],
): GuardVerdict {
  const kind = intersectingKind(start, end, ranges)
  return kind === undefined
    ? verdict([])
    : verdict([{ guard: 'protected-range', detail: `span [${start},${end}) intersects a ${kind} range` }])
}

// ── R8: figures and links ───────────────────────────────────────────────────────────────────────

/** Arabic-Indic and Extended Arabic-Indic digits — invisible to the fact diff's ASCII extractor. */
const NON_LATIN_DIGITS = /[٠-٩۰-۹०-९]/

/**
 * R8 — no invented figure, and no DROPPED one either (KTD8).
 *
 * The dropped direction is this caller's policy, not a change to the shared helper: the ENG-227
 * selection-rewrite route continues to enforce invented only, because an operator is watching. A
 * rewrite that quietly loses a figure still passes the publish-time claim check, since the
 * surviving text is all the excerpt is asked to support — which is why an automatic transform has
 * to gate both directions.
 *
 * A fact-diff THROW is not a fact-diff REFUSAL. The helper degrades a lexer failure to raw-text
 * extraction rather than throwing, but if it ever does throw, refusing to filter is always
 * available and silently filtering unchecked is not. The outage is recorded distinguishably.
 */
export function factGuard(originalSpan: string, replacement: string): GuardVerdict {
  const refusals: GuardRefusal[] = []
  const recorded: GuardRefusal[] = []

  let report: FactDiffReport
  try {
    report = factDiff(originalSpan, replacement)
  } catch (e) {
    return verdict([
      { guard: 'fact-diff-outage', detail: `fact diff threw: ${(e as Error).message ?? 'unknown'}` },
    ])
  }

  if (report.inventedNumbers.length > 0) {
    refusals.push({ guard: 'invented-number', detail: `invented ${report.inventedNumbers.join(', ')}` })
  }
  if (report.droppedNumbers.length > 0) {
    refusals.push({ guard: 'dropped-number', detail: `dropped ${report.droppedNumbers.join(', ')}` })
  }

  // A known MISS, made visible rather than left to read as a pass. The extractor is ASCII `\d`, so
  // a figure written in Arabic-Indic numerals can change with the guard reporting nothing — and
  // this newsroom publishes Gulf copy.
  if (NON_LATIN_DIGITS.test(originalSpan) || NON_LATIN_DIGITS.test(replacement)) {
    recorded.push({
      guard: 'unverifiable-numerals',
      detail: 'span carries non-Latin numerals; the fact diff cannot see them, so this span is unverified rather than verified-clean',
    })
  }

  if (report.addedEntities.length > 0 || report.droppedEntities.length > 0) {
    recorded.push({
      guard: 'protected-range',
      detail: `entity drift (recorded, not gated): +[${report.addedEntities.join(', ')}] -[${report.droppedEntities.join(', ')}]`,
    })
  }

  return verdict(refusals, recorded)
}

const URL_LIKE = /\b(?:https?:\/\/[^\s<>)\]]+|[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:com|net|org|my|ae|pk|gov|edu|co|io|sa|qa)(?:\/[^\s]*)?)/gi

function linksIn(text: string): string[] {
  return (text.match(URL_LIKE) ?? []).map((s) => s.toLowerCase().replace(/[.,;:!?]+$/, ''))
}

/** R8 — no URL, bare domain, or markdown link target the input did not carry. */
export function linkGuard(originalSpan: string, replacement: string): GuardVerdict {
  const before = new Set(linksIn(originalSpan))
  const injected = linksIn(replacement).filter((l) => !before.has(l))
  // A markdown link target is a link even when its href was already present as bare text.
  const markdownTargets = (replacement.match(/\]\(([^)\s]+)\)/g) ?? []).filter(
    (t) => !originalSpan.includes(t),
  )
  const all = Array.from(new Set([...injected, ...markdownTargets]))
  return all.length === 0
    ? verdict([])
    : verdict([{ guard: 'link-injection', detail: `introduced ${all.join(', ')}` }])
}

// ── R9: the three-part floor ────────────────────────────────────────────────────────────────────

/**
 * R9, part one. A DETERMINISTIC edit may shorten a piece only by the characters its matched spans
 * occupied — no more. The allowance is an argument, not a constant, so the assertion that proves it
 * cannot be the expression that computes it (KTD14).
 */
export function deterministicAllowanceGuard(
  before: string,
  after: string,
  matchedSpanChars: number,
): GuardVerdict {
  const floor = before.length - matchedSpanChars
  return after.length >= floor
    ? verdict([])
    : verdict([
        {
          guard: 'deterministic-allowance',
          detail: `output ${after.length} chars is below ${floor} (input ${before.length} less ${matchedSpanChars} matched)`,
        },
      ])
}

/** R9, part two — the structural sentence floor. */
export function sentenceFloorGuard(originalSentence: string, rewritten: string): GuardVerdict {
  const floor = sentenceFloorChars(originalSentence)
  return rewritten.length >= floor
    ? verdict([])
    : verdict([
        { guard: 'sentence-floor', detail: `rewrite ${rewritten.length} chars is below the ${floor}-char floor` },
      ])
}

/** R9, part three — the piece floor, applied after every rewrite has been staged. */
export function pieceFloorGuard(originalPiece: string, filteredPiece: string): GuardVerdict {
  const floor = pieceFloorChars(originalPiece)
  return filteredPiece.length >= floor
    ? verdict([])
    : verdict([
        { guard: 'piece-floor', detail: `piece ${filteredPiece.length} chars is below the ${floor}-char floor` },
      ])
}

/**
 * R9's other direction, for a surface with a hard character cap. A rewrite that would push a capped
 * field past its ceiling is REFUSED rather than lengthened into a truncation — without this, the
 * no-shrink guarantee produces a longer field that truncation then silently cuts, which is the
 * shrinkage the floor exists to prevent, arriving through the other door.
 */
export function charCapGuard(after: string, charCap: number | undefined): GuardVerdict {
  if (charCap === undefined) return verdict([])
  return after.length <= charCap
    ? verdict([])
    : verdict([{ guard: 'char-cap', detail: `output ${after.length} chars exceeds the ${charCap}-char field cap` }])
}

/**
 * KTD12 — the model saw the SANITISED span; the splice replaces the ORIGINAL. If those differ, the
 * guards above were run on operands the model never worked from, so the comparison means nothing.
 * Refuse rather than splice.
 */
export function sanitisationParityGuard(originalSpan: string, sanitisedSpan: string): GuardVerdict {
  return originalSpan === sanitisedSpan
    ? verdict([])
    : verdict([
        {
          guard: 'sanitisation-drift',
          detail: `the span the model saw (${sanitisedSpan.length} chars) is not the span the splice replaces (${originalSpan.length} chars)`,
        },
      ])
}

/** Fold several verdicts into one. Refusals accumulate; a single refusal fails the whole. */
export function combineVerdicts(...verdicts: readonly GuardVerdict[]): GuardVerdict {
  return {
    ok: verdicts.every((v) => v.ok),
    refusals: verdicts.flatMap((v) => v.refusals),
    recorded: verdicts.flatMap((v) => v.recorded),
  }
}
