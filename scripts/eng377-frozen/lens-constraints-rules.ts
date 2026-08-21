/**
 * FROZEN COPY — ENG-377 measurement only. DO NOT EDIT, DO NOT IMPORT FROM `src/`.
 *
 * A byte copy of `src/lib/content/slop/lens-constraints-rules.ts` as it stood at commit 7c0d7663,
 * i.e. BEFORE the citation-marker boundary fix, with two changes and only two:
 *   - `./sentences` still resolves relatively — to `./sentences.ts` in THIS directory, the frozen
 *     pre-fix splitter. That redirect is the entire point of the copy: this module hardwires its
 *     splitter import, so a copy of the boundary logic alone could not drive the real read path.
 *   - every other import is repointed at `@/…` so the copy shares one definition of catalogue,
 *     protected ranges, rules and writer constraints with production (KTD3).
 *
 * It exists so `scripts/eng377-splitter-before-after.ts` can run the counter's and the enforcement
 * loop's read paths through the OLD boundary rule and the NEW one over the same stored bodies. It
 * is measurement scaffolding with a finished job: once the recorded before/after in
 * `docs/analysis/2026-08-22-eng377-splitter-before-after.md` is accepted, nothing should read this
 * again. Do not "keep it in sync" — a frozen copy that drifts is not frozen.
 */
