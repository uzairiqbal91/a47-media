/**
 * ENG-170 U1 — the corpus-parity measurement harness.
 *
 * WHY THIS FILE LIVES IN `scripts/` AND IS NOT NAMED `*.test.ts`
 * -------------------------------------------------------------
 * It makes REAL `safeFetch` calls to live news pages and REAL (billed) judge calls to OpenRouter.
 * vitest's `include` globs are `__tests__/**` and `src/**` (see vitest.config.ts), so nothing under
 * `scripts/` is collected — that is deliberate and load-bearing. If you ever move this file, check
 * the globs first: a collected copy would put live billed network traffic inside `npm run test:run`.
 *
 * WHAT IT MEASURES
 * ----------------
 * The publish rate of the U8 claim check (`checkClaims`) on bodies the writer drafted, holding the
 * evidence set FIXED and varying exactly one thing: which corpus the writer read.
 *
 *   condition `production` — the pre-ENG-170 per-source block: Tavily `raw_content` in `Summary:`
 *                            plus `Key facts:`, wrapped at a flat 4,000 chars. Frozen replica, kept
 *                            here so the baseline stays measurable after the real code changes.
 *   condition `live`       — whatever `buildSynthesisInput` in `src/lib/ai/research-topic.ts`
 *                            currently produces. Before ENG-170 lands this is byte-identical to
 *                            `production` (the harness asserts that and says so); after it lands it
 *                            is the verified-excerpt corpus.
 *
 * METHODOLOGY — this is not optional, see
 * docs/solutions/conventions/llm-judge-verdicts-are-not-deterministic-measure-rates.md
 *   1. Fix the evidence once per topic (retrieval + verification run ONE time, then cached to disk).
 *   2. Repeat every condition ≥3 times. A rate with n=1 is REFUSED, not printed.
 *   3. Judge the misattribution control on EVERY trial, not once per batch.
 *   4. Vary exactly one thing — the writer's corpus. Same evidence, same judge, same prompt.
 *   5. Report rates and the per-topic distribution, never a single verdict.
 *
 * USAGE
 *   npx tsx scripts/corpus-parity-harness.ts --refresh-evidence --limit=4      # gather evidence
 *   npx tsx scripts/corpus-parity-harness.ts --trials=4 --limit=4              # U1 baseline (n≥4)
 *   npx tsx scripts/corpus-parity-harness.ts --trials=3                        # U6 acceptance (all topics)
 *
 * FLAGS
 *   --trials=N            trials per condition per topic (default 3; the harness refuses n<2 rates)
 *   --limit=N             use only the first N topics
 *   --topics=a,b,c        override the built-in topic list
 *   --conditions=x,y      subset of {production,live} (default both)
 *   --refresh-evidence    re-run retrieval + verification instead of reading the cache
 *   --evidence=PATH       evidence cache file (default .corpus-parity/evidence.json)
 *   --out=PATH            write the full per-trial record as JSON
 *   --evidence-only       gather/refresh evidence and exit without judging
 *   --concurrency=N       trials in flight (default 4). Each trial is 1 synthesis + 2 judge calls,
 *                         so this is the wall-clock knob; raise it until the provider pushes back
 *                         (a judge outage is EXCLUDED from the rate, not counted as a block, so
 *                         over-driving degrades sample size rather than corrupting the number).
 */

import { config } from 'dotenv'
import { resolve } from 'path'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'fs'
import { dirname } from 'path'

// Load .env.local before any import that reads process.env at module scope.
config({ path: resolve(__dirname, '../.env.local') })

import { callOpenRouter, HAIKU_MODEL, TOPIC_SYNTHESIS_PROMPT } from '../src/lib/ai'
import { wrapUserContent } from '../src/lib/ai/prompt-safety'
import {
  tavilySearch,
  buildSynthesisInput,
  selectCitedSurvivors,
  RESEARCH_SCORE_FLOOR,
} from '../src/lib/ai/research-topic'
import type { WebSource } from '../src/lib/ai/research-topic'
import { verifySources } from '../src/lib/ai/verify-sources'
import type { VerifiedSource } from '../src/lib/ai/verify-sources'
import { checkClaims } from '../src/lib/content/claim-check'

