/**
 * ENG-126 — the composed filter: the one entry point every seam calls (KTD2).
 *
 * No seam gets its own copy of a rule, a threshold, or a literal. This repo has a worked failure of
 * the opposite — an identical regex, threshold and literal copied to three call sites — and this
 * module is what makes the residual figure a coverage measurement rather than an outcome one.
 *
 * THE ORDER, WHICH IS THE WHOLE DESIGN
 * ------------------------------------
 *   R27 kill switch → rule set (surface, then declaration) → deterministic stage → structural
 *   stage under the R26 cap → the R9 piece floor over the composition → change record.
 *
 * R25's ROUTING RULE, WHICH DECIDES THE COST OF THE WHOLE FEATURE
 * ---------------------------------------------------------------
 * An AMBIGUOUS instance — a mechanical pattern with no safe replacement, of which em dashes are
 * 48% of all flags — routes to the structural stage ONLY when its own sentence carries another
 * flag. Otherwise it is left in place and recorded, and NO model call is made. Getting this
 * backwards is the difference between a handful of calls per piece and one per dash.
 */

import { patternById, type PatternId, type Surface } from './catalogue'
import { FULL_AGGRESSION_CONFIG, SHIPPED_SLOP_CONFIG, type SlopFilterConfig } from './config'
import { runDeterministicStage, type DeterministicResult } from './deterministic'
import { pieceFloorChars } from './guards'
import { resolveRuleSet, type SlopFilterDeclaration } from './lens-exemptions'
import { computeProtectedRanges, maskProtected } from './protected-ranges'
import {
  MAX_STRUCTURAL_REWRITES,
  REWRITE_WORST_CASE_MS,
  rewriteSentence,
  type RewriteRequest,
} from './rewrite-span'
import { emptyRecord, toRefusalRecords, type SlopChangeRecord, type SlopEditRecord, type SlopRefusalRecord, type SlopUnfilteredRecord } from './record'
import { splitSentences, type SentenceSpan } from './sentences'
import { countWords, scanText, type SlopFlag } from './rules'
import { makeLensConstraintRules } from './lens-constraints-rules'
import type { DerivedConstraints } from '../../lens/writer-constraints'

export interface FilterInput {
  readonly text: string
  readonly surface: Surface
  /** R11/R27 — from the workspace's current APPROVED editorial guideline. */
  readonly declaration?: SlopFilterDeclaration
  readonly config?: SlopFilterConfig
  /** R10 + R7 — required, so a caller cannot lose a protection by forgetting an argument. */
  readonly disclaimerTexts: readonly string[]
  readonly outletNames: readonly string[]
  /**
   * ENG-447 (R14, KTD8) — the piece's resolved language. `'en'` edits; ANYTHING else, `null`
   * included, records and never edits.
   *
   * REQUIRED, and that is the whole guard. Every rule in this catalogue is English-shaped: the
   * lexicons are English words, the sentence splitter is English punctuation, the Title Case rule
   * is an English casing convention, and `looksLikeColonSubstitute` counts English commas. Run over
   * Malay or Arabic they do not degrade gracefully — they mis-measure, and the live config then
   * EDITS on the mis-measurement.
   *
   * As an optional field this would have degraded silently in the worst possible direction: a seam
   * that forgot it would either fail open (English rules on every language) or fail closed and
   * quietly disable the whole feature on five seams of six, and both look identical from the
   * outside. `null` is a legitimate answer — a personal run, a workspace with no language set — and
   * it means "do not edit". Not answering is not an answer, so there is no default.
   */
  readonly language: string | null
  /**
   * ENG-447 U6 (KTD3, KTD5) — which stages this call runs. Defaults to both.
   *
   * `'deterministic'` runs the swaps and stops: no sentence rewrite, no model call. The ARTICLE
   * seam passes it, because on an article the sentence-shaped tells are repaired by the Enforcement
   * loop instead — the mechanism that was measured voice-improving over 34 pairs (ENG-272), and
   * the one both safety instruments read the record of. Running BOTH repairers on the same article
   * would spend two model budgets to have them disagree about the same sentence.
   *
   * Every other surface passes `'both'`: the loop declines anything that is not article text, so
   * the filter's own sentence rewrite is the only repairer a carousel slide or a caption has.
   */
  readonly stages?: 'deterministic' | 'both'
  /** A hard field ceiling (carousel slide, caption). Undefined for a body. */
  readonly charCap?: number
  /**
   * An in-filter deadline for the seams whose path declares no route ceiling (R26). Wall-clock ms
   * from the start of the filter; rewrites stop when it passes and the remainder is recorded
   * exactly as a cap overflow is.
   */
  readonly deadlineMs?: number
  /**
   * ONE allowance per ARTIFACT, not per call (R26).
   *
   * `MAX_STRUCTURAL_REWRITES` and the deadline are properties of the piece a reader receives, but a
   * multi-field seam calls this function once per field. Left per-call, a 10-slide carousel re-arms
   * both 21 times: 21 x 5 x 8s against a 100s residual. The seam creates one budget with
   * `createFilterBudget()` and threads it through every field, so the cap and the clock are
   * DECREMENTED across the artifact rather than reset.
   *
   * Absent, a single-field call gets its own budget and behaves exactly as before.
   */
  readonly budget?: SlopFilterBudget
  /** Injected for tests. Production passes nothing. */
  readonly rewrite?: typeof rewriteSentence
  /**
   * ENG-245 — the workspace's lens-derived constraints, resolved ONCE per artifact by the caller.
   *
   * Absent, the four lens rules run at house defaults. Present, they run at the client's own stated
   * limits. Resolved by the caller rather than read here for the reason `declaration` records: a
   * 10-slide carousel was making 42 serialised queries for one constant value.
   */
  readonly lensConstraints?: DerivedConstraints
  readonly now?: () => number
}

