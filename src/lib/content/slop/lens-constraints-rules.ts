/**
 * The four lens-derived constraints, as filter rules (ENG-245).
 *
 * ─── What this ships as: DETECT-ONLY ───
 *
 * These four are registered, catalogued and scanned — and, like the other 27 patterns, they are in
 * `SHIPPED_SLOP_CONFIG.detectOnly`, so they record instances and edit nothing. An earlier revision
 * of this unit exempted them so they could reach the structural rewriter. Review found that the
 * exemption could not have delivered what it claimed, so it was withdrawn rather than shipped:
 *
 *   - `lens-paragraph-too-long` is NOT ROUTABLE. Its flag spans a whole paragraph, and the only
 *     path from a structural flag to an edit is `selectSentencesToRewrite` → `sentenceFor`, which
 *     requires the flag to be CONTAINED IN ONE `splitSentences` span. A paragraph that exceeds the
 *     sentence-count limit spans several by definition, so the flag was always dropped. Exempting
 *     it changed only the label written to the change record.
 *   - `lens-body-question` and `lens-body-exclamation` are inert at `HOUSE_DEFAULT_CONSTRAINTS`,
 *     which sets `forbidBodyQuestions` and `forbidBodyExclamations` to FALSE. Nothing in production
 *     passes `lensConstraints` yet, so both rules return `[]` on every call. For these two the lens
 *     is the on-switch, not merely the numbers.
 *
 * So of four rules the exemption nominally enabled, exactly one could act. Turning on enforcement
 * is a separate change that has to carry its own evidence; see the KNOWN GAPS block below for the
 * list it must close first.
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
 * ─── Position-awareness is required, not a refinement ───
 *
 * The lens exempts the closing engagement prompt from the no-questions rule, and headlines from the
 * no-exclamations rule. A rule that ignores those flags the newsletter CTA on every single piece —
 * and the spike's blind arm, which had no such exemption, deleted that CTA 30 times out of 30.
 *
 * `DerivedConstraints` carries the exemption the lens actually STATED (`questionExemption`, e.g.
 * "the closing engagement prompt"), but as prose for the writer's prompt — it is not a machine
 * -checkable position. So these rules approximate it structurally: the last two paragraphs, which is
 * the prompt plus the CTA that follows it in every live lens.
 *
 * ─── KNOWN GAPS (enforcement must close these before `detectOnly` is narrowed) ───
 *
 * FALSE NEGATIVES — this scanner does not see:
 *   1. The trailing carve-out applies to ALL FOUR rules, though the lens exempts only questions
 *      (and headlines, which `paragraphsOf` already drops). A 27-word sentence in the last two
 *      paragraphs is never flagged, on any surface. Scoping it per rule is a behaviour change and
 *      is deferred with the rest of enforcement.
 *   2. The carve-out is positional, so a trailing structure — the `Sources:` footnote that
 *      `appendFootnoteToTextContent` appends, a disclaimer, a byline — shifts the window and puts
 *      the closing engagement prompt back into the scanned set.
 *   3. Word counts are taken on the MASKED copy (`maskProtected` fills protected spans with NUL),
 *      where a whole quotation, link target or outlet name counts as ONE token. A 30-word sentence
 *      carrying a quoted clause can measure 16 and not flag. Re-expanding the run at an assumed
 *      chars-per-word rate was tried and reverted: a link target is genuinely one token but 60–90
 *      characters of mask, so an 8-word sentence with a URL expanded past the limit and flagged.
 *      Under-counting is the safe direction, and such a sentence would be refused by
 *      `protectedRangeGuard` before any edit anyway — this bounds the RECORD, not the transform.
 *   4. An unterminated or stray fence line (```` ``` ````, `~~~`) suppresses every paragraph after
 *      it, for all four rules. Safe for edits, silent for the record.
 *
 * FALSE POSITIVE — the one direction that costs something:
 *   5. `bodyBlocks` floors at one paragraph, so a ONE-paragraph field that IS the closing
 *      engagement prompt ("Ready to start? Subscribe today!") is scanned rather than exempted.
 *      The QUESTION and EXCLAMATION halves are inert today, because the house defaults forbid
 *      neither — but they go live the moment a client lens sets either, and pointing the rewriter
 *      at the CTA is exactly what the spike's blind arm did, 30 pieces out of 30. The
 *      SENTENCE-LENGTH half is live at house defaults right now: a single-paragraph over-limit CTA
 *      does flag. Scoping the carve-out per rule, as the spike scorer does, is the fix; it is
 *      deferred with the rest of enforcement.
 *
 * NOT ROUTABLE — detected, but no repair path exists:
 *   6. `lens-paragraph-too-long`, per the top of this comment. Enforcement needs either a
 *      paragraph-scoped rewrite request or a flag anchored to one sentence of the paragraph.
 *
 * UNPROVEN — the enforcement path itself:
 *   7. The rewriter is never told the numeric limit and the result is never re-scored, so a
 *      "fix" that comes back longer passes every guard and logs as an enforcement edit.
 *   8. `filterText` spends its rewrite budget while splicing right-to-left, so a saturated cap
 *      systematically spends on the END of a piece and drops the lead.
 *   9. ALL FOUR are `audience_agnostic`, so all four sit in the spoken rule set — not just the
 *      exclamation and paragraph rules. `generate-narration.ts` states that no reader-only rule is
 *      present to fire, so nothing there can change a line a listener could not hear; that property
 *      now rests on detect-only as well as on the surface filter it cites.
 *
 * COVERAGE GAP — described, not demonstrated:
 *  10. Production scans the MASKED copy, and `maskProtected` fills a protected range with NUL
 *      INCLUDING its newlines. A multi-paragraph protected range — a blockquote, a fenced block,
 *      the `Sources:` footnote, a multi-paragraph disclaimer — therefore erases the paragraph
 *      separators inside it, so `paragraphsOf`/`fencedRanges`/`bodyBlocks` segment the masked copy
 *      differently from the raw text nearly every test here asserts on. No input has been found
 *      where this changes a flag, so this is a gap in what the tests cover rather than a known bug.
 */

