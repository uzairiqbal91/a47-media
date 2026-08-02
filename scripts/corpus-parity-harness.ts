/**
 * ENG-170 U1 / ENG-171 U1 — the shared judge-measurement harness.
 *
 * ONE HARNESS, THREE CONSUMERS (ENG-171 KTD9): ENG-170's corpus-parity measurement, ENG-171's
 * claim-check calibration sweep, and (later) ENG-142's operator-plan reviewer backtest. Two
 * independently-written measurement harnesses would disagree, and reconciling them would cost more
 * than sharing one.
 *
 * THREE MODES, selected by flag:
 *   (default)         PARITY     — ENG-170: vary what the WRITER reads, hold the judge fixed.
 *   --build-corpus    BUILD      — ENG-171 U2: generate good articles + broken twins and FREEZE
 *                                  them to a committed file.
 *   --corpus=PATH     CALIBRATE  — ENG-171 U4/U5: hold the ARTICLE fixed and vary how the judge
 *                                  behaves, across named configurations.
 *
 * The two ENG-171 modes are a genuinely ORTHOGONAL axis to `CONDITIONS`. `CONDITIONS` varies the
 * synthesis input — the article. Calibration varies `checkClaims`'s configuration — the judgement of
 * it. Adding a calibration entry to `CONDITIONS` would change the article rather than the judgement
 * and would silently measure the wrong quantity.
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
 *   npx tsx scripts/corpus-parity-harness.ts --trials=4 --limit=4              # ENG-170 U1 baseline (n≥4)
 *   npx tsx scripts/corpus-parity-harness.ts --trials=3                        # ENG-170 U6 acceptance
 *
 *   # ENG-171 U2 — build and FREEZE the labeled corpus (writes scripts/corpus/corpus.json)
 *   npx tsx scripts/corpus-parity-harness.ts --build-corpus --limit=30
 *
 *   # ENG-171 U4 — today's bar on the frozen corpus, ≥3 trials per item
 *   npx tsx scripts/corpus-parity-harness.ts --corpus --trials=3 --judge-configs=shipped
 *
 *   # ENG-171 U5 — the sweep, in cost order
 *   npx tsx scripts/corpus-parity-harness.ts --corpus --trials=3 \
 *     --judge-configs=shipped,narrow-checkable,unclear-passes,narrow-checkable+unclear-passes,vote3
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
 *
 * ENG-171 FLAGS
 *   --build-corpus        generate good articles + broken twins and freeze them to `--corpus-path`.
 *                         REFUSES once labelling has begun — an existing answer key, ground truth,
 *                         or any sheet with a verdict in it — whether or not the corpus file is
 *                         still there. Item ids are positional, so a rebuild re-points every label.
 *   --corpus[=PATH]       CALIBRATE against the frozen corpus (default scripts/corpus/corpus.json)
 *   --corpus-path=PATH    where --build-corpus writes (default scripts/corpus/corpus.json)
 *   --judge-configs=a,b   named configurations to measure (default `shipped`); see
 *                         `src/lib/content/claim-check-config.ts` — a row is reproducible from its
 *                         name alone, and an unknown name THROWS rather than silently re-measuring
 *                         the baseline
 *   --items=id,id         restrict calibration to specific corpus item ids
 *   --min-trials=N        the floor below which a rate is REFUSED (default and MINIMUM 3, plan R3).
 *                         A higher floor is accepted; below 3 is refused, as is a bare, non-numeric
 *                         or non-integer value — `rateFor` trusts this number completely.
 */