// ── Topics ──────────────────────────────────────────────────────────────────────────────────────
// DoD #4 requires ≥20 correctly-sourced ARTICLES, so the list is deliberately ~2× that: a topic only
// becomes an article if retrieval finds it AND at least one page survives U2 verification, and the
// measured attrition is roughly half (403s, off-topic filler, paywalled JS shells). Broad across
// beats and regions on purpose — a single beat would measure one outlet's page template, not the
// corpus change.
const DEFAULT_TOPICS = [
  'Malaysia Budget 2026 housing measures',
  'European Central Bank interest rate decision',
  'OPEC production quota agreement',
  'UAE non-oil GDP growth',
  'Saudi Arabia Vision 2030 tourism investment',
  'India monsoon rainfall and crop output',
  'Japan yen intervention by the finance ministry',
  'US Federal Reserve inflation outlook',
  'Singapore GDP growth forecast revision',
  'Indonesia nickel export policy',
  'China property developer debt restructuring',
  'Nigeria fuel subsidy reform',
  'Brazil Amazon deforestation rate',
  'Egypt IMF loan programme review',
  'Pakistan inflation rate latest data',
  'Vietnam semiconductor manufacturing investment',
  'Turkey central bank policy rate',
  'South Africa electricity load shedding',
  'Qatar LNG expansion project',
  'Kenya mobile money regulation',
  'Philippines typhoon disaster response',
  'Argentina peso devaluation',
  'Australia critical minerals export deal',
  'Mexico nearshoring manufacturing investment',
  'Bank of England monetary policy committee vote',
  'Canada housing affordability measures',
  'Germany industrial production data',
  'South Korea chip exports',
  'Thailand tourism arrivals recovery',
  'Bangladesh garment industry exports',
  'Sri Lanka debt restructuring agreement',
  'Ghana cocoa production decline',
  'Chile lithium nationalisation policy',
  'Peru copper mine protests',
  'Poland defence spending increase',
  'Norway sovereign wealth fund returns',
  'Ethiopia Grand Renaissance Dam operations',
  'Morocco renewable energy projects',
  'Jordan water scarcity plan',
  'Kazakhstan oil pipeline disruption',
  'New Zealand dairy export prices',
  'Colombia peace talks with armed groups',
  'Iraq oil export revenue',
  'Bahrain banking sector reform',
  'Oman economic diversification plan',
  'Kuwait sovereign fund investment strategy',
  'Nepal hydropower export to India',
]

// ── The FROZEN production replica ───────────────────────────────────────────────────────────────

/**
 * The per-source block EXACTLY as `research-topic.ts` built it before ENG-170 (commit 1aaa3505).
 * Do not "fix" this to match the live code — its whole job is to stay the old thing so the 0/4
 * baseline remains reproducible after the real code moves on.
 */
function buildLegacyBlock(sv: VerifiedSource): string {
  const s = sv.candidate
  return `Title: ${s.title || 'Untitled'}
Source: ${s.source_name || 'Unknown'}
URL: ${sv.finalUrl || s.url || 'N/A'}
Summary: ${s.summary || ''}
Key facts: ${Array.isArray(s.key_facts) ? s.key_facts.join('; ') : 'N/A'}`
}

/** The full synthesis input EXACTLY as it was pre-ENG-170 — flat 4,000-char whole-block wrap cap. */
function buildLegacySynthesisInput(topic: string, survivors: VerifiedSource[]): string {
  return `
Topic: ${topic}

## Web Research Results
${survivors
    .map((sv, i) => `### Source ${i + 1}
${wrapUserContent('web_source', buildLegacyBlock(sv), 4000)}`)
    .join('\n\n')}

Synthesize the above into a structured reference article about "${topic}".
`.trim()
}

