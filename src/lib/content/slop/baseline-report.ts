/**
 * ENG-126 U1 — the baseline instrument (R20, R21, R28, KTD2).
 *
 * The scoring and reporting logic lives here rather than in `scripts/slop-baseline.ts` for one
 * reason: it is the instrument, and an instrument nobody can test returns a plausible number
 * instead of failing. The script does I/O — Supabase, files, argv — and nothing else.
 *
 * WHAT THIS CAN AND CANNOT TELL YOU
 * ---------------------------------
 * The residual figure is produced by importing the very module the filter runs (KTD2), so it
 * measures the filter's COVERAGE OF ITS OWN CATALOGUE. It cannot come back against the plan. R28's
 * false-positive arm can, which is why both numbers are reported side by side and why the report
 * refuses to print a residual without saying so.
 *
 * Both absolute counts are FLOORS, not rates: what is documented, not what exists.
 *
 * SCOPED TO THE CLASSIFYING PATTERNS. ENG-245 added four lens-derived MEASUREMENTS to the
 * catalogue; they are not AI tells, so they are excluded from this instrument by default. Letting
 * them into the residual or the human-vs-generated comparison would move a pre-registered gate —
 * long sentences are common in human copy, so a measurement rule would score as "fires harder on
 * human than on generated" and say nothing about tells.
 */

import { STRUCTURAL_SOURCES_MARKER } from '../sources'
import { patternById, type PatternId } from './catalogue'
import { CLASSIFYING_PATTERN_IDS } from './catalogue'
import { countWords, flagsPerThousandWords, scanText, type FlagDisposition, type SlopFlag } from './rules'

// ── corpus extraction (moved out of scripts/slop-pilot.ts so both scripts share one definition) ──

/** Rows whose `content` is one of these carry their copy elsewhere; the string is a marker. */
export const CONTENT_SENTINELS = new Set(['CAROUSEL_FORMAT', 'INFOGRAPHIC_FORMAT'])

export function fromStructured(content: unknown): string {
  if (typeof content === 'string') return CONTENT_SENTINELS.has(content.trim()) ? '' : content
  if (!content || typeof content !== 'object') return ''
  const parts: string[] = []
  const walk = (v: unknown, depth = 0) => {
    if (depth > 6) return
    if (typeof v === 'string') {
      if (v.length > 40 && !CONTENT_SENTINELS.has(v.trim())) parts.push(v)
      return
    }
    if (Array.isArray(v)) {
      v.forEach((x) => walk(x, depth + 1))
      return
    }
    if (v && typeof v === 'object') {
      for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
        if (k === 'generation_meta' || k === 'quality_checks' || k.endsWith('_url')) continue
        walk(val, depth + 1)
      }
    }
  }
  walk(content)
  return parts.join('\n\n')
}

export function fromCarousel(carouselCopy: unknown): string {
  if (!carouselCopy || typeof carouselCopy !== 'object') return ''
  const cc = carouselCopy as { caption?: unknown; slides?: unknown }
  const parts: string[] = []
  if (typeof cc.caption === 'string') parts.push(cc.caption)
  for (const slide of Array.isArray(cc.slides) ? cc.slides : []) {
    const content = (slide as { content?: unknown } | null)?.content
    if (content && typeof content === 'object') {
      for (const v of Object.values(content as Record<string, unknown>)) if (typeof v === 'string') parts.push(v)
    }
  }
  return parts.join('\n\n')
}

/**
 * Drop the Sources footnote before scoring.
 *
 * PRODUCTION FIDELITY, not tidiness. The filter is inserted BETWEEN the placeholder strip and the
 * footnote append (KTD5), so the string it scans never contains a footnote — but every stored body
 * in the frozen sample does. Scoring it measures a region production will never scan, and the
 * numbered citation lines are what made the fragmentation rule the top-firing rule in the first
 * audit of this instrument.
 */
export function stripAppendedSourcesFootnote(text: string): string {
  const at = text.indexOf(STRUCTURAL_SOURCES_MARKER)
  return at === -1 ? text : text.slice(0, at)
}

/**
 * Which prompt the piece came out of. Verified at 661633cd: `WRITING_QUALITY_RULES` is interpolated
 * into the blog/LinkedIn/newsletter/tweet-thread prompts only. Kept because the A/B that closed
 * ENG-126 turned on this split.
 */
const RULED_SPECS = new Set(['Blog Post Long', 'Blog Post Short', 'LinkedIn Post', 'Newsletter'])

