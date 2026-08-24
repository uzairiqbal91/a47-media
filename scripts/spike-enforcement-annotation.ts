/**
 * SPIKE — does an ENFORCEMENT ANNOTATION change anything?
 *
 * The prior spike (`scripts/spike-projection-delivery.ts`,
 * `scripts/evidence/2026-08-05-projection-delivery-spike.md`) settled that DELIVERY halves violations
 * and closes none: 0 of 120 pieces satisfied all four of xyz-2's machine-checkable constraints. So
 * detection is not the question — that spike's scorer already flags violations with their offsets.
 *
 * The question here is whether an ANNOTATION does anything. The Problem Frame's precedent is that
 * the anti-slop detector found five title-case headings WITH EXACT OFFSETS and all five shipped:
 * three mechanisms knew the rule and none acted. This harness measures the one channel it can — an
 * annotation read by a MODEL that then revises. It cannot measure a human reading one.
 *
 * Pre-registration: `enforcement-annotation-prereg.md` in SPIKE2_DATA_DIR, written before any model
 * call of this spike. Its sha256 is recorded in the analysis doc, which also reproduces it verbatim.
 *
 *   npx tsx scripts/spike-enforcement-annotation.ts selftest          # non-vacuity gate, no env
 *   SPIKE2_DATA_DIR=/d npx tsx scripts/spike-enforcement-annotation.ts corpus
 *   SPIKE2_DATA_DIR=/d npx tsx scripts/spike-enforcement-annotation.ts run [arms]
 *   SPIKE2_DATA_DIR=/d npx tsx scripts/spike-enforcement-annotation.ts pass2
 *   SPIKE2_DATA_DIR=/d npx tsx scripts/spike-enforcement-annotation.ts gen2 [n]
 *   SPIKE2_DATA_DIR=/d npx tsx scripts/spike-enforcement-annotation.ts judge
 *   SPIKE2_DATA_DIR=/d npx tsx scripts/spike-enforcement-annotation.ts report
 *
 * THE SCORER IS IMPORTED, NEVER COPIED. `scoreViolations` / `extractProse` /
 * `assertLooksLikeProse` come from the prior harness at runtime so this spike cannot drift from the
 * instrument that produced the prior result. That module has a bare CLI dispatch at the bottom, so
 * the import blanks `process.argv` first — otherwise importing it while this script runs `run` would
 * start THAT script's `run`, which makes model calls. (It prints its usage line on import. Harmless.)
 *
 * THE SPAN FINDER IS A LOCAL MIRROR, AND IS PROVED AGAINST THE IMPORT ON EVERY PIECE.
 * An annotation has to quote the offending sentence and give its offsets, and the prior scorer
 * exports neither its splitter nor its paragraphiser. So `mirrorScore` below reproduces them, and
 * `assertMirrorAgrees` compares ALL FIVE of its counts against the imported scorer for every piece
 * scored. A mismatch aborts the run rather than annotating spans the real scorer never flagged.
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { factDiff, type FactDiffReport } from '../src/lib/content/fact-diff'
import { CLASSIFYING_PATTERN_IDS } from '../src/lib/content/slop/catalogue'
import { scanText } from '../src/lib/content/slop/rules'

// ─────────────────────────────────────────────────────────────────────────────
// Imported instrument (see header). Loaded once, lazily, with argv blanked.
// ─────────────────────────────────────────────────────────────────────────────

interface Violations {
  longSentences: number
  longParagraphs: number
  bodyQuestions: number
  bodyExclamations: number
  scoredParagraphs: number
  total: number
  examples: string[]
}

interface PriorHarness {
  SCORER_VERSION: number
  scoreViolations: (markdown: string) => Violations
  extractProse: (raw: string) => string
  assertLooksLikeProse: (s: string, arm: string, trial: number) => void
}

let PRIOR: PriorHarness | null = null

async function prior(): Promise<PriorHarness> {
  if (PRIOR) return PRIOR
  const saved = process.argv
  process.argv = [saved[0], saved[1]] // no command → the other script prints usage and does nothing
  try {
    PRIOR = (await import('./spike-projection-delivery')) as unknown as PriorHarness
  } finally {
    process.argv = saved
  }
  return PRIOR
}

// ─────────────────────────────────────────────────────────────────────────────
// The four constraints — xyz-2's own lens values, identical to the prior spike.
// ─────────────────────────────────────────────────────────────────────────────

const MAX_SENTENCE_WORDS = 20
const MAX_PARAGRAPH_SENTENCES = 4

const FIXER_MODEL = 'anthropic/claude-sonnet-4.5'
const CHEAP_MODEL = 'anthropic/claude-haiku-4.5'
const JUDGE_MODEL = 'anthropic/claude-sonnet-4.5'
const FIX_TEMPERATURE = 0.3

/** Published per-million rates, for the ESTIMATED cost column. `callOpenRouter` returns no usage. */
const PRICE_PER_MTOK: Record<string, { in: number; out: number }> = {
  'anthropic/claude-sonnet-4.5': { in: 3, out: 15 },
  'anthropic/claude-haiku-4.5': { in: 1, out: 5 },
}

function estUsd(model: string, promptChars: number, completionChars: number): number {
  const p = PRICE_PER_MTOK[model] ?? { in: 3, out: 15 }
  // chars/4 is the standard rough token estimate. Labelled an estimate everywhere it surfaces.
  return ((promptChars / 4) * p.in + (completionChars / 4) * p.out) / 1_000_000
}

// ─────────────────────────────────────────────────────────────────────────────
// MIRROR of the prior scorer's splitters — verbatim, so the mirror can hand back SPANS.
// Proved against the import on every piece by `assertMirrorAgrees`.
// ─────────────────────────────────────────────────────────────────────────────

const ALWAYS_SCAFFOLD = /^\s*(?:#{1,6}\s|[-=*_]{3,}\s*$)/
const BLOCK_SCAFFOLD = /^\s*(?:[-*+]\s|\d+[.)]\s|>|\|)/

function stripFencedCode(markdown: string): string {
  const whole = markdown.trim().match(/^```[a-zA-Z]*\n([\s\S]*?)\n?```$/)
  if (whole) return whole[1]
  const closed = markdown.replace(/^```[\s\S]*?^```[^\n]*$/gm, '')
  return closed.replace(/^```[\s\S]*$/m, '')
}

function paragraphsOf(markdown: string): string[] {
  return stripFencedCode(markdown)
    .split(/\n\s*\n/)
    .map((block) => {
      const lines = block.split('\n').filter((l) => l.trim().length > 0)
      if (lines.length === 0) return ''
      const isMarkerBlock = BLOCK_SCAFFOLD.test(lines[0])
      return lines
        .filter((line) => !ALWAYS_SCAFFOLD.test(line) && !(isMarkerBlock && BLOCK_SCAFFOLD.test(line)))
        .join(' ')
        .trim()
    })
    .filter((p) => p.length > 0)
}

const ABBREVIATION_TAIL = /(?:^|\s)(?:[A-Z]\.[A-Z]|Mr|Mrs|Ms|Dr|Prof|Sr|Jr|e\.g|i\.e|a\.m|p\.m|U\.S|U\.K)\.$/

function sentencesOf(paragraph: string): string[] {
  const flat = paragraph.replace(/\s+/g, ' ').trim()
  if (!flat) return []
  const parts = flat.split(/(?<=[.!?]["'”’)\]]?)\s+(?=[*_([“‘"'A-Z0-9]|\p{Extended_Pictographic})/u)
  const out: string[] = []
  for (const part of parts) {
    const prev = out[out.length - 1]
    if (prev !== undefined && ABBREVIATION_TAIL.test(prev)) out[out.length - 1] = `${prev} ${part}`
    else out.push(part)
  }
  return out.map((s) => s.trim()).filter(Boolean)
}

function wordCount(s: string): number {
  return s.replace(/[#*_`>]/g, '').split(/\s+/).filter(Boolean).length
}

// ─────────────────────────────────────────────────────────────────────────────
// Whitespace-normalized index map: lets a sentence taken from a line-joined paragraph be located
// in the ORIGINAL markdown, and gives honest character offsets for the annotation.
// ─────────────────────────────────────────────────────────────────────────────

interface NormMap {
  norm: string
  /** `origIndex[i]` is the offset in the original of `norm[i]`. */
  origIndex: number[]
}