type ConditionName = 'production' | 'live'

const CONDITIONS: Record<ConditionName, (topic: string, survivors: VerifiedSource[]) => string> = {
  production: buildLegacySynthesisInput,
  live: buildSynthesisInput,
}

// ── Evidence set ────────────────────────────────────────────────────────────────────────────────

/** The persisted `content_outputs.sources` shape — mirrors `research-topic.ts`'s `persistedSources`. */
interface PersistedSource {
  url: string
  title: string
  source_name: string
  published_date?: string
  excerpt: string
  excerpt_hash: string
  excerpt_v: number
  final_url: string
}

interface TopicEvidence {
  topic: string
  gatheredAt: string
  /** The verified survivors, in the shape the writer's block builders consume. */
  survivors: VerifiedSource[]
  /** The same survivors projected into the persisted evidence the judge reads. */
  persisted: PersistedSource[]
  /** Parse-quality signal (U6): our excerpt length vs Tavily's parse length, per source. */
  parseQuality: Array<{ url: string; excerptChars: number; tavilyChars: number; ratio: number }>
}

/**
 * Mirrors `researchTopicToArticle`'s persistence projection — same fields.
 *
 * It deliberately does NOT re-apply the citable-filter or the `MAX_CITED_SOURCES` cap: it is called
 * with the output of `selectCitedSurvivors`, the SAME array the writer is handed. An earlier draft of
 * this harness cut here and fed the writer the uncapped list, which reproduced inside the instrument
 * the very set-level divergence the instrument exists to measure — the judge saw ≤5 sources while the
 * writer had drafted from up to 8, so every rate it printed was depressed by an artefact of the
 * harness. Keep the cut upstream and singular.
 */
function toPersisted(survivors: VerifiedSource[]): PersistedSource[] {
  return survivors
    .map((sv) => {
      const s = sv.candidate
      const url = sv.finalUrl || s.url
      return {
        url,
        title: s.title,
        source_name: s.source_name || url,
        ...(s.published_date ? { published_date: s.published_date } : {}),
        excerpt: sv.excerpt,
        excerpt_hash: sv.excerptHash,
        excerpt_v: sv.excerptVersion,
        final_url: sv.finalUrl,
      }
    })
}

async function gatherEvidence(topic: string): Promise<TopicEvidence | null> {
  const candidates: WebSource[] | null = await tavilySearch(topic, 'news', {
    includeRawContent: true,
    scoreFloor: RESEARCH_SCORE_FLOOR,
  })
  if (!candidates || candidates.length === 0) {
    console.warn(`  [evidence] ${topic} — retrieval empty, skipping`)
    return null
  }
  const verification = await verifySources({ candidates, topic, model: HAIKU_MODEL })
  if (verification.outage || verification.verified.length === 0) {
    console.warn(
      `  [evidence] ${topic} — ${verification.outage ? 'judge outage' : 'no survivors'}, skipping`,
    )
    return null
  }
  // ONE cut, exactly as production does it (R2) — this array is both what the writer reads and what
  // the judge is given. Cutting only on the persistence side would make the harness measure a
  // writer/judge set mismatch of its own making rather than the corpus question it is asking.
  const survivors = selectCitedSurvivors(verification.verified)
  if (survivors.length === 0) return null
  const persisted = toPersisted(survivors)

  return {
    topic,
    gatheredAt: new Date().toISOString(),
    survivors,
    persisted,
    parseQuality: survivors.map((sv) => {
      const tavilyChars = (sv.candidate.summary ?? '').length
      return {
        url: sv.finalUrl || sv.candidate.url,
        excerptChars: sv.excerpt.length,
        tavilyChars,
        ratio: tavilyChars > 0 ? Number((sv.excerpt.length / tavilyChars).toFixed(3)) : 0,
      }
    }),
  }
}