import { LENS_CONSTRAINT_PATTERN_IDS, patternById, type PatternId } from './catalogue'
import { MASK_FILL } from './protected-ranges'
import { splitSentences } from './sentences'
import type { SlopFlag, SlopRule } from './rules'
import {
  HOUSE_DEFAULT_CONSTRAINTS,
  type DerivedConstraints,
} from '../../lens/writer-constraints'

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
 * The lens's carve-out: the CLOSING engagement prompt may ask a question.
 *
 * Taken as the last two paragraphs — the prompt itself plus the newsletter CTA that follows it.
 * The floor is ONE, matching the spike scorer this rule set is measured against: an earlier
 * revision floored at zero, so any text of two or fewer paragraphs was scanned not at all. That is
 * the shape of every field-level seam (a carousel slide, a storyboard headline, a podcast dialogue
 * turn, a scene narration), so the rules were inert on six of the eight live seams.
 */
function bodyBlocks(paras: Block[]): Block[] {
  if (paras.length === 0) return paras
  return paras.slice(0, Math.max(1, paras.length - 2))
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

/**
 * Build the four rules for one client's constraints.
 *
 * `constraints` must come from `resolveWriterConstraints(row).constraints` — the operator-confirmed
 * value — never from `deriveConstraintsFromLens`. Absent, the caller passes house defaults; note
 * that the house defaults leave both `forbid*` flags false, so two of the four are then inert.
 */
export function makeLensConstraintRules(constraints: DerivedConstraints): SlopRule[] {
  const sentenceRule: SlopRule = {
    patternId: 'lens-sentence-too-long',
    scan(text) {
      const flags: SlopFlag[] = []
      for (const para of bodyBlocks(paragraphsOf(text))) {
        for (const s of sentencesOf(para)) {
          if (wordCount(s.text) > constraints.maxSentenceWords) {
            flags.push(
              constraintFlag('lens-sentence-too-long', text, s.start, s.start + s.text.length),
            )
          }
        }
      }
      return flags
    },
  }

  const paragraphRule: SlopRule = {
    patternId: 'lens-paragraph-too-long',
    scan(text) {
      const flags: SlopFlag[] = []
      for (const para of bodyBlocks(paragraphsOf(text))) {
        if (sentencesOf(para).length > constraints.maxParagraphSentences) {
          flags.push(
            constraintFlag('lens-paragraph-too-long', text, para.start, para.start + para.text.length),
          )
        }
      }
      return flags
    },
  }

  const questionRule: SlopRule = {
    patternId: 'lens-body-question',
    scan(text) {
      if (!constraints.forbidBodyQuestions) return []
      const flags: SlopFlag[] = []
      for (const para of bodyBlocks(paragraphsOf(text))) {
        for (const s of sentencesOf(para)) {
          if (s.text.includes('?')) {
            flags.push(constraintFlag('lens-body-question', text, s.start, s.start + s.text.length))
          }
        }
      }
      return flags
    },
  }

  const exclamationRule: SlopRule = {
    patternId: 'lens-body-exclamation',
    scan(text) {
      if (!constraints.forbidBodyExclamations) return []
      const flags: SlopFlag[] = []
      // Headings are already excluded by `paragraphsOf`, which is the lens's headline carve-out.
      for (const para of bodyBlocks(paragraphsOf(text))) {
        for (const s of sentencesOf(para)) {
          if (s.text.includes('!')) {
            flags.push(
              constraintFlag('lens-body-exclamation', text, s.start, s.start + s.text.length),
            )
          }
        }
      }
      return flags
    },
  }

  return [sentenceRule, paragraphRule, questionRule, exclamationRule]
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