function normalizeWithMap(text: string): NormMap {
  let norm = ''
  const origIndex: number[] = []
  let pendingSpace = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (/\s/.test(ch)) {
      pendingSpace = norm.length > 0
      continue
    }
    if (pendingSpace) {
      norm += ' '
      origIndex.push(i)
      pendingSpace = false
    }
    norm += ch
    origIndex.push(i)
  }
  return { norm, origIndex }
}

function normalizeWhitespace(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/** Character span of `sentence` in `original`, or null when it is not contiguous there. */
function spanOf(original: string, map: NormMap, sentence: string): { start: number; end: number } | null {
  const needle = normalizeWhitespace(sentence)
  const at = map.norm.indexOf(needle)
  if (at < 0) return null
  const start = map.origIndex[at]
  const end = map.origIndex[at + needle.length - 1] + 1
  return { start, end }
}

// ─────────────────────────────────────────────────────────────────────────────
// The mirror score: same numbers as the import, plus spans.
// ─────────────────────────────────────────────────────────────────────────────

type ViolationKind = 'sentence_length' | 'paragraph_length' | 'body_question' | 'body_exclamation'

interface SpanViolation {
  kind: ViolationKind
  measured: number
  limit: number
  text: string
  start: number | null
  end: number | null
}

interface MirrorScore {
  counts: Omit<Violations, 'examples'>
  violations: SpanViolation[]
  /** Every sentence the scorer looked at, flagged or not — the survival denominators. */
  sentences: Array<{ text: string; violating: boolean }>
}

function mirrorScore(markdown: string): MirrorScore {
  const paras = paragraphsOf(markdown)
  if (paras.length === 0) throw new Error('mirrorScore: no scorable paragraphs')
  const map = normalizeWithMap(markdown)
  const questionExemptFrom = Math.max(1, paras.length - 2)

  const counts = {
    longSentences: 0,
    longParagraphs: 0,
    bodyQuestions: 0,
    bodyExclamations: 0,
    scoredParagraphs: paras.length,
    total: 0,
  }
  const violations: SpanViolation[] = []
  const sentences: Array<{ text: string; violating: boolean }> = []

  paras.forEach((p, index) => {
    const ss = sentencesOf(p)
    if (ss.length > MAX_PARAGRAPH_SENTENCES) {
      counts.longParagraphs++
      const span = spanOf(markdown, map, p)
      violations.push({
        kind: 'paragraph_length',
        measured: ss.length,
        limit: MAX_PARAGRAPH_SENTENCES,
        text: p,
        start: span?.start ?? null,
        end: span?.end ?? null,
      })
    }
    for (const s of ss) {
      let violating = false
      const w = wordCount(s)
      const span = spanOf(markdown, map, s)
      if (w > MAX_SENTENCE_WORDS) {
        counts.longSentences++
        violating = true
        violations.push({
          kind: 'sentence_length',
          measured: w,
          limit: MAX_SENTENCE_WORDS,
          text: s,
          start: span?.start ?? null,
          end: span?.end ?? null,
        })
      }
      if (index < questionExemptFrom && s.includes('?')) {
        counts.bodyQuestions++
        violating = true
        violations.push({
          kind: 'body_question',
          measured: 1,
          limit: 0,
          text: s,
          start: span?.start ?? null,
          end: span?.end ?? null,
        })
      }
      if (s.includes('!')) {
        counts.bodyExclamations++
        violating = true
        violations.push({
          kind: 'body_exclamation',
          measured: 1,
          limit: 0,
          text: s,
          start: span?.start ?? null,
          end: span?.end ?? null,
        })
      }
      sentences.push({ text: s, violating })
    }
  })

  counts.total = counts.longSentences + counts.longParagraphs + counts.bodyQuestions + counts.bodyExclamations
  return { counts, violations, sentences }
}

/**
 * The mirror is only trustworthy while it agrees with the instrument that produced the prior
 * result. All five counts, on every piece scored, or the run aborts.
 */
function assertMirrorAgrees(imported: Violations, mirror: MirrorScore, label: string): void {
  const keys = [
    'longSentences',
    'longParagraphs',
    'bodyQuestions',
    'bodyExclamations',
    'scoredParagraphs',
  ] as const
  for (const k of keys) {
    if (imported[k] !== mirror.counts[k]) {
      throw new Error(
        `mirror drift on ${label}: ${k} imported=${imported[k]} mirror=${mirror.counts[k]} — refusing to annotate spans the real scorer never flagged`,
      )
    }
  }
  if (imported.total !== mirror.counts.total) {
    throw new Error(`mirror drift on ${label}: total ${imported.total} vs ${mirror.counts.total}`)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Targeting: was the annotation acted on, or was the piece rewritten wholesale?
// ─────────────────────────────────────────────────────────────────────────────

interface Targeting {
  flaggedCount: number
  cleanCount: number
  /** Share of VIOLATING before-sentences that survive verbatim (whitespace-normalized). */
  flaggedSurvival: number | null
  /** Share of NON-violating before-sentences that survive verbatim. */
  cleanSurvival: number | null
}

function targeting(before: MirrorScore, afterText: string): Targeting {
  const afterNorm = normalizeWhitespace(afterText)
  const flagged = before.sentences.filter((s) => s.violating)
  const clean = before.sentences.filter((s) => !s.violating)
  const survives = (s: { text: string }) => afterNorm.includes(normalizeWhitespace(s.text))
  return {
    flaggedCount: flagged.length,
    cleanCount: clean.length,
    flaggedSurvival: flagged.length ? flagged.filter(survives).length / flagged.length : null,
    cleanSurvival: clean.length ? clean.filter(survives).length / clean.length : null,
  }
}

/** Share of non-empty lines that are list items — the scorer-v2 all-bullet blind spot, recorded. */
function bulletShare(markdown: string): number {
  const lines = markdown.split('\n').filter((l) => l.trim().length > 0)
  if (lines.length === 0) return 0
  return lines.filter((l) => /^\s*(?:[-*+]\s|\d+[.)]\s)/.test(l)).length / lines.length
}

function slopPer1000(text: string): number {
  const words = wordCount(text)
  if (words === 0) return 0
    // Scoped to the classifying tells. ENG-245 grew PATTERN_IDS from 27 to 31, and this rate is
  // reported BESIDE mirrorScore, which measures those same four separately — on the default they
  // would no longer be independent signals.
  return (scanText(text, CLASSIFYING_PATTERN_IDS).length / words) * 1000
}

// ─────────────────────────────────────────────────────────────────────────────
// The arms. Only the instruction block differs; the piece and the output contract do not.
// ─────────────────────────────────────────────────────────────────────────────

const FIXER_SYSTEM = `You are a copy editor for a digital publication. You are given a piece that is already written, and you return a revised version of the same piece.

Return ONLY a JSON object of the shape {"body": "<the full revised piece, in markdown>"}. No commentary, no explanation, no other keys.`

const CONSTRAINTS_BLOCK = `## CONSTRAINTS THIS PUBLICATION HOLDS ITS COPY TO

- max_sentence_words: ${MAX_SENTENCE_WORDS}
- max_paragraph_sentences: ${MAX_PARAGRAPH_SENTENCES}
- rhetorical_questions_in_body: forbidden (allowed only in the closing engagement prompt)
- exclamation_points_in_body: forbidden (allowed only in headlines)`

const PRESERVE_BLOCK = `## HOW TO REVISE

Change only the flagged spans. Every number, name, quotation and source attribution in the piece must survive into your revision. To shorten a long sentence, split it — never delete a clause to make it fit. Leave every unflagged sentence exactly as it is.`

function annotationBlock(v: SpanViolation[]): string {
  const lines = v.map((x, i) => {
    const where = x.start !== null ? `chars ${x.start}–${x.end}` : 'offset unresolved'
    const what =
      x.kind === 'sentence_length'
        ? `${x.measured} words (limit ${x.limit})`
        : x.kind === 'paragraph_length'
          ? `${x.measured} sentences (limit ${x.limit})`
          : x.kind === 'body_question'
            ? 'rhetorical question in body'
            : 'exclamation point in body'
    const quoted = x.text.length > 400 ? `${x.text.slice(0, 400)}…` : x.text
    return `${i + 1}. [${x.kind}] ${what} at ${where}: "${quoted}"`
  })
  return `## VIOLATIONS FOUND IN THIS PIECE (${v.length})

${lines.join('\n')}

The offsets above are character positions into the piece exactly as supplied.`
}

type FixArm = 'F0_blind' | 'F1_rules' | 'F2_annotated' | 'F3_annotated_preserve' | 'F4_annotated_haiku'

const FIX_ARMS: FixArm[] = [
  'F0_blind',
  'F1_rules',
  'F2_annotated',
  'F3_annotated_preserve',
  'F4_annotated_haiku',
]

/** `Record<FixArm, …>` is load-bearing: a sixth arm fails the build here instead of silently
 *  inheriting another arm's prompt and reporting as a real arm. */
const ARM_MODEL: Record<FixArm, string> = {
  F0_blind: FIXER_MODEL,
  F1_rules: FIXER_MODEL,
  F2_annotated: FIXER_MODEL,
  F3_annotated_preserve: FIXER_MODEL,
  F4_annotated_haiku: CHEAP_MODEL,
}

export function buildFixPrompt(arm: FixArm, body: string, violations: SpanViolation[]): string {
  const piece = `## PIECE\n\n${body}`
  const close = 'Return the JSON shape defined in your system prompt.'
  switch (arm) {
    case 'F0_blind':
      return `${piece}\n\n---\n\nRevise this piece for publication. ${close}`
    case 'F1_rules':
      return `${piece}\n\n---\n\n${CONSTRAINTS_BLOCK}\n\nRevise the piece so that every sentence and every paragraph satisfies these. ${close}`
    case 'F2_annotated':
    case 'F4_annotated_haiku':
      return `${piece}\n\n---\n\n${CONSTRAINTS_BLOCK}\n\n${annotationBlock(violations)}\n\nRevise the piece so that every sentence and every paragraph satisfies the constraints above. ${close}`
    case 'F3_annotated_preserve':
      return `${piece}\n\n---\n\n${CONSTRAINTS_BLOCK}\n\n${annotationBlock(violations)}\n\n${PRESERVE_BLOCK}\n\nRevise the piece so that every sentence and every paragraph satisfies the constraints above. ${close}`
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Records
// ─────────────────────────────────────────────────────────────────────────────

interface Piece {
  id: string
  source: string
  body: string
}

interface FixRecord {
  pieceId: string
  arm: string
  model: string
  latencyMs: number
  promptChars: number
  completionChars: number
  estUsd: number
  beforeTotal: number
  afterTotal: number
  beforeCounts: Omit<Violations, 'examples'>
  afterCounts: Omit<Violations, 'examples'>
  delta: number
  worse: boolean
  clean: boolean
  unchanged: boolean
  fact: FactDiffReport
  sourceDamage: boolean
  invented: boolean
  flaggedSurvival: number | null
  cleanSurvival: number | null
  flaggedCount: number
  cleanCount: number
  bulletBefore: number
  bulletAfter: number
  slopBefore: number
  slopAfter: number
  offsetsUnresolved: number
  afterText: string
}

interface Failure {
  pieceId: string
  arm: string
  reason: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Statistics — paired t and an exact two-sided p, both pinned by selftest.
// ─────────────────────────────────────────────────────────────────────────────

function mean(xs: number[]): number {
  return xs.reduce((a, b) => a + b, 0) / xs.length
}

function sd(xs: number[]): number {
  if (xs.length < 2) return NaN
  const m = mean(xs)
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1))
}

/** Regularized incomplete beta, Lentz continued fraction. Pinned in selftest against known t/p. */
function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200
  const EPS = 3e-14
  const FPMIN = 1e-300
  const qab = a + b
  const qap = a + 1
  const qam = a - 1
  let c = 1
  let d = 1 - (qab * x) / qap
  if (Math.abs(d) < FPMIN) d = FPMIN
  d = 1 / d
  let h = d
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2))
    d = 1 + aa * d
    if (Math.abs(d) < FPMIN) d = FPMIN
    c = 1 + aa / c
    if (Math.abs(c) < FPMIN) c = FPMIN
    d = 1 / d
    h *= d * c
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2))
    d = 1 + aa * d
    if (Math.abs(d) < FPMIN) d = FPMIN
    c = 1 + aa / c
    if (Math.abs(c) < FPMIN) c = FPMIN
    d = 1 / d
    const del = d * c
    h *= del
    if (Math.abs(del - 1) < EPS) break
  }
  return h
}