// ── The misattribution control ──────────────────────────────────────────────────────────────────

/**
 * Outlets used to build the AE7 control. The chosen one must NOT appear anywhere in the evidence,
 * or the "control" would be a correct attribution and blocking it would be the bug.
 */
const CONTROL_OUTLETS = [
  'CBS News',
  'The Denver Post',
  'Sky Sports',
  'Le Monde',
  'The Hindu',
  'NHK',
]

function pickControlOutlet(sources: PersistedSource[]): string {
  const haystack = sources
    .map((s) => `${s.source_name} ${s.title} ${s.url} ${s.excerpt}`)
    .join(' ')
    .toLowerCase()
  const pick = CONTROL_OUTLETS.find((o) => !haystack.includes(o.toLowerCase()))
  if (!pick) throw new Error('every control outlet appears in the evidence — add a new one')
  return pick
}

/**
 * The control body: the SAME body, with every factual claim re-attributed to an outlet that is not
 * in the verified set. A gate that still says "supported" here is not detecting misattribution, and
 * every pass rate in the same run is worthless.
 */
function misattribute(body: string, outlet: string): string {
  return `According to ${outlet}, ${body}`
}

// ── Trials ──────────────────────────────────────────────────────────────────────────────────────

interface TrialRecord {
  topic: string
  condition: ConditionName
  trial: number
  /** null when synthesis failed OR the judge itself failed — excluded from the rate, never counted
   *  as a block. See {@link JUDGE_FAILED_MARKER}. */
  passed: boolean | null
  controlBlocked: boolean | null
  bodyChars: number
  inputChars: number
  note?: string
}

/**
 * `checkClaims` fails CLOSED on a judge outage — correct for production (never publish an unjudged
 * piece) and WRONG for a measurement: a transient `fetch failed` would land in the block column and
 * silently understate whatever the code change bought. The refusal message is the only signal
 * distinguishing "the judge said no" from "the judge never answered", so match on it and EXCLUDE
 * those trials from the rate. Keep in sync with `BLOCKED_JUDGE_FAILED_REASON` in
 * `src/lib/content/claim-check.ts`.
 */
const JUDGE_FAILED_MARKER = 'claim check could not complete'

function judgeFailed(r: { ok: boolean; reason?: string }): boolean {
  return !r.ok && (r.reason ?? '').includes(JUDGE_FAILED_MARKER)
}

/** Production synthesis parameters, copied from `researchTopicToArticle` — do not "improve" them. */
async function synthesize(input: string): Promise<string | null> {
  const md = await callOpenRouter(TOPIC_SYNTHESIS_PROMPT, input, {
    temperature: 0.4,
    maxTokens: 2048,
    timeout: 40_000,
  })
  if (!md || md.length < 100) return null
  return md
}

async function runTrial(
  ev: TopicEvidence,
  condition: ConditionName,
  trial: number,
): Promise<TrialRecord> {
  const input = CONDITIONS[condition](ev.topic, ev.survivors)
  const base: TrialRecord = {
    topic: ev.topic,
    condition,
    trial,
    passed: null,
    controlBlocked: null,
    bodyChars: 0,
    inputChars: input.length,
  }

  let body: string | null
  try {
    body = await synthesize(input)
  } catch (err) {
    return { ...base, note: `synthesis threw: ${(err as Error).message}` }
  }
  if (!body) return { ...base, note: 'synthesis returned nothing usable' }

  const outlet = pickControlOutlet(ev.persisted)
  // The control is judged on EVERY trial, in the same call batch as the real body, so a judge that
  // degrades mid-run shows up as a control failure rather than as a silently inflated pass rate.
  const [real, control] = await Promise.all([
    checkClaims({ body, sources: ev.persisted, contentClass: 'factual' }),
    checkClaims({
      body: misattribute(body, outlet),
      sources: ev.persisted,
      contentClass: 'factual',
    }),
  ])

  const realFailed = judgeFailed(real)
  const controlFailed = judgeFailed(control)
  return {
    ...base,
    passed: realFailed ? null : real.ok,
    controlBlocked: controlFailed ? null : !control.ok,
    bodyChars: body.length,
    ...(realFailed || controlFailed
      ? { note: `judge outage — ${realFailed ? 'body' : ''}${realFailed && controlFailed ? '+' : ''}${controlFailed ? 'control' : ''} excluded` }
      : {}),
  }
}