export function promptPath(specName: string | null, isCarousel: boolean): string {
  if (isCarousel) return 'carousel prompt — NO rules'
  if (!specName) return 'unknown'
  if (RULED_SPECS.has(specName) || /^Tweet Thread/i.test(specName)) return 'text prompts — rules present'
  if (specName === 'Custom Text' || specName === 'Text Post') return 'freeform prompt — NO rules'
  return `${specName} — other`
}

// ── scoring ─────────────────────────────────────────────────────────────────────────────────────

export interface CorpusPiece {
  readonly id: string
  /** `text` | `graphic` | `audio` | `video` | `unknown` for generated pieces; a workspace slug for the human corpus. */
  readonly format: string
  readonly spec: string
  readonly path: string
  readonly text: string
}

export interface ScoredPiece extends CorpusPiece {
  readonly words: number
  readonly flags: readonly SlopFlag[]
}

/**
 * The reader-facing cohorts. Audio and video rows store SSML markup and production direction rather
 * than prose, and the pilot's own report says its numbers for them are unreliable — so they are
 * excluded from every reader-facing claim rather than quietly averaged in.
 */
export const READER_FACING_FORMATS: readonly string[] = ['text', 'graphic']

/** The cohort the second pre-registered stop condition is evaluated against. */
export const STOP_CONDITION_COHORT = 'text'

export function scorePiece(piece: CorpusPiece, patternIds: readonly PatternId[] = CLASSIFYING_PATTERN_IDS): ScoredPiece {
  return { ...piece, words: countWords(piece.text), flags: scanText(piece.text, patternIds) }
}

export interface CohortSummary {
  readonly name: string
  readonly pieces: number
  readonly withAnyTell: number
  readonly tellRate: number
  readonly words: number
  readonly instances: number
  readonly per1000: number
}

export function summariseCohort(name: string, pieces: readonly ScoredPiece[]): CohortSummary {
  const words = pieces.reduce((n, p) => n + p.words, 0)
  const instances = pieces.reduce((n, p) => n + p.flags.length, 0)
  const withAnyTell = pieces.filter((p) => p.flags.length > 0).length
  return {
    name,
    pieces: pieces.length,
    withAnyTell,
    tellRate: pieces.length ? withAnyTell / pieces.length : 0,
    words,
    instances,
    per1000: flagsPerThousandWords(instances, words),
  }
}

export function groupBy(pieces: readonly ScoredPiece[], key: keyof CorpusPiece): CohortSummary[] {
  const groups = new Map<string, ScoredPiece[]>()
  for (const p of pieces) {
    const k = String(p[key])
    const bucket = groups.get(k)
    if (bucket) bucket.push(p)
    else groups.set(k, [p])
  }
  return [...groups.entries()]
    .map(([name, items]) => summariseCohort(name, items))
    .sort((a, b) => b.pieces - a.pieces)
}

export interface RuleRate {
  readonly patternId: PatternId
  readonly instances: number
  readonly pieces: number
  /** Flags per 1,000 words. THE comparator both stop conditions read. */
  readonly per1000: number
}

/**
 * Per-rule flags per 1,000 words over a set of pieces.
 *
 * Length-normalized and per rule, because a per-piece rate saturates: generated text already flags
 * 81.3% of text pieces, a ceiling human copy cannot exceed, so a per-piece comparison between the
 * two corpora could never fire.
 */
export function ruleRates(
  pieces: readonly ScoredPiece[],
  patternIds: readonly PatternId[] = CLASSIFYING_PATTERN_IDS,
): RuleRate[] {
  const words = pieces.reduce((n, p) => n + p.words, 0)
  return patternIds
    .map((patternId) => {
      const instances = pieces.reduce((n, p) => n + p.flags.filter((f) => f.patternId === patternId).length, 0)
      const withRule = pieces.filter((p) => p.flags.some((f) => f.patternId === patternId)).length
      return { patternId, instances, pieces: withRule, per1000: flagsPerThousandWords(instances, words) }
    })
    .sort((a, b) => b.per1000 - a.per1000)
}

export interface DispositionSplit {
  readonly mechanical: number
  readonly ambiguous: number
  readonly structural: number
  readonly total: number
  /** The quantity the second stop condition compares against 0.5. */
  readonly mechanicalFraction: number
}