/**
 * The four lens-derived constraints, as filter rules (ENG-245) — and, since ENG-250 (U14), the
 * scan behind the enforcement annotation loop.
 *
 * ─── What this ships as: detect-only IN THE FILTER; ACTING at the writer text seam ───
 *
 * These four are registered, catalogued and scanned — and, like the other 27 patterns, they stay
 * in `SHIPPED_SLOP_CONFIG.detectOnly`, so `filterText` records instances and edits nothing,
 * anywhere. That is deliberate and load-bearing: ENG-245's withdrawn exemption would have routed
 * them to the structural span-rewriter, and every reason it was withdrawn still stands —
 *
 *   - `lens-paragraph-too-long` is NOT ROUTABLE through the filter. Its flag spans a whole
 *     paragraph, and the only path from a structural flag to a filter edit is
 *     `selectSentencesToRewrite` → `sentenceFor`, which requires containment in ONE
 *     `splitSentences` span. A paragraph over the sentence-count limit spans several by
 *     definition, so the flag was always dropped.
 *   - `lens-body-question` and `lens-body-exclamation` are inert at `HOUSE_DEFAULT_CONSTRAINTS`
 *     (both `forbid*` flags FALSE). For these two the lens is the on-switch, not merely the
 *     numbers — and 0/126 lens versions carry confirmed constraints today (U15 is the adoption
 *     unit), so at ship time they act nowhere until confirmations land.
 *
 * ENFORCEMENT runs beside the filter instead (KD15): `enforce-constraints.ts` consumes
 * {@link measureLensViolations}, annotates the whole piece — rule, measured value, numeric limit,
 * verbatim span — and drives the measured F3 rewrite loop at the ONE seam
 * `SEAM_EDITABLE_PATTERN_IDS` names (`pipeline-text`, R44), behind a furniture-fidelity gate and
 * the `CONSTRAINT_ENFORCEMENT_ENABLED` kill switch. Whole-piece annotation is what dissolves the
 * routability problem above.
 *
 * ─── Why they are built per call instead of living in RULES ───
 *
 * `SlopRule.scan(text)` takes only text, and these need thresholds — 20 words, 4 sentences — that
 * belong to the client. So they are constructed per call from resolved constraints and passed to
 * `scanText` as overrides. `RULES` stays static for the 27 classifying patterns, and registers
 * these four at house defaults so `ruleFor` resolves every catalogue id.
 *
 * WHERE THE THRESHOLDS MUST COME FROM: `resolveWriterConstraints(row).constraints`, which is the
 * operator-confirmed value. NOT `deriveConstraintsFromLens`, which the plan forbids for this caller
 * in as many words — its regex extraction gets 24 of 45 realistic lens lines wrong, five of them
 * inventing a limit the client never stated. That is survivable as a pre-fill on a card a person
 * checks, and is not survivable here.
 *
 * ─── Why these four are measurements, not classifications ───
 *
 * The reason the 27 classifying patterns are detect-only, recorded in `config.ts`, is that they
 * were scored against a human corpus that turned out contaminated, and "a contaminated corpus is
 * worse than none". That argument is about LEARNED CLASSIFICATION — a rule guessing whether prose
 * sounds machine-written inherits its corpus's false-positive rate.
 *
 * These four COUNT: words in a sentence, sentences in a paragraph. There is no corpus and no
 * training, so there is no false-positive rate to inherit. That distinction is why they are a
 * candidate for enforcement later; it is not by itself sufficient, as the gaps below show.
 *
 * ─── Segmentation: ONE definition of a sentence, not two ───
 *
 * Sentence boundaries come from `splitSentences` in `./sentences` — the same offset-carrying
 * splitter `filter.ts` uses to choose a rewrite target. An earlier revision hand-rolled a second
 * splitter here, and the two disagreed in ways that were invisible because each was self-consistent:
 * a sentence containing `RM 2.5 billion` was never flagged at any length (the regex could not match
 * across the decimal, so the leading clause was silently discarded), `Dr. Ali met Mr. Bakar at St.
 * Mary Hospital.` counted as five sentences, and a sentence ending `**bold.**` was skipped entirely.
 * Reusing the canonical splitter fixes all three and makes flag/target containment true by
 * construction rather than by coincidence.
 *
 * ─── Position-awareness is required, not a refinement — and it is PER RULE (KTD17) ───
 *
 * The lens exempts the closing engagement prompt from the no-questions rule, and headlines from the
 * no-exclamations rule. A rule that ignores those flags the newsletter CTA on every single piece —
 * and the spike's blind arm, which had no such exemption, deleted that CTA 30 times out of 30.
 *
 * `DerivedConstraints` carries the exemption the lens actually STATED (`questionExemption`, e.g.
 * "the closing engagement prompt"), but as prose for the writer's prompt — it is not a machine
 * -checkable position. So the question/exclamation rules approximate it structurally: the last two
 * paragraphs, which is the prompt plus the CTA that follows it in every live lens.
 *
 * The carve-out covers the QUESTION and EXCLAMATION rules ONLY. The lens does not exempt the
 * closing paragraphs from the sentence- or paragraph-length rules, so those two scan EVERY
 * paragraph — the same per-rule scoping the spike scorer (`scoreViolations` v2) applies, and the
 * closure of old KNOWN GAP 1 (a 27-word sentence in the last two paragraphs was never flagged).
 *
 * The exemption window floors at ZERO for the two carve-out rules: a one- or two-paragraph field
 * sits entirely inside the closing window and is exempt from questions/exclamations. That is the
 * closure of old KNOWN GAP 5 — a single-paragraph field that IS the CTA ("Ready to start?
 * Subscribe today!") used to be scanned, and pointing the rewriter at the CTA is exactly what the
 * spike's blind arm did, 30 pieces out of 30. This deliberately diverges from the spike SCORER,
 * which floors at one so its measurement cannot report a blind zero on short pieces: an instrument
 * errs toward counting, an enforcement scanner errs toward never touching the CTA. The cost is an
 * under-RECORD on one- and two-paragraph fields (a genuine body question there goes unlogged),
 * which is the safe direction; the length rules still scan those fields in full.
 *
 * ─── KNOWN GAPS (bounds the enforcement unit ships WITH — each suppresses enforcement, none can
 *      cause a wrong edit; U14 closed 1 and 5, dissolved 6–8, and R44 answers 9) ───
 *
 *   1. CLOSED (KTD17): the carve-out is per rule now — see above.
 *   2. The carve-out is positional, so a trailing structure — the `Sources:` footnote that
 *      `appendFootnoteToTextContent` appends, a disclaimer, a byline — shifts the window and puts
 *      the closing engagement prompt back into the scanned set. At the ONE seam that enforces
 *      (`pipeline-text`), the loop runs BEFORE the footnote is appended, so the window there is
 *      genuinely the prompt + CTA; elsewhere this remains a record-side bound.
 *   3. Word counts are taken on the MASKED copy (`maskProtected` fills protected spans with NUL),
 *      where a whole quotation, link target or outlet name counts as ONE token. A 30-word sentence
 *      carrying a quoted clause can measure 16 and not flag. Re-expanding the run at an assumed
 *      chars-per-word rate was tried and reverted: a link target is genuinely one token but 60–90
 *      characters of mask, so an 8-word sentence with a URL expanded past the limit and flagged.
 *      Under-counting SUPPRESSES enforcement (a violation goes unannotated and the sentence is
 *      left alone) and never causes a wrong edit — the safe direction, kept deliberately.
 *   4. An unterminated or stray fence line (```` ``` ````, `~~~`) suppresses every paragraph after
 *      it, for all four rules. Same direction as gap 3: enforcement goes quiet, nothing is edited
 *      that should not be.
 *   5. CLOSED (KTD17): the floor-at-one false positive is gone — see the carve-out note above.
 *   6. DISSOLVED (KD15/U14): `lens-paragraph-too-long` needed a repair path; the enforcement loop
 *      annotates the WHOLE piece (`enforce-constraints.ts`), so `selectSentencesToRewrite`
 *      containment never applies and a whole-paragraph flag is as actionable as any other.
 *   7. DISSOLVED (KD15/U14): the loop's annotation carries the numeric limit and the measured
 *      value, and the result is re-scanned; a "fix" that comes back still violating ships the
 *      ORIGINAL with the attempt recorded.
 *   8. DISSOLVED (KD15/U14): the loop makes ONE whole-piece call per pass — there is no
 *      right-to-left splice budget to spend, so the lead is annotated with the same priority as
 *      the tail.
 *   9. ALL FOUR are `audience_agnostic`, so all four sit in the spoken rule set. R44 answers this:
 *      enforcement acts at the writer TEXT seam only (`SEAM_EDITABLE_PATTERN_IDS` names
 *      `pipeline-text` alone); spoken, graphic and carousel seams stay detect-only, so nothing can
 *      change a line a listener could not hear.
 *
 * COVERAGE GAP — described, not demonstrated:
 *  10. Production scans the MASKED copy, and `maskProtected` fills a protected range with NUL
 *      INCLUDING its newlines. A multi-paragraph protected range — a blockquote, a fenced block,
 *      the `Sources:` footnote, a multi-paragraph disclaimer — therefore erases the paragraph
 *      separators inside it, so `paragraphsOf`/`fencedRanges` segment the masked copy differently
 *      from the raw text nearly every test here asserts on. No input has been found where this
 *      changes a flag, so this is a gap in what the tests cover rather than a known bug — and like
 *      gaps 3 and 4 it can only SUPPRESS a flag (merge scannable paragraphs into a masked run),
 *      never point an edit at the wrong prose.
 */