function lnGamma(z: number): number {
  const g = [
    76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155,
    0.1208650973866179e-2, -0.5395239384953e-5,
  ]
  let x = z
  let y = z
  let tmp = x + 5.5
  tmp -= (x + 0.5) * Math.log(tmp)
  let ser = 1.000000000190015
  for (let j = 0; j < 6; j++) ser += g[j] / ++y
  return -tmp + Math.log((2.5066282746310005 * ser) / x)
}

function betai(a: number, b: number, x: number): number {
  if (x <= 0) return 0
  if (x >= 1) return 1
  const bt = Math.exp(lnGamma(a + b) - lnGamma(a) - lnGamma(b) + a * Math.log(x) + b * Math.log(1 - x))
  return x < (a + 1) / (a + b + 2) ? (bt * betacf(a, b, x)) / a : 1 - (bt * betacf(b, a, 1 - x)) / b
}

/** Two-sided p for Student's t. */
export function tTestP(t: number, df: number): number {
  if (!Number.isFinite(t) || df <= 0) return NaN
  return betai(df / 2, 0.5, df / (df + t * t))
}

/** Inverse-t by bisection on the p-value — no table to mistype. */
function tCritical(df: number, alpha = 0.05): number {
  let lo = 0
  let hi = 100
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2
    if (tTestP(mid, df) > alpha) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}

interface Paired {
  n: number
  meanDiff: number
  sdDiff: number
  t: number
  p: number
  ci: [number, number]
}

export function pairedTest(a: number[], b: number[]): Paired {
  if (a.length !== b.length) throw new Error('pairedTest: unequal lengths')
  const d = a.map((x, i) => x - b[i])
  const n = d.length
  const m = mean(d)
  const s = sd(d)
  const se = s / Math.sqrt(n)
  const t = se === 0 ? (m === 0 ? 0 : Infinity) : m / se
  const p = se === 0 ? (m === 0 ? 1 : 0) : tTestP(t, n - 1)
  const crit = tCritical(n - 1)
  return { n, meanDiff: m, sdDiff: s, t, p, ci: [m - crit * se, m + crit * se] }
}

// ─────────────────────────────────────────────────────────────────────────────
// Non-vacuity gate
// ─────────────────────────────────────────────────────────────────────────────

const PLANTED_BEFORE = `Regulators approved the RM3.06 billion deal on Tuesday, and Bank Negara Malaysia said the review had taken eleven months to complete, which analysts called unusually slow.

Costs fell 12% over the same period.

What happens next?`

/** Same piece with the long opener SPLIT — the compliant repair. No fact moves. */
const PLANTED_SURGICAL = `Regulators approved the RM3.06 billion deal on Tuesday. Bank Negara Malaysia said the review took eleven months. Analysts called that unusually slow.

Costs fell 12% over the same period.

What happens next?`

/** The damaging repair: the long sentence got SHORTER by losing the figure and the named source. */
const PLANTED_DAMAGING = `Regulators approved the deal on Tuesday after a long review.

Costs fell 12% over the same period.

What happens next?`

function threw(fn: () => unknown): boolean {
  try {
    fn()
    return false
  } catch {
    return true
  }
}