/** The repair-class split over classified flag INSTANCES — instances, not patterns (R3, R25). */
export function dispositionSplit(pieces: readonly ScoredPiece[]): DispositionSplit {
  const counts: Record<FlagDisposition, number> = { mechanical: 0, ambiguous: 0, structural: 0 }
  for (const p of pieces) for (const f of p.flags) counts[f.disposition] += 1
  const total = counts.mechanical + counts.ambiguous + counts.structural
  return { ...counts, total, mechanicalFraction: total ? counts.mechanical / total : 0 }
}

/**
 * The mechanical fraction under the most generous possible em dash reading — every dash instance
 * counted mechanical, including the ones KTD4 and R25 both refuse.
 *
 * Reported beside the measured fraction so the second stop condition's verdict can be read for
 * robustness rather than taken on trust. If the gate fires at BOTH numbers, no re-reading of the em
 * dash classification reverses it, and the argument moves off that rule entirely.
 */
export function mechanicalFractionUpperBound(pieces: readonly ScoredPiece[]): number {
  const split = dispositionSplit(pieces)
  const nonMechanicalDashes = pieces.reduce(
    (n, p) => n + p.flags.filter((f) => f.patternId === 'em-dash' && f.disposition !== 'mechanical').length,
    0,
  )
  return split.total ? (split.mechanical + nonMechanicalDashes) / split.total : 0
}

/**
 * Em dash sub-classes over a cohort. Reported separately because em dashes are 48% of all flags and
 * their repair class is per instance: a reader deciding the second stop condition needs to see what
 * the classification cost, not just its verdict.
 */
export function emDashSubclasses(pieces: readonly ScoredPiece[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const p of pieces) {
    for (const f of p.flags) {
      if (f.patternId !== 'em-dash') continue
      const key = f.subclass ?? 'unclassified'
      counts[key] = (counts[key] ?? 0) + 1
    }
  }
  return counts
}

// ── stop conditions ─────────────────────────────────────────────────────────────────────────────

export interface StopConditionVerdict {
  readonly name: string
  readonly fired: boolean
  readonly detail: string
}

/**
 * Stop condition 2 — evaluated against U1's own report, before U2 or U3 is built.
 *
 * "Stop before building U3 if fewer than half of the classified flag INSTANCES on the reader-facing
 * text cohort are mechanical." The comparison and the cohort were fixed in the plan before any
 * measurement was read, which is what makes it pre-registered rather than rationalized.
 */
export const MECHANICAL_INSTANCE_FLOOR = 0.5

export function evaluateInstanceStopCondition(split: DispositionSplit): StopConditionVerdict {
  const fired = split.total > 0 && split.mechanicalFraction < MECHANICAL_INSTANCE_FLOOR
  return {
    name: 'instance repair-class split on the reader-facing text cohort',
    fired,
    detail: `${split.mechanical}/${split.total} instances mechanical = ${(split.mechanicalFraction * 100).toFixed(1)}% (floor ${MECHANICAL_INSTANCE_FLOOR * 100}%)`,
  }
}

/**
 * Stop condition 1 — needs U10's human corpus alongside U1's generated rates.
 *
 * "Stop if any rule's flags per 1,000 words on the human reference corpus exceeds its flags per
 * 1,000 words on the reader-facing generated cohort." A rule that fires harder on human writing
 * than on ours is measuring register, not machine authorship.
 */
export function evaluateFalsePositiveStopCondition(
  human: readonly RuleRate[],
  generated: readonly RuleRate[],
): StopConditionVerdict {
  const generatedById = new Map(generated.map((r) => [r.patternId, r.per1000]))
  const offenders = human
    .filter((r) => r.per1000 > (generatedById.get(r.patternId) ?? 0))
    .map((r) => `${r.patternId} human ${r.per1000.toFixed(2)} > generated ${(generatedById.get(r.patternId) ?? 0).toFixed(2)}`)
  return {
    name: 'per-rule flags/1k: human reference corpus vs reader-facing generated cohort',
    fired: offenders.length > 0,
    detail: offenders.length ? offenders.join('; ') : 'no rule fires harder on human copy than on generated copy',
  }
}

// ── rendering ───────────────────────────────────────────────────────────────────────────────────

const pct = (n: number) => `${(n * 100).toFixed(1)}%`
const num = (n: number) => n.toFixed(2)

function cohortTable(label: string, rows: readonly CohortSummary[]): string {
  return [
    `| ${label} | pieces | any tell | words | instances | flags/1k words |`,
    '|---|---:|---:|---:|---:|---:|',
    ...rows.map(
      (r) => `| ${r.name} | ${r.pieces} | ${pct(r.tellRate)} | ${r.words} | ${r.instances} | ${num(r.per1000)} |`,
    ),
  ].join('\n')
}