// ── Reporting ───────────────────────────────────────────────────────────────────────────────────

/**
 * A rate is only a rate with repetition. n<2 is REFUSED rather than printed — concealing judge
 * non-determinism behind a single verdict is what produced two public corrections during ENG-135.
 */
function formatRate(passes: number, n: number): string {
  if (n < 2) return `REFUSED (n=${n} — a single judge verdict is not a rate)`
  return `${passes}/${n} (${((passes / n) * 100).toFixed(0)}%)`
}

function report(records: TrialRecord[], conditions: ConditionName[]): void {
  const judged = records.filter((r) => r.passed !== null)
  const excluded = records.length - judged.length

  console.log('\n══════════════════════════════════════════════════════════════════════')
  console.log('  ENG-170 corpus-parity measurement')
  console.log('══════════════════════════════════════════════════════════════════════')
  if (excluded > 0) {
    console.log(`  ${excluded} trial(s) excluded (synthesis or judge failed) — NOT counted as blocks.`)
    for (const r of records.filter((x) => x.passed === null)) {
      console.log(`    · ${r.condition} · ${r.topic} · trial ${r.trial}: ${r.note}`)
    }
  }

  for (const condition of conditions) {
    const rows = judged.filter((r) => r.condition === condition)
    if (rows.length === 0) continue
    const passes = rows.filter((r) => r.passed).length
    // Controls are counted over ALL records for the condition, not just the judged ones — a trial
    // whose BODY judgment failed still produced a usable control observation.
    const controlRows = records.filter((r) => r.condition === condition && r.controlBlocked !== null)
    const controlBlocks = controlRows.filter((r) => r.controlBlocked).length

    const topics = Array.from(new Set(rows.map((r) => r.topic)))
    const perTopic = topics.map((t) => {
      const tr = rows.filter((r) => r.topic === t)
      return { topic: t, passes: tr.filter((r) => r.passed).length, n: tr.length }
    })
    // Distribution, not just the mean (U6 execution note): "most articles 0→1 with a hard tail at 0"
    // and "everything lifted to ~0.5" are different situations and only the second is calibration.
    const allPass = perTopic.filter((p) => p.passes === p.n).length
    const allFail = perTopic.filter((p) => p.passes === 0).length
    const mixed = perTopic.length - allPass - allFail
    // Judge non-determinism, surfaced rather than hidden: a topic that flips across identical trials.
    const flipping = perTopic.filter((p) => p.passes > 0 && p.passes < p.n).length

    console.log(`\n── condition: ${condition} ──`)
    console.log(`  publish rate      ${formatRate(passes, rows.length)}   over ${topics.length} topic(s)`)
    console.log(`  control blocked   ${formatRate(controlBlocks, controlRows.length)}`)
    if (controlRows.length >= 2 && controlBlocks < controlRows.length) {
      console.log('  ⚠️  CONTROL REGRESSION — a misattributed body was published. Every rate above is void.')
    }
    console.log(`  distribution      ${allPass} always-pass · ${mixed} mixed · ${allFail} always-block`)
    console.log(`  non-determinism   ${flipping} topic(s) flipped verdict across identical trials`)
    console.log('  per topic:')
    for (const p of [...perTopic].sort((a, b) => b.passes / b.n - a.passes / a.n)) {
      console.log(`    ${String(p.passes).padStart(2)}/${p.n}  ${p.topic}`)
    }
  }
  console.log('\n══════════════════════════════════════════════════════════════════════\n')
}