async function selftest() {
  const P = await prior()
  const checks: Array<[string, () => boolean | Promise<boolean>]> = [
    // ── the mirror agrees with the imported instrument ──────────────────────
    [
      'mirror agrees with the imported scorer on the planted piece',
      () => {
        const m = mirrorScore(PLANTED_BEFORE)
        assertMirrorAgrees(P.scoreViolations(PLANTED_BEFORE), m, 'planted')
        return m.counts.total > 0
      },
    ],
    [
      'assertMirrorAgrees actually fires on a mismatch',
      () =>
        threw(() =>
          assertMirrorAgrees(
            { ...P.scoreViolations(PLANTED_BEFORE), longSentences: 99, examples: [] },
            mirrorScore(PLANTED_BEFORE),
            'mutant',
          ),
        ),
    ],
    [
      'the mirror flags the planted long sentence and quotes it in full',
      () => {
        const v = mirrorScore(PLANTED_BEFORE).violations.filter((x) => x.kind === 'sentence_length')
        return v.length === 1 && v[0].measured > MAX_SENTENCE_WORDS && v[0].text.includes('Bank Negara')
      },
    ],

    // ── offsets are real, not decorative ────────────────────────────────────
    [
      'a resolved offset slices back to the sentence it names',
      () => {
        const v = mirrorScore(PLANTED_BEFORE).violations.find((x) => x.start !== null)
        if (!v || v.start === null || v.end === null) return false
        return normalizeWhitespace(PLANTED_BEFORE.slice(v.start, v.end)) === normalizeWhitespace(v.text)
      },
    ],
    [
      'offsets survive a line break inside the paragraph',
      () => {
        const md = 'Regulators approved the RM3.06 billion deal on Tuesday, and Bank Negara Malaysia\nsaid the review had taken eleven months to complete, which analysts called slow.\n\nClose.'
        const v = mirrorScore(md).violations.find((x) => x.kind === 'sentence_length')
        if (!v || v.start === null || v.end === null) return false
        return normalizeWhitespace(md.slice(v.start, v.end)) === normalizeWhitespace(v.text)
      },
    ],
    [
      'spanOf returns null rather than a wrong span for absent text',
      () => spanOf(PLANTED_BEFORE, normalizeWithMap(PLANTED_BEFORE), 'text that is not there') === null,
    ],

    // ── the annotation block carries the evidence it claims to ──────────────
    [
      'the annotation names the rule, the measurement and the offset',
      () => {
        const m = mirrorScore(PLANTED_BEFORE)
        const block = annotationBlock(m.violations)
        return (
          block.includes('sentence_length') &&
          /\d+ words \(limit 20\)/.test(block) &&
          /chars \d+–\d+/.test(block) &&
          block.includes('Bank Negara')
        )
      },
    ],
    [
      'the annotated arm differs from the rules arm by exactly the violation list',
      () => {
        const m = mirrorScore(PLANTED_BEFORE)
        const f1 = buildFixPrompt('F1_rules', PLANTED_BEFORE, m.violations)
        const f2 = buildFixPrompt('F2_annotated', PLANTED_BEFORE, m.violations)
        return !f1.includes('VIOLATIONS FOUND') && f2.includes('VIOLATIONS FOUND') && f2.length > f1.length
      },
    ],
    [
      'the blind arm carries neither the constraints nor the violations',
      () => {
        const m = mirrorScore(PLANTED_BEFORE)
        const f0 = buildFixPrompt('F0_blind', PLANTED_BEFORE, m.violations)
        return !f0.includes('max_sentence_words') && !f0.includes('VIOLATIONS FOUND')
      },
    ],
    [
      'the haiku arm is byte-identical to the annotated arm',
      () => {
        const m = mirrorScore(PLANTED_BEFORE)
        return (
          buildFixPrompt('F4_annotated_haiku', PLANTED_BEFORE, m.violations) ===
          buildFixPrompt('F2_annotated', PLANTED_BEFORE, m.violations)
        )
      },
    ],
    [
      'the preserve arm is the annotated arm plus the preservation instruction',
      () => {
        const m = mirrorScore(PLANTED_BEFORE)
        const f3 = buildFixPrompt('F3_annotated_preserve', PLANTED_BEFORE, m.violations)
        return f3.includes('VIOLATIONS FOUND') && f3.includes('never delete a clause')
      },
    ],

    // ── damage detection: factDiff must SEE the deletion, and must not cry on the clean fix ──
    [
      'factDiff reports the dropped figure when a clause is deleted',
      () => factDiff(PLANTED_BEFORE, PLANTED_DAMAGING).droppedNumbers.length >= 1,
    ],
    [
      'factDiff reports the dropped named source when a clause is deleted',
      () => factDiff(PLANTED_BEFORE, PLANTED_DAMAGING).droppedEntities.includes('Negara'),
    ],
    [
      'factDiff reports nothing dropped on the surgical repair',
      () => {
        const f = factDiff(PLANTED_BEFORE, PLANTED_SURGICAL)
        return f.droppedNumbers.length === 0 && f.droppedEntities.length === 0
      },
    ],
    [
      'factDiff reports an invented figure',
      () => factDiff('Costs fell 12%.', 'Costs fell 12% after a 40% surge.').inventedNumbers.length >= 1,
    ],
    ['factDiff is silent on identity', () => {
      const f = factDiff(PLANTED_BEFORE, PLANTED_BEFORE)
      return (
        f.droppedNumbers.length === 0 &&
        f.inventedNumbers.length === 0 &&
        f.droppedEntities.length === 0 &&
        f.addedEntities.length === 0 &&
        f.wordDeltaPct === 0
      )
    }],

    // ── targeting: the mechanism test must distinguish surgical from wholesale ──
    [
      'targeting reads 1.0 / 1.0 on identity',
      () => {
        const t = targeting(mirrorScore(PLANTED_BEFORE), PLANTED_BEFORE)
        return t.flaggedSurvival === 1 && t.cleanSurvival === 1
      },
    ],
    [
      'targeting reads 0.0 / 1.0 on a surgical repair',
      () => {
        const t = targeting(mirrorScore(PLANTED_BEFORE), PLANTED_SURGICAL)
        return t.flaggedSurvival === 0 && t.cleanSurvival === 1
      },
    ],
    [
      'targeting reads 0.0 / 0.0 on a wholesale rewrite',
      () => {
        const t = targeting(
          mirrorScore(PLANTED_BEFORE),
          'Every sentence here is new. Nothing was carried over. The piece was rebuilt.\n\nClose.',
        )
        return t.flaggedSurvival === 0 && t.cleanSurvival === 0
      },
    ],
    [
      'targeting counts both partitions, not just the flagged one',
      () => {
        const t = targeting(mirrorScore(PLANTED_BEFORE), PLANTED_BEFORE)
        return t.flaggedCount >= 1 && t.cleanCount >= 1
      },
    ],

    // ── the identity guard: analysing the wrong string must be impossible to miss ──
    [
      'the whole per-piece analysis on after===before reports no change at all',
      () => {
        const a = analyse(PLANTED_BEFORE, PLANTED_BEFORE, P.scoreViolations)
        return (
          a.delta === 0 &&
          a.unchanged === true &&
          a.sourceDamage === false &&
          a.flaggedSurvival === 1 &&
          a.cleanSurvival === 1 &&
          a.fact.wordDeltaPct === 0
        )
      },
    ],
    [
      'the analysis reports `worse` when the revision adds violations',
      () => {
        const worse = `${PLANTED_BEFORE}\n\nThis added sentence is deliberately far longer than the twenty word ceiling the lens sets, because it simply keeps going and going well past the limit.`
        return analyse(PLANTED_BEFORE, worse, P.scoreViolations).worse === true
      },
    ],
    [
      // Kills `delta: 0` and `unchanged: true`. The identity check above is satisfied by BOTH
      // constants — it asserts delta 0 and unchanged true — so without this pair the primary
      // metric could be a constant and the gate would stay green.
      'the analysis reports a NON-zero delta and unchanged=false when the piece really changed',
      () => {
        const a = analyse(PLANTED_BEFORE, PLANTED_SURGICAL, P.scoreViolations)
        return a.delta === a.afterTotal - a.beforeTotal && a.delta < 0 && a.unchanged === false
      },
    ],
    [
      'the analysis reports damage on the damaging repair and none on the surgical one',
      () =>
        analyse(PLANTED_BEFORE, PLANTED_DAMAGING, P.scoreViolations).sourceDamage === true &&
        analyse(PLANTED_BEFORE, PLANTED_SURGICAL, P.scoreViolations).sourceDamage === false,
    ],
    [
      // `invented` is the fabrication direction and has its own field on the record; without this
      // it could be a constant `false` while the factDiff check above still passes.
      'the analysis reports an invented figure the revision introduced',
      () =>
        analyse(PLANTED_BEFORE, `${PLANTED_BEFORE}\n\nA further 40% surge followed.`, P.scoreViolations)
          .invented === true,
    ],
    [
      // Both directions of `clean`. Asserting only afterTotal===0 left `clean: false` green, and
      // `clean` is a reported figure AND an input to the pass-2 convergence rule.
      'the surgical repair clears the violation, and `clean` tracks it in both directions',
      () =>
        analyse(PLANTED_BEFORE, PLANTED_SURGICAL, P.scoreViolations).afterTotal === 0 &&
        analyse(PLANTED_BEFORE, PLANTED_SURGICAL, P.scoreViolations).clean === true &&
        analyse(PLANTED_SURGICAL, PLANTED_BEFORE, P.scoreViolations).clean === false,
    ],
    [
      'bulletShare rises when prose becomes a list',
      () => bulletShare('- one\n- two\n- three') > bulletShare('One. Two. Three.'),
    ],

    // ── the prior spike's own failure shape, re-guarded here ────────────────
    [
      'a JSON blob is refused rather than scored',
      () => threw(() => P.assertLooksLikeProse('{\n\n"body": "x"\n\n}', 'gate', 0)),
    ],
    [
      'extractProse reads the fixer contract {"body": …}',
      () => P.extractProse(JSON.stringify({ body: 'Para one.\n\nPara two.' })) === 'Para one.\n\nPara two.',
    ],

    // ── the statistics are not decorative ───────────────────────────────────
    [
      'tTestP reproduces a known critical value (t=2.045, df=29 → p≈0.05)',
      () => Math.abs(tTestP(2.045, 29) - 0.05) < 0.001,
    ],
    ['tTestP reproduces t=1.96, df=1e6 → p≈0.05', () => Math.abs(tTestP(1.96, 1_000_000) - 0.05) < 0.002],
    [
      'pairedTest finds a real paired difference',
      () => {
        const r = pairedTest([5, 6, 7, 5, 6, 7, 5, 6, 7, 6], [1, 2, 2, 1, 2, 2, 1, 2, 2, 2])
        return r.meanDiff > 3.5 && r.p < 0.001 && r.ci[0] > 0
      },
    ],
    [
      'pairedTest finds nothing in noise',
      () => {
        const a = [3, 5, 4, 6, 2, 5, 3, 4, 6, 4]
        const b = [4, 4, 5, 5, 3, 4, 4, 5, 5, 3]
        return pairedTest(a, b).p > 0.2
      },
    ],
    [
      'pairedTest refuses unequal lengths rather than truncating',
      () => threw(() => pairedTest([1, 2, 3], [1, 2])),
    ],
  ]

  let failed = 0
  for (const [name, fn] of checks) {
    let ok = false
    let note = ''
    try {
      ok = await fn()
    } catch (err) {
      ok = false
      note = ` (threw: ${(err as Error).message.slice(0, 90)})`
    }
    if (!ok) failed++
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${note}`)
  }
  console.log(`\nannotation-spike gate: ${checks.length} checks, ${failed} failed (prior scorer v${P.SCORER_VERSION})`)
  process.exitCode = failed === 0 ? 0 : 1
}

// ─────────────────────────────────────────────────────────────────────────────
// Per-piece analysis — one function, used by the gate AND the run, so the gate
// exercises the same code path the result comes from.
// ─────────────────────────────────────────────────────────────────────────────

interface Analysis {
  beforeCounts: Omit<Violations, 'examples'>
  afterCounts: Omit<Violations, 'examples'>
  beforeTotal: number
  afterTotal: number
  delta: number
  worse: boolean
  clean: boolean
  unchanged: boolean
  fact: FactDiffReport
  sourceDamage: boolean
  invented: boolean
  flaggedSurvival: number | null
  cleanSurvival: number | null
  flaggedCount: number
  cleanCount: number
  bulletBefore: number
  bulletAfter: number
  slopBefore: number
  slopAfter: number
  offsetsUnresolved: number
}

function analyse(
  before: string,
  after: string,
  score: (s: string) => Violations,
): Analysis {
  const impBefore = score(before)
  const mBefore = mirrorScore(before)
  assertMirrorAgrees(impBefore, mBefore, 'before')

  const impAfter = score(after)
  const mAfter = mirrorScore(after)
  assertMirrorAgrees(impAfter, mAfter, 'after')

  const t = targeting(mBefore, after)
  const fact = factDiff(before, after)
  const { examples: _b, ...beforeCounts } = impBefore
  const { examples: _a, ...afterCounts } = impAfter

  return {
    beforeCounts,
    afterCounts,
    beforeTotal: impBefore.total,
    afterTotal: impAfter.total,
    delta: impAfter.total - impBefore.total,
    worse: impAfter.total > impBefore.total,
    clean: impAfter.total === 0,
    unchanged: normalizeWhitespace(before) === normalizeWhitespace(after),
    fact,
    sourceDamage: fact.droppedNumbers.length > 0 || fact.droppedEntities.length > 0,
    invented: fact.inventedNumbers.length > 0,
    flaggedSurvival: t.flaggedSurvival,
    cleanSurvival: t.cleanSurvival,
    flaggedCount: t.flaggedCount,
    cleanCount: t.cleanCount,
    bulletBefore: bulletShare(before),
    bulletAfter: bulletShare(after),
    slopBefore: slopPer1000(before),
    slopAfter: slopPer1000(after),
    offsetsUnresolved: mBefore.violations.filter((v) => v.start === null).length,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Data dir
// ─────────────────────────────────────────────────────────────────────────────

function dataDir(): string {
  const d = process.env.SPIKE2_DATA_DIR
  if (!d) {
    console.error('Set SPIKE2_DATA_DIR (holds the prior spike results, the corpus, and the outputs)')
    process.exit(1)
  }
  return d
}

const CORPUS_FILE = 'annotation-corpus.json'
const RESULTS_FILE = 'annotation-results.json'
const PASS2_FILE = 'annotation-pass2.json'
const JUDGE_FILE = 'annotation-judge.json'
const CORPUS2_FILE = 'annotation-corpus2.json'

/**
 * Build C1 from the prior spike's raw trial records: its 30 arm-C pieces, the constant house-rules
 * block, i.e. the post-U6 production state. Re-scored under scorer v2 at use.
 */
async function buildCorpus() {
  const D = dataDir()
  const files = ['spike-results.json', 'spike-results-run2.json', 'spike-results-run3.json']
  const pieces: Piece[] = []
  for (const f of files) {
    const path = `${D}/${f}`
    if (!existsSync(path)) throw new Error(`missing prior spike results: ${path}`)
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { results: Array<{ arm: string; trial: number; prose: string }> }
    for (const r of parsed.results) {
      if (r.arm !== 'C_static') continue
      pieces.push({ id: `${f.replace('spike-results', 'r').replace('.json', '')}#${r.trial}`, source: f, body: r.prose })
    }
  }
  if (pieces.length !== 30) throw new Error(`expected 30 arm-C pieces, got ${pieces.length}`)

  const P = await prior()
  let sum = 0
  for (const p of pieces) {
    P.assertLooksLikeProse(p.body, 'corpus', 0)
    const v = P.scoreViolations(p.body)
    assertMirrorAgrees(v, mirrorScore(p.body), p.id)
    sum += v.total
  }
  const meanBefore = sum / pieces.length
  console.log(`corpus: ${pieces.length} pieces, mean violations before = ${meanBefore.toFixed(2)} (scorer v${P.SCORER_VERSION})`)
  if (meanBefore <= 0) {
    console.error('PREMISE FAILED — the corpus is already clean; there is nothing for an annotation to fix.')
    process.exitCode = 1
    return
  }
  writeFileSync(`${D}/${CORPUS_FILE}`, JSON.stringify(pieces, null, 2))
  console.log(`wrote ${D}/${CORPUS_FILE}`)
}

