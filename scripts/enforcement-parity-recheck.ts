/**
 * ENG-250 (U14) — the parity re-check of the SHIPPED enforcement loop.
 *
 * Pre-registration: `docs/analysis/2026-08-07-enforcement-parity-recheck.md` — bounds fixed and
 * committed BEFORE the first model call. Read it first; this header only restates the shape.
 *
 * The question: does the shipped `enforceConstraints` — the real function, uninjected, kill
 * switch at default — move anything the claim check reads, over a corpus of the enforcement
 * spike's shape? GATE A demands a clean zero on the corrected comparator; GATE B holds the
 * spike's cleanSurvival bar; GATE C holds the effect direction. Any breach → report and STOP.
 *
 *   npx tsx scripts/enforcement-parity-recheck.ts selftest     # non-vacuity gates, no env
 *   npx tsx scripts/enforcement-parity-recheck.ts corpus [n]   # pull inputs, generate n pieces (default 30)
 *   npx tsx scripts/enforcement-parity-recheck.ts run          # run the shipped loop over the corpus
 *   npx tsx scripts/enforcement-parity-recheck.ts report       # print the gate verdicts
 *
 * All run state lives under /tmp/enforce-recheck/ and never enters the repo (production client
 * material — the same rule both spikes followed).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'

import { enforceConstraints, scanEnforceableViolations } from '../src/lib/content/slop/enforce-constraints'
import { furnitureRegressions } from '../src/lib/content/slop/furniture-parity'
import { judgedContentMoved } from '../src/lib/content/slop/judged-content'
import { splitSentences } from '../src/lib/content/slop/sentences'
import type { DerivedConstraints } from '../src/lib/lens/writer-constraints'

const DIR = '/tmp/enforce-recheck'
const CORPUS = `${DIR}/corpus.json`
const RESULTS = `${DIR}/results.json`
const SPEND = `${DIR}/spend.json`

/** Pinned inputs — see the prereg's Method section. */
const LENS_VERSION_ID = '70cffe0e-af03-457f-903b-780aa81e61da'
const ARTICLE_ID = '1786018625'
const DEFAULT_N = 30

/** The spike's constraint values: the lens's own 20/4, both forbids — matching its scorer. */
const RECHECK_CONSTRAINTS: DerivedConstraints = {
  maxSentenceWords: 20,
  maxParagraphSentences: 4,
  forbidBodyQuestions: true,
  forbidBodyExclamations: true,
  questionExemption: 'the closing engagement prompt',
  exclamationExemption: 'emoji-prefixed headlines',
  derivedFields: [],
}

/**
 * Arm C's block, VERBATIM from `spike-projection-delivery.ts` (module-private there; copied with
 * provenance rather than exported, to leave the frozen spike instrument untouched).
 */
const STATIC_HOUSE_RULES = `### HOUSE STYLE CONSTRAINTS (apply to every publication — these are hard limits)

- max_sentence_words: 25
- max_paragraph_sentences: 5
- rhetorical_questions_in_body: forbidden (allowed only in a closing prompt to the reader)
- exclamation_points_in_body: forbidden (allowed only in headlines)

Every sentence and paragraph you write must satisfy these before you consider the piece done.
`

// ── spend ceiling (pre-registered: $8) ──────────────────────────────────────────────────────────

const SPEND_CEILING_USD = 8
/** chars/3.5 at Sonnet's padded published rates — the same estimate discipline as the spikes. */
function estUsd(promptChars: number, completionChars: number): number {
  return ((promptChars / 3.5) * 3 + (completionChars / 3.5) * 15) / 1_000_000
}
function readSpend(): number {
  return existsSync(SPEND) ? (JSON.parse(readFileSync(SPEND, 'utf8')) as { usd: number }).usd : 0
}
function addSpend(usd: number): number {
  const total = readSpend() + usd
  writeFileSync(SPEND, JSON.stringify({ usd: total }))
  return total
}
function assertBudget(): void {
  const usd = readSpend()
  if (usd > SPEND_CEILING_USD) {
    throw new Error(`SPEND CEILING BREACHED: ~$${usd.toFixed(2)} > $${SPEND_CEILING_USD} — aborting per prereg`)
  }
}

// ── env (scripts convention — see slop-upstream-probe.ts) ───────────────────────────────────────

function loadEnv(): void {
  const envPath = ['.env.local', '../.env.local'].find((p) => existsSync(p))
  if (!envPath) throw new Error('.env.local not found')
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
  }
}

// ── the prior scorer, imported not copied (argv blanked around its CLI dispatch) ────────────────