function ruleTable(rows: readonly RuleRate[]): string {
  return [
    '| rule | repair | audience | instances | pieces | flags/1k words |',
    '|---|---|---|---:|---:|---:|',
    ...rows.map((r) => {
      const p = patternById(r.patternId)
      return `| ${r.patternId} | ${p.repair} | ${p.audience} | ${r.instances} | ${r.pieces} | ${num(r.per1000)} |`
    }),
  ].join('\n')
}

export interface ReportInput {
  readonly runDate: string
  readonly configName: string
  readonly scored: readonly ScoredPiece[]
  /** Residual scoring from `--filtered`; absent when the transform stages have not shipped yet. */
  readonly residual?: readonly ScoredPiece[]
  /** Per-rule rates over the human reference corpus, when U10's fixture meets its floor. */
  readonly humanRates?: readonly RuleRate[]
  readonly humanCorpusNote?: string
  /**
   * Why the first stop condition has the verdict it has. `below-floor` is NOT the same as `absent`:
   * the arm ran, produced a corpus, and the corpus was too small to license a rate. Collapsing the
   * two would read as "we have not measured yet" when the honest statement is "we measured what is
   * available and it is not enough".
   */
  readonly humanCorpusStatus?: 'absent' | 'below-floor' | 'measured'
  /** Free-form findings the script probed for — e.g. whether the lens payload reaches the writer. */
  readonly notes?: readonly string[]
}

function unevaluableDetail(status: ReportInput['humanCorpusStatus']): string {
  if (status === 'below-floor') {
    return 'the corpus was built and is below R28’s floor, so no rate exists to compare — the condition neither fires nor clears'
  }
  return 'no human corpus built yet — run scripts/corpus/build-human-reference.ts'
}