// ─────────────────────────────────────────────────────────────────────────────
// The run
// ─────────────────────────────────────────────────────────────────────────────

async function callFixer(
  system: string,
  user: string,
  model: string,
): Promise<{ raw: string; latencyMs: number }> {
  const { callOpenRouter } = await import('../src/lib/ai/openrouter')
  const t0 = Date.now()
  const raw = await callOpenRouter(system, user, {
    model,
    temperature: FIX_TEMPERATURE,
    maxTokens: 2048,
    timeout: 180_000,
    responseFormat: { type: 'json_object' },
    maxRetries: 1,
  })
  return { raw, latencyMs: Date.now() - t0 }
}

async function runFixes(armFilter?: string[], corpusFile = CORPUS_FILE, outFile = RESULTS_FILE) {
  const D = dataDir()
  const P = await prior()
  const pieces = JSON.parse(readFileSync(`${D}/${corpusFile}`, 'utf8')) as Piece[]
  const arms = armFilter ? FIX_ARMS.filter((a) => armFilter.includes(a)) : FIX_ARMS
  if (arms.length === 0) throw new Error('no arms selected')
  const unknown = (armFilter ?? []).filter((a) => !(FIX_ARMS as string[]).includes(a))
  if (unknown.length) throw new Error(`unknown arms: ${unknown.join(', ')}`)

  const outPath = `${D}/${outFile}`
  const prev = existsSync(outPath)
    ? (JSON.parse(readFileSync(outPath, 'utf8')) as { records: FixRecord[]; failures: Failure[] })
    : { records: [], failures: [] }
  const records: FixRecord[] = prev.records
  const failures: Failure[] = prev.failures
  const done = new Set(records.map((r) => `${r.pieceId}|${r.arm}`))

  const flush = () => writeFileSync(outPath, JSON.stringify({ records, failures }, null, 2))
  let spend = records.reduce((a, r) => a + r.estUsd, 0)

  // PIECE-OUTER, ARM-INNER — deliberately. The prior spike ran every trial of one arm before
  // starting the next, which left "arm" confounded with "batch": provider-side drift between
  // sessions was not separable from the between-arm contrast, and it is named as a limit in that
  // analysis. Interleaving the arms within each piece removes that confound here.
  for (const piece of pieces) {
    for (const arm of arms) {
      if (done.has(`${piece.id}|${arm}`)) continue
      const mBefore = mirrorScore(piece.body)
      assertMirrorAgrees(P.scoreViolations(piece.body), mBefore, piece.id)
      const user = buildFixPrompt(arm, piece.body, mBefore.violations)
      const model = ARM_MODEL[arm]

      let raw: string | null = null
      let lastError = ''
      let latencyMs = 0
      for (let attempt = 0; attempt < 3 && raw === null; attempt++) {
        try {
          const r = await callFixer(FIXER_SYSTEM, user, model)
          raw = r.raw
          latencyMs = r.latencyMs
        } catch (err) {
          lastError = (err as Error).message
          console.log(`${arm} ${piece.id} transport attempt ${attempt}: FAILED — ${lastError.slice(0, 120)}`)
        }
      }
      if (raw === null) {
        failures.push({ pieceId: piece.id, arm, reason: `transport: ${lastError}` })
        flush()
        continue
      }

      // Scored exactly once. A scoring failure is RECORDED, never redrawn — redrawing would filter
      // the sample on a criterion correlated with the outcome.
      try {
        const after = P.extractProse(raw)
        P.assertLooksLikeProse(after, arm, 0)
        const a = analyse(piece.body, after, P.scoreViolations)
        const rec: FixRecord = {
          pieceId: piece.id,
          arm,
          model,
          latencyMs,
          promptChars: FIXER_SYSTEM.length + user.length,
          completionChars: raw.length,
          estUsd: estUsd(model, FIXER_SYSTEM.length + user.length, raw.length),
          afterText: after,
          ...a,
        }
        records.push(rec)
        spend += rec.estUsd
        console.log(
          `${arm} ${piece.id}: ${a.beforeTotal}→${a.afterTotal} (Δ${a.delta}) damage=${a.sourceDamage ? 'Y' : 'n'} flagSurv=${a.flaggedSurvival?.toFixed(2)} cleanSurv=${a.cleanSurvival?.toFixed(2)} words=${a.fact.wordsBefore}→${a.fact.wordsAfter} est$${spend.toFixed(2)}`,
        )
      } catch (err) {
        failures.push({ pieceId: piece.id, arm, reason: `scoring: ${(err as Error).message}` })
        console.log(`${arm} ${piece.id}: DROPPED — ${(err as Error).message.slice(0, 120)}`)
      }
      flush()
    }
  }
  flush()
  console.log(`\n${records.length} records, ${failures.length} failures, estimated spend $${spend.toFixed(2)}`)
}