import { LENS_CONSTRAINT_PATTERN_IDS, patternById, type PatternId } from '@/lib/content/slop/catalogue'
import { MASK_FILL } from '@/lib/content/slop/protected-ranges'
import { splitSentences } from './sentences'
import type { SlopFlag, SlopRule } from '@/lib/content/slop/rules'
import {
  HOUSE_DEFAULT_CONSTRAINTS,
  type DerivedConstraints,
} from '@/lib/lens/writer-constraints'

/** Re-exported from the catalogue, which owns the list. Kept here for existing importers. */
export { LENS_CONSTRAINT_PATTERN_IDS }

/**
 * Paragraphs, with their offsets into the original text.
 *
 * Headings, list items, blockquotes and fenced code are EXCLUDED — a heading is not a paragraph and
 * a list item is not a sentence, and counting them produces flags the writer cannot act on.
 */
interface Block {
  readonly text: string
  readonly start: number
}

/** Character ranges covered by fenced code, including the fences themselves. */
function fencedRanges(text: string): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = []
  const fence = /^[ \t]*(`{3,}|~{3,})/gm
  let open: number | null = null
  let m: RegExpExecArray | null
  while ((m = fence.exec(text)) !== null) {
    if (open === null) open = m.index
    else {
      ranges.push({ start: open, end: m.index + m[0].length })
      open = null
    }
  }
  // An unterminated fence protects everything after it — the safe direction for a scanner.
  if (open !== null) ranges.push({ start: open, end: text.length })
  return ranges
}

/**
 * Split into paragraph blocks, carrying TRUE offsets.
 *
 * The separator is matched, not assumed. An earlier revision advanced a cursor by `raw.length + 2`
 * while splitting on `/\n\s*\n/`, which also matches `\n\n\n`, `\n \n`, `\n\t\n` and `\r\n\r\n`.
 * Every block after the first wider separator was shifted, cumulatively — and because the flag's
 * own `match` was sliced from the same wrong offsets, the flag was self-consistent and nothing
 * downstream could notice. The drifted span then failed `sentenceFor`'s containment check, so the
 * rules silently stopped firing for the rest of the body.
 */
function paragraphsOf(text: string): Block[] {
  const blocks: Block[] = []
  const fenced = fencedRanges(text)
  const separator = /\n\s*\n/g

  const push = (raw: string, rawStart: number) => {
    const body = raw.trim()
    if (!body) return
    const start = rawStart + (raw.length - raw.trimStart().length)
    if (fenced.some((r) => start >= r.start && start < r.end)) return
    if (/^#{1,6}\s/.test(body)) return
    if (/^[-*+]\s/.test(body) || /^\d+[.)]\s/.test(body)) return
    if (/^>/.test(body)) return
    if (/^(`{3,}|~{3,})/.test(body)) return
    blocks.push({ text: body, start })
  }

  let cursor = 0
  let m: RegExpExecArray | null
  while ((m = separator.exec(text)) !== null) {
    push(text.slice(cursor, m.index), cursor)
    cursor = m.index + m[0].length
  }
  push(text.slice(cursor), cursor)
  return blocks
}