/** A mutable allowance shared by every field of one artifact. */
export interface SlopFilterBudget {
  remainingRewrites: number
  readonly deadlineAt: number | undefined
}

/**
 * One artifact's allowance. `deadlineMs` is measured from the moment this is created — i.e. from the
 * start of the SEAM, not the start of each field — which is the whole point.
 */
export function createFilterBudget(
  deadlineMs: number | undefined,
  now: () => number = Date.now,
): SlopFilterBudget {
  return {
    remainingRewrites: MAX_STRUCTURAL_REWRITES,
    deadlineAt: deadlineMs === undefined ? undefined : now() + deadlineMs,
  }
}

export interface FilterResult {
  readonly text: string
  readonly changed: boolean
  readonly record: SlopChangeRecord
}

function firedCounts(flags: readonly SlopFlag[]): Array<{ patternId: PatternId; instances: number }> {
  const counts = new Map<PatternId, number>()
  for (const f of flags) counts.set(f.patternId, (counts.get(f.patternId) ?? 0) + 1)
  return [...counts.entries()].map(([patternId, instances]) => ({ patternId, instances }))
}

/** The sentence containing a flag, in the ORIGINAL text. */
function sentenceFor(spans: readonly SentenceSpan[], flag: SlopFlag): SentenceSpan | undefined {
  return spans.find((s) => flag.start >= s.start && flag.end <= s.end)
}

/**
 * R25 — which flagged sentences the structural stage is offered, in the order it gets them.
 *
 * A sentence qualifies when it carries at least one STRUCTURAL flag, or when it carries an
 * ambiguous flag ALONGSIDE another flag of any kind. A sentence whose only flag is a lone ambiguous
 * instance does not qualify: that instance is left in place and recorded, and costs nothing.
 */
export function selectSentencesToRewrite(
  text: string,
  candidates: readonly SlopFlag[],
): Array<{ span: SentenceSpan; flags: SlopFlag[] }> {
  const spans = splitSentences(text)
  const bySentence = new Map<string, { span: SentenceSpan; flags: SlopFlag[] }>()
  for (const flag of candidates) {
    const span = sentenceFor(spans, flag)
    if (!span) continue
    const key = `${span.start}:${span.end}`
    const bucket = bySentence.get(key)
    if (bucket) bucket.flags.push(flag)
    else bySentence.set(key, { span, flags: [flag] })
  }
  return [...bySentence.values()]
    .filter(({ flags }) => flags.some((f) => f.disposition === 'structural') || flags.length > 1)
    .sort((a, b) => a.span.start - b.span.start)
}

/** Two sentences of context either side, never the whole piece (R5). */
function contextFor(text: string, spans: readonly SentenceSpan[], target: SentenceSpan): string {
  const index = spans.findIndex((s) => s.start === target.start && s.end === target.end)
  const before = index > 0 ? text.slice(spans[index - 1]!.start, spans[index - 1]!.end) : ''
  const after = index >= 0 && index < spans.length - 1 ? text.slice(spans[index + 1]!.start, spans[index + 1]!.end) : ''
  return [before, after].filter(Boolean).join(' ')
}