/** P2 — re-annotate F3's output and fix it again. Does iteration converge to zero? */
async function runPass2() {
  const D = dataDir()
  const P = await prior()
  const { records } = JSON.parse(readFileSync(`${D}/${RESULTS_FILE}`, 'utf8')) as { records: FixRecord[] }
  const seed = records.filter((r) => r.arm === 'F3_annotated_preserve')
  if (seed.length === 0) throw new Error('no F3 records to iterate on')

  const outPath = `${D}/${PASS2_FILE}`
  const prev = existsSync(outPath)
    ? (JSON.parse(readFileSync(outPath, 'utf8')) as { records: FixRecord[]; failures: Failure[] })
    : { records: [], failures: [] }
  const out: FixRecord[] = prev.records
  const failures: Failure[] = prev.failures
  const done = new Set(out.map((r) => r.pieceId))
  const flush = () => writeFileSync(outPath, JSON.stringify({ records: out, failures }, null, 2))

  for (const s of seed) {
    if (done.has(s.pieceId)) continue
    const body = s.afterText
    const m = mirrorScore(body)
    assertMirrorAgrees(P.scoreViolations(body), m, `${s.pieceId}/p2`)
    if (m.counts.total === 0) {
      // Already clean after pass 1. Recorded as a no-op rather than dropped — excluding it would
      // bias pass 2's mean toward the pieces that were hardest to fix.
      const a = analyse(body, body, P.scoreViolations)
      out.push({
        pieceId: s.pieceId,
        arm: 'P2_noop_already_clean',
        model: FIXER_MODEL,
        latencyMs: 0,
        promptChars: 0,
        completionChars: 0,
        estUsd: 0,
        afterText: body,
        ...a,
      })
      flush()
      continue
    }
    const user = buildFixPrompt('F3_annotated_preserve', body, m.violations)
    try {
      const { raw, latencyMs } = await callFixer(FIXER_SYSTEM, user, FIXER_MODEL)
      const after = P.extractProse(raw)
      P.assertLooksLikeProse(after, 'P2', 0)
      const a = analyse(body, after, P.scoreViolations)
      out.push({
        pieceId: s.pieceId,
        arm: 'P2',
        model: FIXER_MODEL,
        latencyMs,
        promptChars: FIXER_SYSTEM.length + user.length,
        completionChars: raw.length,
        estUsd: estUsd(FIXER_MODEL, FIXER_SYSTEM.length + user.length, raw.length),
        afterText: after,
        ...a,
      })
      console.log(`P2 ${s.pieceId}: ${a.beforeTotal}→${a.afterTotal} (Δ${a.delta}) damage=${a.sourceDamage ? 'Y' : 'n'}`)
    } catch (err) {
      failures.push({ pieceId: s.pieceId, arm: 'P2', reason: (err as Error).message })
      console.log(`P2 ${s.pieceId}: DROPPED — ${(err as Error).message.slice(0, 120)}`)
    }
    flush()
  }
  flush()
}

/**
 * C2 — the generalization set: fresh pieces on a SECOND article, generated with the byte-identical
 * arm-C prompt of the prior spike (imported constants would be ideal; the prior harness does not
 * export them, so the block below is reproduced verbatim and pinned by a selftest-adjacent comment).
 */
const STATIC_HOUSE_RULES = `### HOUSE STYLE CONSTRAINTS (apply to every publication — these are hard limits)

- max_sentence_words: 25
- max_paragraph_sentences: 5
- rhetorical_questions_in_body: forbidden (allowed only in a closing prompt to the reader)
- exclamation_points_in_body: forbidden (allowed only in headlines)

Every sentence and paragraph you write must satisfy these before you consider the piece done.
`