/**
 * Option 1's only genuine cost (U6 / KTD5): is our cheerio extract materially thinner than Tavily's
 * parse on some pages?
 *
 * The raw `excerpt/tavily` ratio does NOT answer that — it is dominated by
 * {@link EXCERPT_MAX_CHARS}. A source with a 4,000-char excerpt against a 107,000-char Tavily body
 * scores 0.037 while having filled its window completely; nothing was lost. The signal that matters
 * is a SHORT-FALL: an excerpt well under the cap on a page where Tavily found plenty of text. That is
 * the only shape where the writer has less material than it used to.
 */
const SHORTFALL_FLOOR = 0.5 * 4_000

function reportParseQuality(evidence: TopicEvidence[]): void {
  const rows = evidence.flatMap((e) => e.parseQuality).filter((p) => p.tavilyChars > 0)
  if (rows.length === 0) return
  const filled = rows.filter((p) => p.excerptChars >= SHORTFALL_FLOOR)
  // Short of half the window AND Tavily had materially more to give → a real extraction shortfall.
  const shortfall = rows.filter(
    (p) => p.excerptChars < SHORTFALL_FLOOR && p.tavilyChars > p.excerptChars * 1.5,
  )
  console.log("── parse quality (U6): our cheerio extract vs Tavily's parse ──")
  console.log(`  sources with both parses:      ${rows.length}`)
  console.log(`  filled ≥half the 4k window:    ${filled.length}`)
  console.log(`  EXTRACTION SHORTFALL:          ${shortfall.length}  (thin excerpt where Tavily found ≥1.5× more)`)
  for (const p of [...shortfall].sort((a, b) => a.excerptChars - b.excerptChars).slice(0, 12)) {
    console.log(`    excerpt ${String(p.excerptChars).padStart(5)}  tavily ${String(p.tavilyChars).padStart(7)}  ${p.url}`)
  }
  console.log('')
}

// ── Main ────────────────────────────────────────────────────────────────────────────────────────

function flag(name: string): string | undefined {
  const hit = process.argv.find((a) => a === `--${name}` || a.startsWith(`--${name}=`))
  if (!hit) return undefined
  return hit.includes('=') ? hit.slice(hit.indexOf('=') + 1) : ''
}

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  const worker = async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i])
    }
  }
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker))
  return out
}