export async function filterText(input: FilterInput): Promise<FilterResult> {
  const config = input.config ?? SHIPPED_SLOP_CONFIG
  const filteredAt = new Date().toISOString()
  const resolved = resolveRuleSet({ surface: input.surface, declaration: input.declaration, config })

  // R27 — the kill switch, before anything else runs.
  if (resolved.disabled) {
    return {
      text: input.text,
      changed: false,
      record: emptyRecord({ filteredAt, configName: config.name, surface: input.surface, disabled: true }),
    }
  }

  // R14 (KTD8) — a non-English piece is RECORDED and never edited.
  //
  // Implemented by making every pattern detect-only for this call rather than by skipping the scan:
  // the operator still needs to know what the piece contains, and a workspace publishing in Malay
  // should show up on the tile as measured-and-left rather than as absent. The reason is rewritten
  // below so the record says `non-english` instead of `detect-only`, which is a different fact.
  const isEnglish = input.language === 'en'

  const deterministic: DeterministicResult = runDeterministicStage({
    text: input.text,
    patternIds: resolved.patternIds,
    detectOnly: isEnglish ? config.detectOnly : resolved.patternIds,
    disclaimerTexts: input.disclaimerTexts,
    outletNames: input.outletNames,
    ...(input.charCap === undefined ? {} : { charCap: input.charCap }),
    ...(input.lensConstraints === undefined
      ? {}
      : {
          ruleOverrides: new Map(
            makeLensConstraintRules(input.lensConstraints).map((r) => [r.patternId, r]),
          ),
        }),
  })

  const edits: SlopEditRecord[] = deterministic.applied.map((e) => ({
    patternId: e.patternId,
    start: e.start,
    end: e.end,
    before: e.before,
    after: e.after,
    ...(e.subclass === undefined ? {} : { subclass: e.subclass }),
  }))
  const refusals: SlopRefusalRecord[] = deterministic.skipped
    .filter((s) => s.refusals?.length)
    .flatMap((s) => toRefusalRecords(s.refusals!, s.patternId))
  const unfiltered: SlopUnfilteredRecord[] = deterministic.skipped
    .filter((s) => !s.refusals?.length)
    .map((s) => ({
      patternId: s.patternId,
      start: s.start,
      end: s.end,
      match: s.match,
      // `detect-only` and `non-english` are different facts about the same untouched span, and the
      // second is the one an operator asks about. Every other reason (a protected range, an
      // overlap) is reported as itself.
      reason: !isEnglish && s.reason === 'detect-only' ? 'non-english' : s.reason,
      // Carry the sub-classification through. Dropping it made every logged em dash an
      // undifferentiated "—", which is the one column that answers "how much would the structural
      // stage cost if we switched this on".
      ...(s.subclass === undefined ? {} : { subclass: s.subclass }),
    }))
  const observations: SlopRefusalRecord[] = toRefusalRecords(deterministic.recorded)

  // ── the structural stage ──────────────────────────────────────────────────────────────────────
  // Sentence offsets are computed against the DETERMINISTIC OUTPUT, which is the string the
  // rewrites will be spliced into. Reusing the pre-deterministic offsets would be off by every
  // edit already applied.
  const afterDeterministic = deterministic.text
  const rescanSpans = splitSentences(afterDeterministic)
  // A non-English piece never reaches the rewriter either: `detectOnly` above already emptied the
  // structural candidates (R28's rule that a detect-only pattern must not become one), and this
  // states the same bound at the second stage so a future change to that branch cannot reopen it.
  //
  // ENG-447 (KTD3): a `'deterministic'` call stops here too. On an article the Enforcement loop is
  // the repairer, and it runs on THIS function's output — so a sentence rewrite here would edit a
  // span the loop is about to be annotated against, and the two would be repairing the same
  // sentence from two different pictures of it.
  //
  // ENG-449: the CONFIG also decides. `LIVE_SLOP_CONFIG.structuralStage` is false, so the live
  // configuration performs swaps and stops — no model rewrites a sentence anywhere, on any surface.
  // Stated on the config rather than left to each call site so that a record reading
  // `configName: 'live'` implies exactly one answer to "did a model rewrite a sentence here".
  const rewriteTargets =
    isEnglish && input.stages !== 'deterministic' && config.structuralStage
      ? selectSentencesToRewrite(afterDeterministic, remapCandidates(deterministic))
      : []

  // The protected ranges the deterministic stage computed index into the PRE-edit text, and the
  // sentence offsets above index into the post-edit one. Handing the two to `protectedRangeGuard`
  // together made it inspect the wrong characters — fail-open, in the direction of splicing model
  // text over a verbatim quotation, an outlet name, or a compliance disclaimer.
  //
  // Recomputed rather than remapped: `remapCandidates`' drift arithmetic drops a flag that overlaps
  // an edit, which is right for a flag and wrong for a protected range — a range that overlaps an
  // edit must still protect what is left of itself, not disappear.
  const structuralProtectedRanges = deterministic.applied.length === 0
    ? deterministic.protectedRanges
    : computeProtectedRanges({
        text: afterDeterministic,
        disclaimerTexts: input.disclaimerTexts,
        outletNames: input.outletNames,
      })

  const rewriteFn = input.rewrite ?? rewriteSentence
  const now = input.now ?? Date.now
  // One allowance for the whole artifact when a seam supplies it; otherwise this call's own.
  const budget = input.budget ?? createFilterBudget(input.deadlineMs, now)
  const deadlineAt = budget.deadlineAt

  let out = afterDeterministic
  let attempted = 0
  let applied = 0
  let refused = 0
  let failed = 0
  let cappedOut = 0
  // R9 part three — the piece floor is a statement about the COMPOSITION, checked before each
  // splice so a rewrite that would breach it is refused rather than discovered afterwards.
  const pieceFloor = pieceFloorChars(input.text)
  // Splice from the END backwards, so an earlier target's offsets stay valid.
  for (const target of [...rewriteTargets].sort((a, b) => b.span.start - a.span.start)) {
    const overCap = budget.remainingRewrites <= 0
    // Reserve what a rewrite can actually cost, not what one ATTEMPT costs.
    const pastDeadline = deadlineAt !== undefined && now() + REWRITE_WORST_CASE_MS > deadlineAt
    if (overCap || pastDeadline) {
      cappedOut += 1
      for (const flag of target.flags) {
        unfiltered.push({
          patternId: flag.patternId,
          start: flag.start,
          end: flag.end,
          match: afterDeterministic.slice(flag.start, flag.end),
          reason: overCap ? 'rewrite-cap' : 'deadline',
          // Same reason the deterministic path carries it: these are exactly the instances the
          // cost question is about, and without the sub-class they log as an undifferentiated "—".
          ...(flag.subclass === undefined ? {} : { subclass: flag.subclass }),
        })
      }
      continue
    }

    const sentence = out.slice(target.span.start, target.span.end)
    const request: RewriteRequest = {
      sentence,
      start: target.span.start,
      end: target.span.end,
      context: contextFor(afterDeterministic, rescanSpans, target.span),
      patternTitle: patternById(target.flags[0]!.patternId).title,
      protectedRanges: structuralProtectedRanges,
    }
    attempted += 1
    budget.remainingRewrites -= 1
    const result = await rewriteFn(request)
    observations.push(...toRefusalRecords(result.recorded, target.flags[0]!.patternId))

    if (result.outcome.status === 'refused') {
      refused += 1
      refusals.push(...toRefusalRecords(result.outcome.refusals, target.flags[0]!.patternId))
      continue
    }
    if (result.outcome.status === 'failed') {
      failed += 1
      refusals.push({ patternId: target.flags[0]!.patternId, guard: 'rewriter-failed', detail: result.outcome.detail })
      continue
    }

    const projected = out.length - sentence.length + result.outcome.sentence.length
    // R9 part three bounds the COMPOSITION, so the floor stays measured against the original piece.
    // But it must only ever refuse a rewrite that SHRINKS: once the deterministic stage has legally
    // spent its own allowance, `out` can already sit below the floor, and an unqualified comparison
    // then refused every structural rewrite — including ones that lengthen — burning the whole R26
    // cap on calls that could not land and blaming the floor in the record.
    if (projected < pieceFloor && projected < out.length) {
      refused += 1
      refusals.push({
        patternId: target.flags[0]!.patternId,
        guard: 'piece-floor',
        detail: `applying this rewrite would take the piece to ${projected} chars, below the ${pieceFloor}-char floor`,
      })
      continue
    }
    if (input.charCap !== undefined && projected > input.charCap) {
      refused += 1
      refusals.push({
        patternId: target.flags[0]!.patternId,
        guard: 'char-cap',
        detail: `applying this rewrite would take the field to ${projected} chars, over its ${input.charCap}-char cap`,
      })
      continue
    }

    out = out.slice(0, target.span.start) + result.outcome.sentence + out.slice(target.span.end)
    applied += 1
    edits.push({
      patternId: target.flags[0]!.patternId,
      start: target.span.start,
      end: target.span.end,
      before: sentence,
      after: result.outcome.sentence,
    })
  }

  // ENG-447 (KTD10) — what a READER actually meets, measured on the text that ships.
  //
  // Scanned through the same mask the deterministic stage uses, with the same resolved rule set and
  // the same lens overrides, so a tell inside a verbatim quotation or a compliance disclaimer is as
  // absent from this count as it is from `fired`. Anything less would make the tile's denominator
  // and numerator disagree about which characters are in scope, and the residual would never reach
  // zero because of text the filter is forbidden to touch.
  const shippedFired = firedCounts(
    scanText(
      maskProtected(
        out,
        computeProtectedRanges({
          text: out,
          disclaimerTexts: input.disclaimerTexts,
          outletNames: input.outletNames,
        }),
      ),
      resolved.patternIds,
      input.lensConstraints === undefined
        ? undefined
        : new Map(makeLensConstraintRules(input.lensConstraints).map((r) => [r.patternId, r])),
    ),
  )

  const record: SlopChangeRecord = {
    version: 1,
    filteredAt,
    configName: config.name,
    surface: input.surface,
    disabled: false,
    declaredPatterns: resolved.declared,
    words: countWords(out),
    shippedFired,
    // ENG-448 — the writer's text, kept only where it cannot be recovered any other way.
    //
    // `stages === 'deterministic'` is the ARTICLE seam's signature (KTD3): it is the one call that
    // deliberately stops before the sentence rewrite, because the enforcement loop is the repairer
    // there. On that path a swaps-only run leaves no other copy of the pre-filter text — the loop
    // stores `originalText` only when IT edits, and the shipped body has since gained a Sources
    // footnote and inline images, which move every offset the record's edits refer to.
    //
    // Conditional on the text actually changing, so a clean article stores nothing.
    ...(input.stages === 'deterministic' && deterministic.text !== input.text
      ? { preSwapText: input.text }
      : {}),
    fired: firedCounts([
      ...deterministic.applied.map((e) => ({ patternId: e.patternId }) as SlopFlag),
      ...deterministic.skipped.map((s) => ({ patternId: s.patternId }) as SlopFlag),
    ]),
    edits,
    refusals,
    unfiltered,
    rewrites: { attempted, applied, refused, failed, cappedOut },
    observations,
  }

  return { text: out, changed: out !== input.text, record }
}