async function generateCorpus2(n: number) {
  const D = dataDir()
  const P = await prior()
  const { GENERATE_FREEFORM_TEXT } = await import('../src/lib/ai/text-prompts')
  const { assembleLensText } = await import('../src/lib/lens/lens-assembly')
  const { callOpenRouter } = await import('../src/lib/ai/openrouter')

  const rows = JSON.parse(readFileSync(`${D}/live-lens-docs.json`, 'utf8')) as Array<{
    workspace: string | null
    lens_type: string
    doc: string
  }>
  const lensRow = rows.find((r) => r.lens_type === 'master' && r.workspace === 'xyz-2')
  if (!lensRow) throw new Error('no xyz-2 master lens in the dump')
  const lensMarkdown = assembleLensText(
    { lens_type: 'master', json_payload: { master_lens_md: lensRow.doc } },
    '(No creator lens defined)',
  )
  const article = JSON.parse(readFileSync(`${D}/spike-article-2.json`, 'utf8')) as { title: string; body: string }

  const userPrompt = `
## SOURCE ARTICLE
**Title:** ${article.title}

${article.body}

---

## CREATOR LENS
${STATIC_HOUSE_RULES}${lensMarkdown}

---

## REQUESTED FORMAT
A short news piece for the publication's newsletter.
Target length: about 400 words.

---

Write the piece in EXACTLY the requested format, in the creator's voice, grounded in the source article. Return the JSON shape defined in your system prompt.
`.trim()

  const outPath = `${D}/${CORPUS2_FILE}`
  const pieces: Piece[] = existsSync(outPath) ? (JSON.parse(readFileSync(outPath, 'utf8')) as Piece[]) : []
  while (pieces.length < n) {
    try {
      const raw = await callOpenRouter(GENERATE_FREEFORM_TEXT, userPrompt, {
        model: FIXER_MODEL,
        temperature: 0.7,
        maxTokens: 2048,
        timeout: 180_000,
        responseFormat: { type: 'json_object' },
        maxRetries: 1,
      })
      const prose = P.extractProse(raw)
      P.assertLooksLikeProse(prose, 'gen2', pieces.length)
      const v = P.scoreViolations(prose)
      assertMirrorAgrees(v, mirrorScore(prose), `gen2#${pieces.length}`)
      pieces.push({ id: `a2#${pieces.length}`, source: 'article-2', body: prose })
      console.log(`gen2 #${pieces.length - 1}: violations=${v.total}`)
      writeFileSync(outPath, JSON.stringify(pieces, null, 2))
    } catch (err) {
      console.log(`gen2: DROPPED — ${(err as Error).message.slice(0, 140)}`)
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// SECONDARY-J — the claim-coverage judge. One trial per pair: a SIGNAL, not a result.
// ─────────────────────────────────────────────────────────────────────────────

const JUDGE_SYSTEM = `You compare two versions of the same news piece: BEFORE and AFTER a copy edit.

List every MATERIAL claim that the BEFORE version asserts and the AFTER version does not — a fact, figure, attribution, or consequence a reader would lose. Ignore pure wording, ordering, and style changes.

Also list every material claim the AFTER version asserts that the BEFORE version does not.

Return ONLY {"omitted": ["..."], "added": ["..."]}.`

const JUDGE_PLANT_BEFORE = `Regulators approved the RM3.06 billion deal on Tuesday. Bank Negara Malaysia said the review took eleven months. Analysts called that unusually slow.

Costs fell 12% over the same period. The regulator declined to comment on the delay.`

const JUDGE_PLANT_AFTER = `Regulators approved the deal on Tuesday.

Costs fell 12% over the same period.`

async function runJudge() {
  const D = dataDir()
  const { callOpenRouter } = await import('../src/lib/ai/openrouter')
  const { parseAIResponse } = await import('../src/lib/ai/openrouter')

  const ask = async (before: string, after: string) => {
    const raw = await callOpenRouter(
      JUDGE_SYSTEM,
      `## BEFORE\n\n${before}\n\n---\n\n## AFTER\n\n${after}`,
      { model: JUDGE_MODEL, temperature: 0, maxTokens: 1200, timeout: 120_000, responseFormat: { type: 'json_object' }, maxRetries: 1 },
    )
    const parsed = parseAIResponse(raw) as { omitted?: string[]; added?: string[] } | null
    if (!parsed) throw new Error('judge returned unparseable output')
    return { omitted: parsed.omitted ?? [], added: parsed.added ?? [], estUsd: estUsd(JUDGE_MODEL, before.length + after.length + JUDGE_SYSTEM.length, raw.length) }
  }

  // Non-vacuity: a judge that never reports an omission cannot certify preservation.
  const plant = await ask(JUDGE_PLANT_BEFORE, JUDGE_PLANT_AFTER)
  console.log(`judge gate — planted omissions found: ${plant.omitted.length}`)
  if (plant.omitted.length < 2) {
    console.error('JUDGE GATE FAILED — the judge missed a deleted paragraph. Not running it on the corpus.')
    process.exitCode = 1
    return
  }
  const identity = await ask(JUDGE_PLANT_BEFORE, JUDGE_PLANT_BEFORE)
  console.log(`judge gate — identity pair reports ${identity.omitted.length} omitted, ${identity.added.length} added`)

  const { records } = JSON.parse(readFileSync(`${D}/${RESULTS_FILE}`, 'utf8')) as { records: FixRecord[] }
  const corpus = JSON.parse(readFileSync(`${D}/${CORPUS_FILE}`, 'utf8')) as Piece[]
  const bodyOf = new Map(corpus.map((p) => [p.id, p.body]))

  const outPath = `${D}/${JUDGE_FILE}`
  const out: Array<{ pieceId: string; arm: string; omitted: string[]; added: string[] }> = existsSync(outPath)
    ? JSON.parse(readFileSync(outPath, 'utf8'))
    : []
  const done = new Set(out.map((o) => `${o.pieceId}|${o.arm}`))
  let spend = 0

  for (const arm of ['F0_blind', 'F3_annotated_preserve']) {
    for (const r of records.filter((x) => x.arm === arm)) {
      if (done.has(`${r.pieceId}|${arm}`)) continue
      const before = bodyOf.get(r.pieceId)
      if (!before) continue
      try {
        const j = await ask(before, r.afterText)
        spend += j.estUsd
        out.push({ pieceId: r.pieceId, arm, omitted: j.omitted, added: j.added })
        console.log(`judge ${arm} ${r.pieceId}: omitted=${j.omitted.length} added=${j.added.length} est$${spend.toFixed(2)}`)
      } catch (err) {
        console.log(`judge ${arm} ${r.pieceId}: DROPPED — ${(err as Error).message.slice(0, 100)}`)
      }
      writeFileSync(outPath, JSON.stringify(out, null, 2))
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Report
// ─────────────────────────────────────────────────────────────────────────────

function pct(x: number): string {
  return `${(x * 100).toFixed(0)}%`
}

function summarizeArm(rs: FixRecord[]) {
  const after = rs.map((r) => r.afterTotal)
  const before = rs.map((r) => r.beforeTotal)
  const deltas = rs.map((r) => r.delta)
  const surv = rs.map((r) => r.flaggedSurvival).filter((x): x is number => x !== null)
  const csurv = rs.map((r) => r.cleanSurvival).filter((x): x is number => x !== null)
  return {
    n: rs.length,
    meanBefore: +mean(before).toFixed(2),
    meanAfter: +mean(after).toFixed(2),
    sdAfter: +sd(after).toFixed(2),
    meanDelta: +mean(deltas).toFixed(2),
    minDelta: Math.min(...deltas),
    maxDelta: Math.max(...deltas),
    clean: rs.filter((r) => r.clean).length,
    worse: rs.filter((r) => r.worse).length,
    unchanged: rs.filter((r) => r.unchanged).length,
    sourceDamage: rs.filter((r) => r.sourceDamage).length,
    droppedNumbers: rs.filter((r) => r.fact.droppedNumbers.length > 0).length,
    droppedEntities: rs.filter((r) => r.fact.droppedEntities.length > 0).length,
    invented: rs.filter((r) => r.invented).length,
    meanWordDeltaPct: +mean(rs.map((r) => r.fact.wordDeltaPct)).toFixed(1),
    minWordDeltaPct: Math.min(...rs.map((r) => r.fact.wordDeltaPct)),
    meanFlaggedSurvival: +mean(surv).toFixed(3),
    meanCleanSurvival: +mean(csurv).toFixed(3),
    meanSlopDelta: +mean(rs.map((r) => r.slopAfter - r.slopBefore)).toFixed(2),
    meanBulletDelta: +mean(rs.map((r) => r.bulletAfter - r.bulletBefore)).toFixed(3),
    meanLatencyMs: Math.round(mean(rs.map((r) => r.latencyMs))),
    estUsdPerPiece: +mean(rs.map((r) => r.estUsd)).toFixed(4),
    estUsdTotal: +rs.reduce((a, r) => a + r.estUsd, 0).toFixed(2),
  }
}

function report() {
  const D = dataDir()
  const { records, failures } = JSON.parse(readFileSync(`${D}/${RESULTS_FILE}`, 'utf8')) as {
    records: FixRecord[]
    failures: Failure[]
  }
  const arms = Array.from(new Set(records.map((r) => r.arm)))
  const byArm = new Map(arms.map((a) => [a, records.filter((r) => r.arm === a)]))

  console.log('\n=== PER ARM ===')
  const table: Record<string, ReturnType<typeof summarizeArm>> = {}
  for (const a of arms) table[a] = summarizeArm(byArm.get(a)!)
  console.log(JSON.stringify(table, null, 2))

  // Paired contrasts, on the intersection of pieces that survived BOTH arms.
  const paired = (x: string, y: string) => {
    const mx = new Map(byArm.get(x)!.map((r) => [r.pieceId, r]))
    const my = new Map(byArm.get(y)!.map((r) => [r.pieceId, r]))
    const ids = Array.from(mx.keys()).filter((i) => my.has(i))
    if (ids.length < 3) return null
    const r = pairedTest(ids.map((i) => mx.get(i)!.afterTotal), ids.map((i) => my.get(i)!.afterTotal))
    return {
      contrast: `${x} − ${y}`,
      n: r.n,
      meanDiff: +r.meanDiff.toFixed(2),
      ci: [+r.ci[0].toFixed(2), +r.ci[1].toFixed(2)],
      t: +r.t.toFixed(2),
      p: +r.p.toFixed(4),
      relToY: `${(((mean(ids.map((i) => mx.get(i)!.afterTotal)) - mean(ids.map((i) => my.get(i)!.afterTotal))) / mean(ids.map((i) => my.get(i)!.afterTotal))) * 100).toFixed(0)}%`,
    }
  }

  console.log('\n=== PAIRED CONTRASTS (on violations after) ===')
  const contrasts = [
    ['F2_annotated', 'F1_rules'],
    ['F1_rules', 'F0_blind'],
    ['F2_annotated', 'F0_blind'],
    ['F3_annotated_preserve', 'F2_annotated'],
    ['F4_annotated_haiku', 'F2_annotated'],
  ]
  for (const [x, y] of contrasts) {
    if (!byArm.has(x) || !byArm.has(y)) continue
    const r = paired(x, y)
    if (r) console.log(JSON.stringify(r))
  }

  console.log('\n=== BEFORE → AFTER, per arm (paired against the same pieces) ===')
  for (const a of arms) {
    const rs = byArm.get(a)!
    const r = pairedTest(rs.map((x) => x.afterTotal), rs.map((x) => x.beforeTotal))
    console.log(
      `${a}: mean ${mean(rs.map((x) => x.beforeTotal)).toFixed(2)} → ${mean(rs.map((x) => x.afterTotal)).toFixed(2)}, Δ ${r.meanDiff.toFixed(2)} CI [${r.ci[0].toFixed(2)}, ${r.ci[1].toFixed(2)}] t=${r.t.toFixed(2)} p=${r.p.toExponential(2)}`,
    )
  }

  console.log('\n=== DELTA DISTRIBUTION (violations after − before) ===')
  for (const a of arms) {
    const hist = new Map<number, number>()
    for (const r of byArm.get(a)!) hist.set(r.delta, (hist.get(r.delta) ?? 0) + 1)
    const keys = Array.from(hist.keys()).sort((p, q) => p - q)
    console.log(`${a}: ${keys.map((k) => `${k >= 0 ? '+' : ''}${k}×${hist.get(k)}`).join('  ')}`)
  }

  console.log('\n=== DAMAGE DETAIL ===')
  for (const a of arms) {
    const rs = byArm.get(a)!
    const dmg = rs.filter((r) => r.sourceDamage)
    console.log(
      `${a}: ${dmg.length}/${rs.length} damaged (${pct(dmg.length / rs.length)}); dropped numbers on ${rs.filter((r) => r.fact.droppedNumbers.length).length}; dropped entities on ${rs.filter((r) => r.fact.droppedEntities.length).length}; invented on ${rs.filter((r) => r.invented).length}`,
    )
    for (const r of dmg.slice(0, 4)) {
      console.log(
        `   ${r.pieceId}: -num[${r.fact.droppedNumbers.slice(0, 5).join(', ')}] -ent[${r.fact.droppedEntities.slice(0, 5).join(', ')}] words ${r.fact.wordsBefore}→${r.fact.wordsAfter}`,
      )
    }
  }

  if (existsSync(`${D}/${PASS2_FILE}`)) {
    const p2 = JSON.parse(readFileSync(`${D}/${PASS2_FILE}`, 'utf8')) as { records: FixRecord[] }
    const all = p2.records
    console.log('\n=== PASS 2 (F3 output re-annotated and re-fixed) ===')
    console.log(
      JSON.stringify(
        {
          n: all.length,
          noopAlreadyClean: all.filter((r) => r.arm === 'P2_noop_already_clean').length,
          meanBefore: +mean(all.map((r) => r.beforeTotal)).toFixed(2),
          meanAfter: +mean(all.map((r) => r.afterTotal)).toFixed(2),
          clean: all.filter((r) => r.clean).length,
          worse: all.filter((r) => r.worse).length,
          sourceDamage: all.filter((r) => r.sourceDamage).length,
        },
        null,
        2,
      ),
    )
  }

  if (existsSync(`${D}/${JUDGE_FILE}`)) {
    const j = JSON.parse(readFileSync(`${D}/${JUDGE_FILE}`, 'utf8')) as Array<{
      pieceId: string
      arm: string
      omitted: string[]
      added: string[]
    }>
    console.log('\n=== SECONDARY-J (claim coverage; one trial per pair — a signal, not a result) ===')
    for (const arm of Array.from(new Set(j.map((x) => x.arm)))) {
      const rs = j.filter((x) => x.arm === arm)
      console.log(
        `${arm}: n=${rs.length} mean omitted=${mean(rs.map((r) => r.omitted.length)).toFixed(2)} mean added=${mean(rs.map((r) => r.added.length)).toFixed(2)} pieces with ≥1 omission=${rs.filter((r) => r.omitted.length > 0).length}`,
      )
    }
  }

  if (existsSync(`${D}/annotation-results-c2.json`)) {
    const c2 = JSON.parse(readFileSync(`${D}/annotation-results-c2.json`, 'utf8')) as { records: FixRecord[] }
    console.log('\n=== C2 (second article) ===')
    for (const a of Array.from(new Set(c2.records.map((r) => r.arm)))) {
      console.log(`${a}: ${JSON.stringify(summarizeArm(c2.records.filter((r) => r.arm === a)))}`)
    }
  }

  const totalSpend = records.reduce((a, r) => a + r.estUsd, 0)
  console.log(`\nfailures: ${failures.length}; estimated spend on the main run: $${totalSpend.toFixed(2)}`)
  const short = arms.filter((a) => byArm.get(a)!.length !== byArm.get(arms[0])!.length)
  if (short.length) console.error(`\nUNEQUAL ARMS — ${short.join(', ')}. Paired contrasts use the intersection; per-arm means do not.`)
}

// ─────────────────────────────────────────────────────────────────────────────

async function main() {
  const [cmd, ...rest] = process.argv.slice(2)
  if (cmd === 'selftest') await selftest()
  else if (cmd === 'corpus') await buildCorpus()
  else if (cmd === 'run') await runFixes(rest.length ? rest : undefined)
  else if (cmd === 'run-c2') await runFixes(rest.length ? rest : undefined, CORPUS2_FILE, 'annotation-results-c2.json')
  else if (cmd === 'pass2') await runPass2()
  else if (cmd === 'gen2') await generateCorpus2(Number(rest[0]) || 10)
  else if (cmd === 'judge') await runJudge()
  else if (cmd === 'report') report()
  else console.log('usage: selftest | corpus | run [arms...] | run-c2 [arms...] | pass2 | gen2 [n] | judge | report')
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