interface Violations {
  longSentences: number
  longParagraphs: number
  bodyQuestions: number
  bodyExclamations: number
  total: number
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
  process.argv = [saved[0]!, saved[1]!]
  try {
    PRIOR = (await import('./spike-projection-delivery')) as unknown as PriorHarness
  } finally {
    process.argv = saved
  }
  return PRIOR
}

// ── clean-sentence survival (GATE B) — the spike's `targeting`, on the shipped output ───────────

function normalizeWs(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

/**
 * Share of the ORIGINAL's clean (unflagged) sentences surviving verbatim into the shipped text,
 * and the flagged share beside it. Flagged = overlapping any of the loop's own violation spans.
 */
export function survival(
  original: string,
  shipped: string,
  constraints: DerivedConstraints,
): { cleanSurvival: number | null; flaggedSurvival: number | null; cleanCount: number } {
  const violations = scanEnforceableViolations(original, constraints, [], [])
  const spans = splitSentences(original).map((s) => ({
    text: original.slice(s.start, s.end),
    start: s.start,
    end: s.end,
  }))
  const flaggedSpan = (s: { start: number; end: number }) =>
    violations.some((v) => s.start < v.end && s.end > v.start)
  const flagged = spans.filter(flaggedSpan)
  const clean = spans.filter((s) => !flaggedSpan(s))
  const shippedNorm = normalizeWs(shipped)
  const survives = (s: { text: string }) => shippedNorm.includes(normalizeWs(s.text))
  return {
    cleanSurvival: clean.length ? clean.filter(survives).length / clean.length : null,
    flaggedSurvival: flagged.length ? flagged.filter(survives).length / flagged.length : null,
    cleanCount: clean.length,
  }
}

// ── selftest — the run-time non-vacuity gates (pre-registered) ──────────────────────────────────

function selftest(): void {
  const checks: Array<[string, boolean]> = [
    [
      'comparator catches a planted SIGN FLIP',
      judgedContentMoved('Output fell -5% in May.', 'Output rose 5% in May.').includes('figures'),
    ],
    [
      'comparator catches a planted dropped ATTRIBUTION',
      judgedContentMoved('Held, according to Reuters.', 'Held, sources said.').includes('attributions'),
    ],
    [
      'comparator catches a planted changed FIGURE',
      judgedContentMoved('Rates at 3.00%.', 'Rates at 3.25%.').includes('figures'),
    ],
    [
      'comparator does NOT read a re-rendered range as a move',
      judgedContentMoved('The 2024-2026 plan.', 'The 2024 to 2026 plan.').length === 0,
    ],
    [
      'furniture gate catches a dropped citation marker',
      furnitureRegressions('Held¹ today.', 'Held today.').includes('citation-markers'),
    ],
    (() => {
      const s = survival(
        'Short one. This deliberately overlong sentence keeps running on and on, well past the twenty word limit, by any honest count anyone could possibly take here today.',
        'Short one. Split now.',
        RECHECK_CONSTRAINTS,
      )
      return ['survival: identity-clean sentence survives, flagged one gone', s.cleanSurvival === 1 && s.flaggedSurvival === 0] as [string, boolean]
    })(),
    (() => {
      const s = survival('First short line here. Second short line too.', 'Entirely different text now.', RECHECK_CONSTRAINTS)
      return ['survival: wholesale rewrite scores 0 clean survival', s.cleanSurvival === 0] as [string, boolean]
    })(),
    ['budget arithmetic: 1M prompt chars ≈ $0.86', Math.abs(estUsd(1_000_000, 0) - 0.857) < 0.01],
  ]
  for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`)
  process.exitCode = checks.every(([, ok]) => ok) ? 0 : 1
}

// ── corpus — pull pinned inputs, generate n arm-C pieces ────────────────────────────────────────

interface Piece {
  id: string
  body: string
  spikeScorerTotal: number
}

async function corpus(n: number): Promise<void> {
  loadEnv()
  mkdirSync(DIR, { recursive: true })
  const P = await prior()
  const { createClient } = await import('@supabase/supabase-js')
  const { assembleLensText } = await import('../src/lib/lens/lens-assembly')
  const { callOpenRouter } = await import('../src/lib/ai/openrouter')
  const { GENERATE_FREEFORM_TEXT } = await import('../src/lib/ai/text-prompts')

  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })

  const lens = await sb.from('lens_versions').select('id, lens_type, json_payload').eq('id', LENS_VERSION_ID).single()
  if (lens.error || !lens.data) throw new Error(`lens pull failed: ${lens.error?.message}`)
  const lensMarkdown = assembleLensText(
    {
      lens_type: 'master',
      json_payload: (lens.data as { json_payload: Record<string, unknown> }).json_payload,
    },
    '(No creator lens defined)',
  )
  if (lensMarkdown.length < 2000) throw new Error(`lens assembled to ${lensMarkdown.length} chars — wrong version?`)

  const article = await sb.from('news').select('id, title, deep_research_article').eq('id', ARTICLE_ID).single()
  if (article.error || !article.data) throw new Error(`article pull failed: ${article.error?.message}`)
  const a = article.data as { title: string; deep_research_article: string }

  const userPrompt = `
## SOURCE ARTICLE
**Title:** ${a.title}

${a.deep_research_article}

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

  const pieces: Piece[] = existsSync(CORPUS) ? (JSON.parse(readFileSync(CORPUS, 'utf8')) as Piece[]) : []
  while (pieces.length < n) {
    assertBudget()
    const raw = await callOpenRouter(GENERATE_FREEFORM_TEXT, userPrompt, {
      model: 'anthropic/claude-sonnet-4.5',
      temperature: 0.7,
      maxTokens: 2048,
      timeout: 180_000,
      responseFormat: { type: 'json_object' },
      maxRetries: 1,
    })
    addSpend(estUsd(userPrompt.length + GENERATE_FREEFORM_TEXT.length, raw.length))
    try {
      const prose = P.extractProse(raw)
      P.assertLooksLikeProse(prose, 'recheck-gen', pieces.length)
      const v = P.scoreViolations(prose)
      pieces.push({ id: `rc#${pieces.length}`, body: prose, spikeScorerTotal: v.total })
      writeFileSync(CORPUS, JSON.stringify(pieces, null, 2))
      console.log(`gen #${pieces.length - 1}: spikeScorer=${v.total}  (~$${readSpend().toFixed(2)})`)
    } catch (err) {
      console.log(`gen: DROPPED — ${(err as Error).message.slice(0, 120)}`)
    }
  }
  console.log(`corpus complete: ${pieces.length} pieces, est spend ~$${readSpend().toFixed(2)}`)
}

// ── run — the SHIPPED loop, uninjected ──────────────────────────────────────────────────────────

interface Row {
  id: string
  outcome: string
  passes: number
  /** Per accepted pass: violations remaining in its candidate (run-2 instrument addition). */
  passViolationsAfter: Array<number | null>
  rejectedReasons: string[]
  violationsBefore: number | null
  violationsShipped: number | null
  spikeScorerBefore: number
  spikeScorerShipped: number
  moved: string[]
  furniture: string[]
  cleanSurvival: number | null
  flaggedSurvival: number | null
  latencyMs: number
}

async function run(): Promise<void> {
  loadEnv()
  // The switch defaults OFF since #542 F13 — the harness measures the loop AS IF ENABLED, which
  // is the explicit operator action production would take. Set here, visibly, not inherited.
  process.env.CONSTRAINT_ENFORCEMENT_ENABLED = 'true'
  const P = await prior()
  const pieces = JSON.parse(readFileSync(CORPUS, 'utf8')) as Piece[]
  if (pieces.length === 0) throw new Error('empty corpus')

  // Premise gate (pre-registered): something to enforce.
  const meanBefore =
    pieces.reduce((s, p) => s + scanEnforceableViolations(p.body, RECHECK_CONSTRAINTS, [], []).length, 0) /
    pieces.length
  if (meanBefore === 0) throw new Error('premise gate: corpus is already clean — nothing to measure')
  console.log(`premise: mean loop-scan violations before = ${meanBefore.toFixed(2)}\n`)

  const rows: Row[] = existsSync(RESULTS) ? (JSON.parse(readFileSync(RESULTS, 'utf8')) as Row[]) : []
  const done = new Set(rows.map((r) => r.id))
  for (const piece of pieces) {
    if (done.has(piece.id)) continue
    assertBudget()
    const t0 = Date.now()
    const result = await enforceConstraints({
      text: piece.body,
      constraints: RECHECK_CONSTRAINTS,
      seam: 'pipeline-text',
      disclaimerTexts: [],
      outletNames: [],
    })
    const latencyMs = Date.now() - t0
    // Estimate: each pass ≈ one prompt (piece + blocks ~1.4x piece) + one completion (~piece).
    addSpend(estUsd(result.record.passes.length * piece.body.length * 1.6, result.record.passes.length * piece.body.length))

    const s = survival(piece.body, result.text, RECHECK_CONSTRAINTS)
    rows.push({
      id: piece.id,
      outcome: result.record.outcome,
      passes: result.record.passes.length,
      passViolationsAfter: result.record.passes.map((p) => p.violationsAfter),
      rejectedReasons: result.record.passes.flatMap((p) => [...p.rejectedReasons]),
      violationsBefore: result.record.violationsBefore,
      violationsShipped: result.record.violationsShipped,
      spikeScorerBefore: piece.spikeScorerTotal,
      spikeScorerShipped: P.scoreViolations(result.text).total,
      moved: judgedContentMoved(piece.body, result.text),
      furniture: furnitureRegressions(piece.body, result.text),
      cleanSurvival: s.cleanSurvival,
      flaggedSurvival: s.flaggedSurvival,
      latencyMs,
    })
    writeFileSync(RESULTS, JSON.stringify(rows, null, 2))
    console.log(
      `${piece.id.padEnd(7)} ${result.record.outcome.padEnd(14)} passes=${result.record.passes.length} ` +
        `before=${result.record.violationsBefore} shipped=${result.record.violationsShipped} ` +
        `moved=${rows[rows.length - 1]!.moved.join(',') || '-'} clean=${s.cleanSurvival?.toFixed(3) ?? '-'} ` +
        `${(latencyMs / 1000).toFixed(1)}s (~$${readSpend().toFixed(2)})`,
    )
  }
  report()
}

// ── report — the pre-registered gates, verbatim ─────────────────────────────────────────────────

function report(): void {
  const rows = JSON.parse(readFileSync(RESULTS, 'utf8')) as Row[]
  const n = rows.length
  const enforced = rows.filter((r) => r.outcome === 'enforced')
  const movedRows = rows.filter((r) => r.moved.length > 0 || r.furniture.length > 0)
  const meanBefore = rows.reduce((s, r) => s + (r.violationsBefore ?? 0), 0) / n
  const meanShipped = rows.reduce((s, r) => s + (r.violationsShipped ?? 0), 0) / n
  const survivals = enforced.map((r) => r.cleanSurvival).filter((v): v is number => v !== null)
  const meanSurvival = survivals.length ? survivals.reduce((a, b) => a + b, 0) / survivals.length : NaN
  const atOne = survivals.filter((v) => v === 1).length

  console.log('\n─── enforcement parity re-check (pre-registered gates) ───')
  console.log(`pieces:                    ${n}`)
  console.log(`outcomes:                  ${JSON.stringify(rows.reduce((m: Record<string, number>, r) => ({ ...m, [r.outcome]: (m[r.outcome] ?? 0) + 1 }), {}))}`)
  console.log(`mean violations before:    ${meanBefore.toFixed(2)} (loop scan) / ${(rows.reduce((s, r) => s + r.spikeScorerBefore, 0) / n).toFixed(2)} (spike scorer)`)
  console.log(`mean violations shipped:   ${meanShipped.toFixed(2)} (loop scan) / ${(rows.reduce((s, r) => s + r.spikeScorerShipped, 0) / n).toFixed(2)} (spike scorer)`)
  console.log(`rejected passes:           ${rows.flatMap((r) => r.rejectedReasons).length} (${JSON.stringify(rows.flatMap((r) => r.rejectedReasons))})`)
  console.log(`mean latency:              ${(rows.reduce((s, r) => s + r.latencyMs, 0) / n / 1000).toFixed(1)}s`)
  console.log(`est spend:                 ~$${readSpend().toFixed(2)} of $${SPEND_CEILING_USD}`)

  const gateA = movedRows.length === 0
  console.log(`\nGATE A (parity):           ${gateA ? 'HOLDS' : 'BREACHED'} — ${movedRows.length}/${n} pieces moved judged content`)
  if (!gateA) for (const r of movedRows) console.log(`  ${r.id}: moved=${r.moved.join(',')} furniture=${r.furniture.join(',')}`)

  const gateB = survivals.length > 0 && meanSurvival >= 0.98 && atOne / survivals.length >= 0.9
  console.log(`GATE B (fidelity):         ${gateB ? 'HOLDS' : 'BREACHED'} — mean cleanSurvival ${meanSurvival.toFixed(3)}, ${atOne}/${survivals.length} enforced pieces at 1.0`)

  const gateC = meanShipped <= 0.5 * meanBefore && enforced.length / n >= 0.4
  console.log(`GATE C (effect):           ${gateC ? 'HOLDS' : 'BREACHED'} — shipped/before = ${(meanShipped / meanBefore).toFixed(2)}, enforced clean ${enforced.length}/${n}`)

  console.log(`\nVERDICT: ${gateA && gateB && gateC ? 'ALL GATES HOLD' : 'STOP — see prereg'}`)
  process.exitCode = gateA && gateB && gateC ? 0 : 1
}

const cmd = process.argv[2]
if (cmd === 'selftest') selftest()
else if (cmd === 'corpus') void corpus(Number(process.argv[3] ?? DEFAULT_N))
else if (cmd === 'run') void run()
else if (cmd === 'report') report()
else console.log('usage: selftest | corpus [n] | run | report')