/**
 * Sentence spans inside a block, offset into the original text.
 *
 * `splitSentences` is the canonical splitter — abbreviations, initials, decimals, closing quotes
 * and brackets — and is the one `filter.ts` uses to pick a rewrite target, so a flag built on it is
 * containable by construction.
 */
function sentencesOf(block: Block): Block[] {
  return splitSentences(block.text).map((s) => ({
    text: block.text.slice(s.start, s.end),
    start: block.start + s.start,
  }))
}

/**
 * Words in a span. A masked run counts as ONE token, and that is deliberate — see KNOWN GAP 3.
 *
 * A prior revision re-expanded a NUL run at an assumed characters-per-word rate, to stop a quoted
 * clause reading as a single word. That reversed the error into the dangerous direction: a link
 * TARGET is one token in the prose but 60–90 characters of mask, so an 8-word sentence carrying one
 * URL expanded past the 20-word limit and flagged. Erring generous is the safe direction here — a
 * missed violation costs one long sentence, a false one points the rewriter at real copy.
 */
function wordCount(s: string): number {
  return s.replace(/[#*_`>]/g, '').split(/\s+/).filter(Boolean).length
}

/**
 * The lens's carve-out: the CLOSING engagement prompt may ask a question (KTD17).
 *
 * Taken as the last two paragraphs — the prompt itself plus the newsletter CTA that follows it.
 * Applied to the QUESTION and EXCLAMATION rules ONLY; the length rules scan every paragraph (see
 * the header's per-rule section). The floor is ZERO: a one- or two-paragraph field sits entirely
 * inside the closing window, which is what keeps the rewriter off a single-paragraph CTA field —
 * the closure of old KNOWN GAP 5. An earlier revision floored at one so field-level seams would be
 * scanned at all; that job now belongs to the length rules, which scan those fields in full.
 */
function outsideClosingCarveOut(paras: Block[]): Block[] {
  return paras.slice(0, Math.max(0, paras.length - 2))
}

/**
 * Build a flag, deriving disposition from the CATALOGUE rather than asserting it.
 *
 * This mirrors `rules.ts`'s `makeFlag` invariant, which these rules cannot call directly without
 * creating an import cycle (`rules.ts` imports this module for `LENS_CONSTRAINT_RULES`). Hardcoding
 * `disposition: 'structural'` here meant the catalogue and the flag could disagree silently: a
 * one-word edit to `'mechanical'` plus a `replacement` would have made the deterministic stage
 * DELETE every over-limit sentence, with the whole suite still green.
 *
 * Exported ONLY so a test can call it with a mechanical pattern id and prove the throw fires.
 * Without that test the catalogue read is not load-bearing: replacing it with a hardcoded
 * `'structural'` left the whole suite green, because every id it is called with is structural today.
 * A guard that only holds while nothing has changed is not a guard.
 */
export function constraintFlag(
  patternId: PatternId,
  text: string,
  start: number,
  end: number,
): SlopFlag {
  const repair: 'mechanical' | 'structural' = patternById(patternId).repair
  if (repair !== 'structural') {
    throw new Error(
      `${patternId} must be catalogued 'structural' — there is no deterministic replacement for a sentence that is too long (R3/R25)`,
    )
  }
  // `repair`, not a repeated literal. Returning `'structural'` here would have been an assertion
  // beside a hardcode, and deleting the read above would then have changed nothing — the guard has
  // to be load-bearing to be a guard.
  return { patternId, match: text.slice(start, end), start, end, disposition: repair }
}

/** The four rules' violation kinds, in the vocabulary the enforcement spike's annotation used. */
export type LensViolationKind =
  | 'sentence_length'
  | 'paragraph_length'
  | 'body_question'
  | 'body_exclamation'

/**
 * One measured violation — a flag PLUS the number the annotation loop needs (ENG-250/KD15).
 *
 * The F3 annotation names each violation's rule, its MEASURED value and the numeric limit; a bare
 * `SlopFlag` carries none of that. Produced by {@link measureLensViolations}, which is the same
 * walk the rules run — one instrument, so the loop's re-scan and the filter's record cannot
 * disagree about what violates.
 */
export interface LensViolation {
  readonly patternId: (typeof LENS_CONSTRAINT_PATTERN_IDS)[number]
  readonly kind: LensViolationKind
  readonly start: number
  readonly end: number
  /** The offending span, sliced from the SCANNED string. A caller that scanned a masked copy
   *  should re-slice `[start, end)` from the original before quoting it to a model. */
  readonly text: string
  /** Words / sentences for the counting rules; null for the forbid rules. */
  readonly measured: number | null
  /** The limit for the counting rules; null for the forbid rules (the forbid IS the limit). */
  readonly limit: number | null
}

/**
 * The one walk behind both consumers: the filter rules below and the enforcement loop's
 * annotate/re-scan. Applies the per-rule carve-out (KTD17): length rules over every paragraph,
 * question/exclamation rules outside the closing window only, both forbid rules gated on the
 * client's own flags.
 */
export function measureLensViolations(
  text: string,
  constraints: DerivedConstraints,
): LensViolation[] {
  const out: LensViolation[] = []
  const paras = paragraphsOf(text)

  for (const para of paras) {
    const sentences = sentencesOf(para)
    if (sentences.length > constraints.maxParagraphSentences) {
      out.push({
        patternId: 'lens-paragraph-too-long',
        kind: 'paragraph_length',
        start: para.start,
        end: para.start + para.text.length,
        text: para.text,
        measured: sentences.length,
        limit: constraints.maxParagraphSentences,
      })
    }
    for (const s of sentences) {
      const words = wordCount(s.text)
      if (words > constraints.maxSentenceWords) {
        out.push({
          patternId: 'lens-sentence-too-long',
          kind: 'sentence_length',
          start: s.start,
          end: s.start + s.text.length,
          text: s.text,
          measured: words,
          limit: constraints.maxSentenceWords,
        })
      }
    }
  }

  if (constraints.forbidBodyQuestions || constraints.forbidBodyExclamations) {
    for (const para of outsideClosingCarveOut(paras)) {
      for (const s of sentencesOf(para)) {
        if (constraints.forbidBodyQuestions && s.text.includes('?')) {
          out.push({
            patternId: 'lens-body-question',
            kind: 'body_question',
            start: s.start,
            end: s.start + s.text.length,
            text: s.text,
            measured: null,
            limit: null,
          })
        }
        if (constraints.forbidBodyExclamations && s.text.includes('!')) {
          out.push({
            patternId: 'lens-body-exclamation',
            kind: 'body_exclamation',
            start: s.start,
            end: s.start + s.text.length,
            text: s.text,
            measured: null,
            limit: null,
          })
        }
      }
    }
  }

  return out.sort((a, b) => a.start - b.start || a.end - b.end)
}

/**
 * Where the closing carve-out window begins in `text`, or null when nothing is scannable.
 *
 * Exported for the enforcement loop's repair partition (#542 review F15): closing-block LENGTH
 * violations are RECORDED but never handed to the rewriter — the parity re-check's residue
 * analysis showed the preservation instruction correctly refusing to strip lens-mandated CTA
 * furniture, so asking for that repair only burns passes. Same window as the question/exclamation
 * carve-out ({@link outsideClosingCarveOutStart}'s slice), same segmentation as the rules — pass
 * the SAME string the scan measured (the masked copy) or the windows drift.
 */
export function closingCarveOutStart(text: string): number | null {
  const paras = paragraphsOf(text)
  if (paras.length === 0) return null
  return paras[Math.max(0, paras.length - 2)]!.start
}

/**
 * Build the four rules for one client's constraints.
 *
 * `constraints` must come from `resolveWriterConstraints(row).constraints` — the operator-confirmed
 * value — never from `deriveConstraintsFromLens`. Absent, the caller passes house defaults; note
 * that the house defaults leave both `forbid*` flags false, so two of the four are then inert.
 *
 * Each rule's `scan` delegates to {@link measureLensViolations} and keeps its own id's rows, so a
 * rule and the enforcement loop's annotation can never disagree about a span — they are literally
 * the same walk. `constraintFlag` still builds every flag, so the catalogue-disposition guard
 * stays on the path.
 */
export function makeLensConstraintRules(constraints: DerivedConstraints): SlopRule[] {
  const scanFor = (
    id: (typeof LENS_CONSTRAINT_PATTERN_IDS)[number],
    text: string,
  ): SlopFlag[] =>
    measureLensViolations(text, constraints)
      .filter((v) => v.patternId === id)
      .map((v) => constraintFlag(id, text, v.start, v.end))

  return LENS_CONSTRAINT_PATTERN_IDS.map((id) => ({
    patternId: id,
    scan: (text: string) => scanFor(id, text),
  }))
}

/**
 * The four at house defaults, for `RULES`.
 *
 * `rules.ts` spreads these into its static list so `ruleFor` resolves every catalogue id. A caller
 * holding a client's resolved constraints builds its own set with {@link makeLensConstraintRules}
 * and passes it to `scanText` as overrides.
 */
export const LENS_CONSTRAINT_RULES: readonly SlopRule[] =
  makeLensConstraintRules(HOUSE_DEFAULT_CONSTRAINTS)