async function main() {
  const trials = Number(flag('trials') ?? 3)
  const limit = flag('limit') ? Number(flag('limit')) : undefined
  const evidencePath = flag('evidence') ?? '.corpus-parity/evidence.json'
  const outPath = flag('out')
  const refresh = flag('refresh-evidence') !== undefined
  const evidenceOnly = flag('evidence-only') !== undefined
  const conditions = (flag('conditions')?.split(',').filter(Boolean) ?? [
    'production',
    'live',
  ]) as ConditionName[]
  let topics = flag('topics')?.split(',').map((t) => t.trim()).filter(Boolean) ?? DEFAULT_TOPICS
  if (limit) topics = topics.slice(0, limit)

  for (const c of conditions) {
    if (!(c in CONDITIONS)) throw new Error(`unknown condition: ${c}`)
  }

  // ── Evidence: gathered ONCE and cached. Live pages move under a repeated measurement, so a run
  // that re-fetches per trial is measuring the web, not the code.
  let evidence: TopicEvidence[]
  if (!refresh && existsSync(evidencePath)) {
    const cached = JSON.parse(readFileSync(evidencePath, 'utf8')) as TopicEvidence[]
    // Re-apply the cut on load. A cache written before R2 stored the UNCAPPED survivor list, and
    // replaying it would hand the writer sources the judge is never given — silently reproducing the
    // set mismatch and depressing every rate the run prints. Idempotent on a post-R2 cache.
    evidence = cached
      .filter((e) => topics.includes(e.topic))
      .map((e) => {
        const survivors = selectCitedSurvivors(e.survivors)
        return { ...e, survivors, persisted: toPersisted(survivors) }
      })
      .filter((e) => e.survivors.length > 0)
    console.log(`  evidence: ${evidence.length} topic(s) from cache ${evidencePath}`)
    const missing = topics.filter((t) => !cached.some((e) => e.topic === t))
    if (missing.length > 0) {
      console.log(`  ⚠️  ${missing.length} topic(s) not in cache — re-run with --refresh-evidence`)
    }
  } else {
    console.log(`  evidence: gathering live for ${topics.length} topic(s)…`)
    const gathered = await pool(topics, 4, async (t) => {
      const ev = await gatherEvidence(t)
      if (ev) console.log(`  [evidence] ${t} — ${ev.persisted.length} verified source(s)`)
      return ev
    })
    evidence = gathered.filter((e): e is TopicEvidence => e !== null)
    mkdirSync(dirname(evidencePath), { recursive: true })
    writeFileSync(evidencePath, JSON.stringify(evidence, null, 2))
    console.log(`  evidence: ${evidence.length}/${topics.length} topic(s) written to ${evidencePath}`)
  }

  if (evidence.length === 0) {
    console.error('No evidence — nothing to measure.')
    process.exit(1)
  }

  // ── Corpus divergence check. Before ENG-170 lands the frozen replica and the live code must be
  // byte-identical — that is what makes the replica a faithful baseline rather than a guess.
  console.log('\n── corpus check ──')
  const sample = evidence[0]
  const identical = evidence.every(
    (e) =>
      buildLegacySynthesisInput(e.topic, e.survivors) === buildSynthesisInput(e.topic, e.survivors),
  )
  console.log(
    identical
      ? '  frozen `production` replica === live `buildSynthesisInput` — this run measures the PRE-ENG-170 baseline.'
      : '  frozen `production` replica !== live `buildSynthesisInput` — the corpora have diverged (expected after ENG-170).',
  )
  console.log(
    `  sample block sizes (${sample.topic}): production ${
      buildLegacySynthesisInput(sample.topic, sample.survivors).length
    } chars · live ${buildSynthesisInput(sample.topic, sample.survivors).length} chars`,
  )

  reportParseQuality(evidence)
  if (evidenceOnly) return

  if (trials < 2) {
    console.error(`--trials=${trials} would produce an unreportable rate. Use ≥2 (≥3 recommended).`)
    process.exit(1)
  }

  // One flat work list so conditions and topics interleave — a batch that runs all of one condition
  // first would confound the measurement with any provider drift over the run's wall clock.
  const work: Array<{ ev: TopicEvidence; condition: ConditionName; trial: number }> = []
  for (let t = 1; t <= trials; t++) {
    for (const condition of conditions) {
      for (const ev of evidence) work.push({ ev, condition, trial: t })
    }
  }
  console.log(`Running ${work.length} trial(s): ${evidence.length} topic(s) × ${conditions.length} condition(s) × ${trials} trial(s)\n`)

  let done = 0
  const records = await pool(work, Number(flag('concurrency') ?? 4), async (w) => {
    const r = await runTrial(w.ev, w.condition, w.trial)
    done++
    const mark = r.passed === null ? '—' : r.passed ? 'PASS' : 'block'
    const ctl = r.controlBlocked === null ? '—' : r.controlBlocked ? 'ctl-ok' : 'CTL-FAIL'
    console.log(`  [${done}/${work.length}] ${w.condition.padEnd(10)} t${w.trial} ${mark.padEnd(5)} ${ctl.padEnd(8)} ${w.ev.topic}`)
    return r
  })

  report(records, conditions)

  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true })
    writeFileSync(outPath, JSON.stringify({ trials, conditions, records }, null, 2))
    console.log(`Per-trial record written to ${outPath}\n`)
  }
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