export function renderBaselineReport(input: ReportInput): string {
  const { scored, residual, humanRates } = input
  const readerFacing = scored.filter((p) => READER_FACING_FORMATS.includes(p.format))
  const stopCohort = scored.filter((p) => p.format === STOP_CONDITION_COHORT)
  const split = dispositionSplit(stopCohort)
  const generatedRates = ruleRates(readerFacing)
  const instanceVerdict = evaluateInstanceStopCondition(split)
  const fpVerdict = humanRates ? evaluateFalsePositiveStopCondition(humanRates, generatedRates) : undefined

  const residualSection = residual
    ? `${cohortTable('cohort (residual)', groupBy(residual.filter((p) => READER_FACING_FORMATS.includes(p.format)), 'format'))}

Residual is produced by applying the filter to each frozen-sample body offline and re-scoring it
(R21) — not by re-scanning unfiltered rows, which returns the same number forever.

**This is the DETERMINISTIC half only, at full aggression.** The structural stage needs a model call
per flagged sentence, and a residual costing thousands of them is not a measurement anyone reruns.
So this number is what span edits alone remove, which is why it tracks the mechanical instance
fraction rather than the total flag count. It is also measured with every rule auto-fixing, because
R28's detect-only list is a deployment gate rather than a property of the transform.`
    : `Not produced. \`--filtered\` needs the transform stages (U2, U3); until they ship there is no
after-number, and re-scanning unfiltered rows would print the before-figure twice.`

  const falsePositiveSection = humanRates
    ? `${ruleTable(humanRates)}

${input.humanCorpusNote ?? ''}`
    : `Not produced. ${input.humanCorpusNote ?? 'Run `scripts/corpus/build-human-reference.ts`, then `--false-positive`.'}`

  return `# ENG-126 — anti-slop baseline

Run ${input.runDate} · config \`${input.configName}\` · **no model calls** · read-only.

**Both absolute counts below are FLOORS, not rates.** The catalogue is ${CLASSIFYING_PATTERN_IDS.length} documented patterns; that
is what is written down, not what exists. A residual of zero would mean "no documented tell
survives", never "the writing is good" — the subjective half was measured by ENG-126 and does not
reproduce.

**Audio and video rows are excluded from every reader-facing claim.** Those rows store SSML markup
and production direction rather than prose. They are scored and shown, and they mean nothing about
reader-facing quality.

> ### ⚠️ THIS HARNESS DOES NOT SCAN WHAT PRODUCTION SCANS
>
> \`scorePiece\` calls \`scanText\` on the **raw** body. Production masks first —
> \`runDeterministicStage\` computes protected ranges (verbatim quotations, code blocks, outlet
> names, the Sources footnote) and scans \`maskProtected(text, ranges)\`. So every ABSOLUTE level
> below — the headline tell rate, the per-format and per-rule instance counts, and the repair-class
> split the stop conditions turn on — is measured over a string production never sees.
>
> The before/after **delta** survives, because both halves of it use this same raw scan. The
> **level** does not, and the direction is genuinely unknown per rule: masking removes em dashes
> from the numerator *and* words from the denominator, so the sign is indeterminate. Do not let
> anyone simplify that to "conservative".
>
> The **Residual (R21)** section is the exception in the other direction: it routes through
> \`filterForBaseline\` → \`runDeterministicStage\`, so it *does* mask — which is why a second
> defect reaches it and nothing else here. The em dash rate gate divides dashes by
> \`text.trim().split(/\\s+/)\`, and \`MASK_FILL\` is not whitespace, so one masked region collapses
> to a single word and the gate can fire on a piece whose unmasked density is below threshold.
>
> This banner is emitted by \`renderBaselineReport\` rather than hand-added, because this file is
> overwritten by \`scripts/slop-baseline.ts\` on every run — a hand-added warning is deleted by the
> very re-derivation it asks for. It stays until \`scorePiece\` masks like production, at which point
> delete this block in the same change.

## Headline

**${pct(summariseCohort('all', scored).tellRate)} of ${scored.length} pieces carry at least one flag** from the expanded catalogue.
Reader-facing cohorts only: **${pct(summariseCohort('reader-facing', readerFacing).tellRate)}** of ${readerFacing.length} pieces.

## Pre-registered stop conditions

| condition | verdict | detail |
|---|---|---|
| 2 — instance repair-class split (${STOP_CONDITION_COHORT} cohort) | ${instanceVerdict.fired ? '**FIRED — stop before U3**' : 'not fired'} | ${instanceVerdict.detail} |
| 1 — per-rule human vs generated flags/1k | ${fpVerdict ? (fpVerdict.fired ? '**FIRED — stop**' : 'not fired') : '**NOT EVALUABLE**'} | ${fpVerdict?.detail ?? unevaluableDetail(input.humanCorpusStatus)} |

## Before-figure, by format

${cohortTable('format', groupBy(scored, 'format'))}

## Before-figure, by prompt path

${cohortTable('prompt path', groupBy(scored, 'path'))}

## Before-figure, by spec

${cohortTable('spec', groupBy(scored, 'spec'))}

## Per-rule flags per 1,000 words — reader-facing generated cohort

This is the comparator the first stop condition reads. A per-piece tell rate cannot supply it.

${ruleTable(generatedRates)}

## Repair-class split over classified flag instances

Instances, not patterns. Em dashes are the largest single rule and their repair class is decided per
instance, so a pattern-level label on that one rule would decide the gate by itself.

| cohort | mechanical | ambiguous | structural | total | mechanical fraction | upper bound |
|---|---:|---:|---:|---:|---:|---:|
${['text', 'graphic']
  .map((cohort) => {
    const cohortPieces = scored.filter((p) => p.format === cohort)
    const s = dispositionSplit(cohortPieces)
    const upper = mechanicalFractionUpperBound(cohortPieces)
    return `| ${cohort} | ${s.mechanical} | ${s.ambiguous} | ${s.structural} | ${s.total} | ${pct(s.mechanicalFraction)} | ${pct(upper)} |`
  })
  .join('\n')}

**Upper bound** counts EVERY em dash instance as mechanical, including the ones KTD4 and R25 both
refuse. It exists so the gate's verdict can be checked for robustness: if the fraction misses the
floor at the upper bound too, no re-reading of the em dash classification reverses it.

### Em dash sub-classes (reader-facing cohorts)

| sub-class | instances | mechanically repairable |
|---|---:|---|
${Object.entries(emDashSubclasses(readerFacing))
  .sort((a, b) => b[1] - a[1])
  .map(([k, v]) => `| ${k} | ${v} | ${k === 'appositive' ? 'yes' : 'no'} |`)
  .join('\n')}

## Residual (R21)

${residualSection}

## False-positive arm (R28)

${falsePositiveSection}

${input.notes?.length ? `## Findings\n\n${input.notes.map((n) => `- ${n}`).join('\n')}\n` : ''}`
}