import { config } from 'dotenv'
import { resolve } from 'path'
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'fs'
import { dirname, join } from 'path'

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
import { resolveClaimCheckConfig, assertConfigSane } from '../src/lib/content/claim-check-config'
import {
  alteredFigure,
  applyMutation,
  labellingBlockers,
  outletSwap,
  validateCorpus,
  type Corpus,
  type CorpusItem,
  type CorpusSource,
  type Mutation,
} from './lib/corpus'
import { readKeyArtifacts, readLabelSheets } from './lib/label-files'
import {
  formatSummary,
  MIN_TRIALS_FOR_RATE,
  summarizeCalibration,
  type CalibrationTrial,
  type MeasurementClass,
} from './lib/claim-check-measure'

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
  // ── ENG-171 U2 top-up ──────────────────────────────────────────────────────────────────────────
  // Measured attrition on the list above was worse than ENG-170's: 22 of 47 topics produced usable
  // evidence (retrieval empty, 401 paywalls, no survivors). 22 good articles is a margin of TWO over
  // R1's >=20 floor, and a corpus that lands at 19 after synthesis or mutation failures is three
  // people's half-days spent on an unmeasurable set. These are added for headroom.
  //
  // Weighted toward topics that produce LONG ANALYTICAL prose — a central-bank decision, a
  // geopolitical negotiation, a structural-reform programme — because that is the shape the actual
  // complaint is about (U2 execution note). A corpus of short factual summaries would tune the bar
  // for the easy case and leave the hard one unmeasured.
  'Federal Reserve balance sheet runoff debate',
  'European Union fiscal rules reform negotiation',
  'China stimulus package consumer demand',
  'India central bank digital rupee pilot',
  'Gulf states sovereign wealth fund AI investment',
  'Japan wage negotiations and inflation target',
  'US dollar reserve currency share debate',
  'Global shipping rates and Red Sea disruption',
  'Saudi Aramco dividend and capital spending',
  'Emerging market debt distress IMF warnings',
  'Semiconductor export controls and retaliation',
  'European gas storage and winter supply',
  'African Continental Free Trade Area implementation',
  'Bank capital rules Basel endgame',
  'Commercial real estate refinancing wall',
  'Critical minerals supply chain diversification',
  'Carbon border adjustment mechanism trade impact',
  'Private credit market growth and systemic risk',
  'Indonesia sovereign wealth fund Danantara',
  'Turkey inflation and lira stabilisation programme',
  'Egypt currency float and remittances',
  'Vietnam trade surplus and tariff exposure',
  'Malaysia semiconductor investment and tariffs',
  'Pakistan IMF programme and energy tariffs',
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

/**
 * The persisted `content_outputs.sources` shape — mirrors `research-topic.ts`'s `persistedSources`.
 * Aliased to the frozen corpus's source type rather than re-declared: a twin pair's evidence must be
 * byte-identical to what the parity run judged, and two structurally-identical local interfaces are
 * exactly how that quietly drifts.
 */
type PersistedSource = CorpusSource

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
 * silently understate whatever the code change bought. Those trials are EXCLUDED from the rate.
 *
 * ENG-171 U1 replaced the old substring match on the refusal message with the structured
 * `diagnostics.judgeFailed` flag. The string match worked but coupled a measurement to a
 * user-facing sentence — a copy edit to the refusal would have silently started counting every
 * outage as a block. The fallback is kept for the no-diagnostics case (a skip path), where `ok` is
 * true anyway.
 */