/**
 * The deterministic stage's structural candidates carry offsets into the PRE-edit text. Remap them
 * onto the post-edit string by shifting each by the net length change of every edit before it.
 *
 * A candidate that overlaps an applied edit is dropped: the sentence it referred to no longer
 * exists in the form the flag described.
 */
function remapCandidates(deterministic: DeterministicResult): SlopFlag[] {
  const applied = [...deterministic.applied].sort((a, b) => a.start - b.start)
  const out: SlopFlag[] = []
  for (const flag of deterministic.structuralCandidates) {
    if (applied.some((e) => flag.start < e.end && flag.end > e.start)) continue
    const drift = applied
      .filter((e) => e.end <= flag.start)
      .reduce((n, e) => n + (e.after.length - (e.end - e.start)), 0)
    out.push({ ...flag, start: flag.start + drift, end: flag.end + drift })
  }
  return out
}

/**
 * The residual measurement's entry point (R21).
 *
 * Runs at FULL AGGRESSION — every rule auto-fixing — because the residual answers "what would the
 * shipped stages remove", and R28's detect-only list is a deployment gate rather than a property of
 * the transform. Deterministic only: the structural stage needs a provider, and a residual that
 * costs one model call per flagged sentence across 914 pieces is not a measurement anyone reruns.
 * The report labels which half produced it.
 */
export function filterForBaseline(text: string): string {
  const resolved = resolveRuleSet({ surface: 'written', config: FULL_AGGRESSION_CONFIG })
  return runDeterministicStage({
    text,
    patternIds: resolved.patternIds,
    detectOnly: [],
    disclaimerTexts: [],
    outletNames: [],
  }).text
}