function judgeFailed(r: { ok: boolean; diagnostics?: { judgeFailed: boolean } }): boolean {
  return !r.ok && r.diagnostics?.judgeFailed === true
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

// ── ENG-171 U2: build and FREEZE the labeled corpus ─────────────────────────────────────────────

/**
 * Generate one good article per topic from the FIXED evidence, then derive its broken twin by a
 * single recorded mutation.
 *
 * Mutation kinds ALTERNATE deliberately. Letting each article take whichever mutation happens to
 * apply would produce a corpus dominated by outlet swaps (almost every article can carry one, while
 * altered-figure needs a figure shared between body and excerpt), and an all-one-kind corpus
 * certifies an instruction that only learned that kind. Where the preferred kind does not apply the
 * other is tried, and the shortfall is reported rather than hidden — `validateCorpus` refuses a
 * single-kind corpus outright.
 *
 * The good body is generated ONCE, not per trial. Every later measurement judges this exact string:
 * three people label it, so it cannot move. That is the whole point of freezing.
 */
async function buildCorpus(evidence: TopicEvidence[]): Promise<Corpus> {
  const items: CorpusItem[] = []
  let index = 0

  const built = await pool(evidence, 4, async (ev) => {
    const input = buildSynthesisInput(ev.topic, ev.survivors)
    let body: string | null = null
    try {
      body = await synthesize(input)
    } catch (err) {
      console.warn(`  [corpus] ${ev.topic} — synthesis threw: ${(err as Error).message}`)
      return null
    }
    if (!body) {
      console.warn(`  [corpus] ${ev.topic} — synthesis returned nothing usable`)
      return null
    }
    return { ev, body }
  })

  for (const row of built) {
    if (!row) continue
    const { ev, body } = row
    const id = String(++index).padStart(3, '0')
    const good: CorpusItem = {
      id: `good-${id}`,
      kind: 'good',
      topic: ev.topic,
      body,
      sources: ev.persisted,
    }

    // Alternate the PREFERRED kind, fall back to the other, record which was actually applied.
    const preferred: Array<(b: string, s: CorpusSource[]) => Mutation | null> =
      index % 2 === 0 ? [alteredFigure, outletSwap] : [outletSwap, alteredFigure]
    let mutation: Mutation | null = null
    for (const build of preferred) {
      mutation = build(body, ev.persisted)
      if (mutation) break
    }
    if (!mutation) {
      // No twin is better than a fabricated one: a "broken" article that is not actually broken
      // would count as a detection MISS and reject every configuration for a corpus defect.
      console.warn(`  [corpus] ${ev.topic} — no mutation applies; good article kept WITHOUT a twin`)
      items.push(good)
      continue
    }

    items.push(good, {
      id: `broken-${id}`,
      kind: 'broken',
      topic: ev.topic,
      body: applyMutation(body, mutation),
      // The SAME array object's contents — a twin pair must differ only in the body.
      sources: ev.persisted,
      twinOf: good.id,
      mutation,
    })
  }

  return {
    frozenAt: new Date().toISOString(),
    ...(process.env.CORPUS_COMMIT ? { generatedAtCommit: process.env.CORPUS_COMMIT } : {}),
    items,
  }
}

function reportCorpus(corpus: Corpus): void {
  const v = validateCorpus(corpus)
  console.log('\n══════════════════════════════════════════════════════════════════════')
  console.log('  ENG-171 U2 — labeled corpus')
  console.log('══════════════════════════════════════════════════════════════════════')
  console.log(`  good articles     ${v.goodCount}`)
  console.log(`  broken twins      ${v.brokenCount}  (outlet-swap ${v.mutationKinds['outlet-swap']} · altered-figure ${v.mutationKinds['altered-figure']})`)
  console.log(`  excluded          ${v.excluded.length} item(s) for pre-ENG-135 evidence`)
  for (const w of v.warnings) console.log(`  ⚠️  ${w}`)
  for (const e of v.errors) console.log(`  ❌ ${e}`)
  console.log(v.ok ? '\n  CORPUS VALID — safe to freeze and label.' : '\n  CORPUS INVALID — do NOT label this.')
  console.log('══════════════════════════════════════════════════════════════════════\n')
}

// ── ENG-171 U4 / U5: calibrate the judge against the frozen corpus ───────────────────────────────

/**
 * One item, one configuration, one trial. The article is FIXED — the only thing varying across a
 * calibration run is how `checkClaims` judges it.
 *
 * There is no per-trial synthesis here, and that is the point: ENG-170's parity harness had to
 * generate a body per trial because the body was the variable. Here it is the constant, so the
 * measurement isolates the judge instead of convolving it with writer non-determinism.
 */
async function runCalibrationTrial(
  item: CorpusItem,
  configName: string,
  trial: number,
  /**
   * The measurement class from U3's ground truth — NOT `item.kind`. They differ, and the difference
   * is the whole point of having asked three people:
   *   - 5 corpus-`good` articles the majority said to STOP are `disputed` and excluded, because the
   *     writer misattributed on its own and blocking them is the gate WORKING, not a false flag;
   *   - all 22 planted breaks stay `broken` even where the humans missed them, because the break is
   *     objectively verifiable and a gate that only matched human attention would add nothing.
   */
  kind: 'good' | 'broken',
): Promise<CalibrationTrial> {
  const base: CalibrationTrial = { itemId: item.id, kind, configName, trial, blocked: null }
  let result
  try {
    result = await checkClaims({
      body: item.body,
      sources: item.sources,
      contentClass: 'factual',
      config: configName,
    })
  } catch (err) {
    return { ...base, note: `checkClaims threw: ${(err as Error).message}` }
  }

  if (!result.diagnostics) {
    // No diagnostics means the judge never ran — a skip path (legacy evidence, empty body). That is
    // an unjudged item, NOT a pass: counting it as one would inflate the publish rate with articles
    // the gate never looked at. `validateCorpus` should have caught it upstream.
    return { ...base, note: 'no judgement — item took a skip path inside checkClaims' }
  }
  if (result.diagnostics.judgeFailed) {
    return { ...base, note: 'judge outage — excluded, NOT counted as a block' }
  }

  return {
    ...base,
    blocked: !result.ok,
    verdict: result.diagnostics.verdict,
    trialVerdicts: result.diagnostics.trialVerdicts,
  }
}

/**
 * The ranked sweep table (U5's verification artefact).
 *
 * Rows are printed in the order they were RUN, not sorted by throughput. A table sorted by
 * false-flag rate invites reading the top row as the winner, and the top row may be a rejected
 * configuration that missed a twin — KTD1 is a constraint, and a report that has to be read
 * carefully to notice a rejection is a report that will eventually be read carelessly.
 */
function reportSweep(summaries: ReturnType<typeof summarizeCalibration>[]): void {
  console.log('\n══════════════════════════════════════════════════════════════════════')
  console.log('  ENG-171 — claim-check calibration')
  console.log('══════════════════════════════════════════════════════════════════════\n')
  for (const s of summaries) console.log(formatSummary(s) + '\n')

  const accepted = summaries.filter((s) => s.accepted)
  console.log('── outcome ──')
  if (accepted.length === 0) {
    console.log('  NO configuration cleared the target with detection intact.')
    console.log('  KTD11: this is a REPORTABLE STOP, not a licence to relax KTD1. Bring the measured')
    console.log('  floor, the cost of each configuration tried, and the residual — the user chooses.')
  } else {
    // Cheapest acceptable wins: the sweep is ordered by cost, so the FIRST acceptance is the one to
    // ship. Picking the best false-flag number instead would buy KTD10's permanent per-article
    // charge to improve a number that already cleared the bar.
    console.log(`  ${accepted.length} configuration(s) cleared the target with detection intact.`)
    console.log(`  cheapest acceptable: ${accepted[0].configName} — ship this one (U6).`)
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

const DEFAULT_CORPUS_PATH = 'scripts/corpus/corpus.json'

/**
 * Resolve `--min-trials`, refusing anything BELOW the documented floor.
 *
 * `MIN_TRIALS_FOR_RATE` is the plan's R3 rule — below it a "rate" is one judge verdict wearing a
 * percent sign, and concealing judge non-determinism that way produced two public corrections during
 * ENG-135. `rateFor` computes `reportable` against whatever floor the CALLER hands it, so passing a
 * lower one does not merely relabel the output: the run prints as REPORTABLE at n=1.
 *
 * A HIGHER floor is accepted — an acceptance re-run legitimately demands more repetition than the
 * minimum. Only downward is refused.
 *
 * The degenerate parses are refused explicitly, not by comparison. A bare `--min-trials` yields `''`
 * and `Number('')` is 0, which at least compares below the floor; but `Number('three')` is NaN, and
 * `NaN < 3` is FALSE — so a typo'd value would sail past a naive bounds check and then make every
 * `< minTrials` test inside `rateFor` false, marking every item as having enough trials.
 */
/**
 * `--trials=N`. Refused rather than coerced: `Number('abc')` is NaN and `Number('')` is 0, and both
 * silently discard the count the operator asked for. The top-up loop would then backfill to
 * `minTrials`, so the measurement stays honest — but the run is no longer the one that was
 * requested, and nothing says so.
 */
function resolveTrials(raw: string | undefined): number {
  if (raw === undefined) return 3
  const n = Number(raw)
  if (raw.trim() === '' || !Number.isFinite(n) || !Number.isInteger(n) || n < 1) {
    console.error(`--trials=${JSON.stringify(raw)} must be an integer >= 1.`)
    process.exit(1)
  }
  return n
}

function resolveMinTrials(raw: string | undefined): number {
  if (raw === undefined) return MIN_TRIALS_FOR_RATE
  const refuse = (why: string): never => {
    console.error(`--min-trials=${JSON.stringify(raw)} is ${why}.`)
    console.error(
      `It must be an integer >= ${MIN_TRIALS_FOR_RATE} (the R3 floor, MIN_TRIALS_FOR_RATE). A higher` +
        '\nfloor is fine; below it, a rate is a single verdict with a percent sign on it.',
    )
    process.exit(1)
  }
  if (raw.trim() === '') return refuse('empty — pass a value, e.g. --min-trials=5')
  const n = Number(raw)
  if (!Number.isFinite(n)) return refuse('not a number')
  if (!Number.isInteger(n)) return refuse('not an integer')
  if (n < MIN_TRIALS_FOR_RATE) return refuse(`below the ${MIN_TRIALS_FOR_RATE}-trial floor`)
  return n
}

/**
 * ENG-171 CALIBRATE mode — read the FROZEN corpus, sweep the named configurations over it.
 *
 * Never touches the evidence cache and never re-synthesises. The corpus file is the instrument's
 * ground; regenerating any part of it between labelling and sweeping invalidates three people's
 * labels, which is the single most expensive mistake available in this plan.
 */
async function runCalibration(): Promise<void> {
  const corpusPath = flag('corpus') || DEFAULT_CORPUS_PATH
  const trials = resolveTrials(flag('trials'))
  const minTrials = resolveMinTrials(flag('min-trials'))
  const configNames = (flag('judge-configs') ?? 'shipped').split(',').map((c) => c.trim()).filter(Boolean)
  const itemFilter = flag('items')?.split(',').map((s) => s.trim()).filter(Boolean)

  if (!existsSync(corpusPath)) {
    console.error(`No frozen corpus at ${corpusPath}. Build it first:`)
    console.error('  npx tsx scripts/corpus-parity-harness.ts --build-corpus --limit=30')
    process.exit(1)
  }
  // Resolve EVERY configuration up front. A sweep that discovers a typo'd name three hours in has
  // already spent the corpus's wall clock, and the row it prints for the remaining configs is not
  // comparable with the ones that ran before the crash.
  for (const name of configNames) assertConfigSane(resolveClaimCheckConfig(name))

  const corpus = JSON.parse(readFileSync(corpusPath, 'utf8')) as Corpus
  const validation = validateCorpus(corpus)
  reportCorpus(corpus)
  if (!validation.ok) {
    console.error('Refusing to measure an invalid corpus — every rate it produced would be meaningless.')
    process.exit(1)
  }

  // ── U3 ground truth. Without it there is nothing to measure AGAINST: the corpus designation is
  // what we intended to build, and the labels are what three people judged we actually built. Where
  // they differ the labels win (see `runCalibrationTrial`'s `kind` parameter).
  const gtPath = join(dirname(corpusPath), 'labels', 'ground-truth.json')
  if (!existsSync(gtPath)) {
    console.error(`No ground truth at ${gtPath}. Collect the three label sheets, then:`)
    console.error('  npx tsx scripts/build-ground-truth.ts')
    process.exit(1)
  }
  // The FULL `MeasurementClass` union, from the shared module. A narrower local copy is how this
  // went wrong: it listed `clean | broken | disputed`, the filter below kept `clean | broken`, and
  // `defective` items — plus anything ground truth does not classify at all — were dropped with no
  // line printed. A silently shrinking denominator is the exact failure this harness exists to catch.
  const groundTruth = (JSON.parse(readFileSync(gtPath, 'utf8')) as {
    classes: Record<string, MeasurementClass>
  }).classes

  let items = corpus.items.filter((i) => !validation.excluded.includes(i.id))
  // Every item that does NOT enter a rate is named, with its reason. `disputed` and `defective` are
  // neither a clean article the gate should publish nor a planted break it must catch, so counting
  // them either way would corrupt one of the two rates; an item ground truth never classified is a
  // corpus/labels mismatch and is the one that most needs saying out loud.
  const excludedBy = new Map<string, string[]>()
  const excludeReason: Record<string, string> = {
    disputed:
      'EXCLUDED as disputed — corpus-good, but the labelling majority said STOP. The writer\n' +
      '    misattributed on its own; blocking these is the gate working, not a false flag.',
    defective:
      'EXCLUDED as defective — a planted break that is not a claim-level break (see\n' +
      '    `defectiveTwinReason`). Counting it would reject a configuration for a corpus defect.',
    unclassified:
      'EXCLUDED with NO ground-truth class — present in the corpus, absent from ground-truth.json.\n' +
      '    Neither denominator can hold it. Re-run scripts/build-ground-truth.ts if this is unexpected.',
  }
  for (const i of items) {
    const cls = groundTruth[i.id]
    if (cls === 'clean' || cls === 'broken') continue
    const bucket = cls ?? 'unclassified'
    excludedBy.set(bucket, [...(excludedBy.get(bucket) ?? []), i.id])
  }
  items = items.filter((i) => groundTruth[i.id] === 'clean' || groundTruth[i.id] === 'broken')
  for (const [bucket, ids] of excludedBy) {
    console.log(`\n  ${ids.length} item(s) ${excludeReason[bucket] ?? `EXCLUDED as ${bucket}`}`)
    console.log(`    ${ids.join(', ')}`)
  }
  const cleanCount = items.filter((i) => groundTruth[i.id] === 'clean').length
  if (cleanCount < 20) {
    console.log(
      `\n  ⚠️  ${cleanCount} clean article(s) — BELOW R1's floor of 20. Every false-flag rate below carries wider error bars than the plan assumed. Reported, not hidden.`,
    )
  }
  if (itemFilter) items = items.filter((i) => itemFilter.includes(i.id))
  if (items.length === 0) {
    console.error('No items to measure.')
    process.exit(1)
  }
  if (trials < minTrials) {
    console.error(`--trials=${trials} is below the --min-trials=${minTrials} floor; every rate would be REFUSED.`)
    process.exit(1)
  }

  // One flat, interleaved work list — same discipline as the parity mode. A run that finished all of
  // one configuration before starting the next would confound the comparison with provider drift
  // across the run's wall clock, and a sweep is long.
  const work: Array<{ item: CorpusItem; configName: string; trial: number }> = []
  for (let t = 1; t <= trials; t++) {
    for (const configName of configNames) {
      for (const item of items) work.push({ item, configName, trial: t })
    }
  }
  console.log(
    `Running ${work.length} judgement(s): ${items.length} item(s) × ${configNames.length} config(s) × ${trials} trial(s)\n`,
  )

  let done = 0
  const records = await pool(work, Number(flag('concurrency') ?? 4), async (w) => {
    const r = await runCalibrationTrial(w.item, w.configName, w.trial, groundTruth[w.item.id] === 'broken' ? 'broken' : 'good')
    done++
    const mark = r.blocked === null ? '—' : r.blocked ? 'BLOCK' : 'pass'
    console.log(
      `  [${done}/${work.length}] ${w.configName.padEnd(30)} t${w.trial} ${mark.padEnd(5)} ${(r.verdict ?? '').padEnd(11)} ${w.item.id}`,
    )
    return r
  })

  // ── TOP-UP. A judge outage is excluded from the rate rather than counted as a block — correct, and
  // by itself not enough: the excluded trial also drops that item below the `minTrials` floor, and a
  // single item below the floor REFUSES the rate for the whole configuration. On a 44-item sweep a
  // couple of transient ETIMEDOUTs would therefore void hours of billed work and print nothing.
  // Measured: a 12-judgement smoke run lost 2 trials to a network timeout and refused both rates.
  //
  // So re-run the missing trials, up to a bounded number of rounds. This does NOT retry a completed
  // adverse verdict — only a trial where the judge never answered, which has no verdict to re-roll.
  // Re-rolling a real verdict would be sampling until the answer improved.
  const all = [...records]
  for (let round = 1; round <= 3; round++) {
    const missing: Array<{ item: CorpusItem; configName: string; trial: number }> = []
    for (const configName of configNames) {
      for (const item of items) {
        const done = all.filter(
          (r) => r.configName === configName && r.itemId === item.id && r.blocked !== null,
        ).length
        for (let k = 0; k < minTrials - done; k++) {
          missing.push({ item, configName, trial: trials + round * 100 + k })
        }
      }
    }
    if (missing.length === 0) break
    console.log(`\n  top-up round ${round}: re-running ${missing.length} trial(s) the judge never answered\n`)
    const extra = await pool(missing, Number(flag('concurrency') ?? 4), (w) =>
      runCalibrationTrial(w.item, w.configName, w.trial, groundTruth[w.item.id] === 'broken' ? 'broken' : 'good'),
    )
    all.push(...extra)
  }

  const summaries = configNames.map((name) =>
    summarizeCalibration(all.filter((r) => r.configName === name), { minTrials }),
  )
  reportSweep(summaries)

  const outPath = flag('out')
  if (outPath) {
    mkdirSync(dirname(outPath), { recursive: true })
    // Stamp the RESOLVED configurations, not just their names. A name is a pointer into a registry
    // that moves: `shipped` meant Sonnet 4.5 + the `shipped` instruction when U4 recorded its
    // baseline and Opus 5 + `balanced` when U6 recorded its acceptance — the same key, inside one
    // PR. `summarize-sweep.ts` pooled the two records sets under that one name and printed a row
    // belonging to neither configuration. What a run measured has to travel WITH the run.
    writeFileSync(
      outPath,
      JSON.stringify(
        {
          corpusPath,
          trials,
          configNames,
          configs: configNames.map((n) => resolveClaimCheckConfig(n)),
          records: all,
        },
        null,
        2,
      ),
    )
    console.log(`Per-trial record written to ${outPath}\n`)
  }
}

/**
 * Refuse a corpus REBUILD once labelling has begun — even if the corpus file itself is gone.
 *
 * The old guard tested only `existsSync(corpusPath)`, which is defeated by the single most natural
 * thing an operator does when they want to rebuild: delete the file. And the ids are POSITIONAL
 * (`good-${index}` / `broken-${index}`), so a rebuild hands the new articles the very ids that
 * `KEY.json` and `ground-truth.json` join on — every lookup still resolves, three people's labels
 * now describe different articles, and nothing anywhere says so. `build-label-packet.ts` records
 * `corpusFrozenAt` into `KEY.json` and would be the obvious cross-check, but nothing reads it back.
 *
 * So the guard reads the artefacts that CANNOT be regenerated: the answer key, the ground truth, and
 * any sheet with a verdict in it. Same predicate as `remutate-corpus.ts` (`labellingBlockers` /
 * `startedSheets` in `scripts/lib/corpus.ts`), not a second copy of it.
 *
 * Called BEFORE evidence gathering: a refusal after a live retrieval pass has already spent the
 * thing the refusal was protecting.
 */
function assertCorpusRebuildAllowed(corpusPath: string): void {
  const labelsDir = join(dirname(corpusPath), 'labels')
  const blockers = labellingBlockers({
    keyArtifacts: readKeyArtifacts(labelsDir),
    sheets: readLabelSheets(labelsDir),
  })
  if (blockers.length === 0 && !existsSync(corpusPath)) return

  console.error(`\nREFUSING to rebuild ${corpusPath}.`)
  if (existsSync(corpusPath)) {
    console.error(`  · ${corpusPath} already exists`)
  }
  for (const b of blockers) console.error(`  · ${b}`)
  console.error('\nThe corpus is frozen on purpose: three people label these exact articles, and item ids')
  console.error('are POSITIONAL — a rebuild reuses `good-003`/`broken-003` for different articles, so the')
  console.error('key and the ground truth keep resolving while describing something else entirely.')
  console.error('\nTo start a NEW labelling round deliberately: move the whole label directory aside')
  console.error(`(${labelsDir}) along with ${corpusPath}, re-brief all three labelers, and re-run.`)
  console.error('To fix a defective MUTATION without touching the good articles, use')
  console.error('  npx tsx scripts/remutate-corpus.ts\n')
  process.exit(1)
}

async function main() {
  if (flag('corpus') !== undefined) return runCalibration()

  // Before anything is fetched or billed. See `assertCorpusRebuildAllowed`.
  if (flag('build-corpus') !== undefined) {
    assertCorpusRebuildAllowed(flag('corpus-path') || DEFAULT_CORPUS_PATH)
  }

  const trials = resolveTrials(flag('trials'))
  const limit = flag('limit') ? Number(flag('limit')) : undefined
  const evidencePath = flag('evidence') || '.corpus-parity/evidence.json'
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

  // ── ENG-171 U2 BUILD mode. Generates the good bodies from this evidence, derives the twins, and
  // FREEZES both to a committed file. It exits here: a build run must not also print a rate, or the
  // corpus would be measured in the same breath it was created, before anyone had labelled it.
  if (flag('build-corpus') !== undefined) {
    const corpusPath = flag('corpus-path') || DEFAULT_CORPUS_PATH
    // Re-checked here as well as at the top of `main`: the guard is cheap, and the window between
    // them spans a live evidence-gathering pass during which someone may have started a sheet.
    assertCorpusRebuildAllowed(corpusPath)
    console.log(`\n── building corpus from ${evidence.length} topic(s) ──`)
    const corpus = await buildCorpus(evidence)
    mkdirSync(dirname(corpusPath), { recursive: true })
    writeFileSync(corpusPath, JSON.stringify(corpus, null, 2))
    console.log(`  ${corpus.items.length} item(s) written to ${corpusPath}`)
    reportCorpus(corpus)
    return
  }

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
