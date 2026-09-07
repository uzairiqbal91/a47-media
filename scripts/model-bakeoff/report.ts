/**
 * ENG-571 — fold every results + judgments file into one summary.
 *
 *   npx tsx scripts/model-bakeoff/report.ts
 *
 * Per job × model: n, success rate, p50/p90 latency, p50 time-to-first-token, mean cost, mean
 * tokens, the job's deterministic scores, agreement with the baseline where the job is a
 * classifier/judge, and the pairwise win rate against the baseline where a quality judge ran.
 * Writes `summary.json` and `summary.md` under `scripts/test-output/bakeoff/`.
 */
import { existsSync, readdirSync, writeFileSync } from 'node:fs'

import { mean, OUT_DIR, outPath, percentile, readJson, writeJson, type CallRecord } from './lib'
import type { JudgmentsFile } from './judge'
import type { ResultsFile } from './registry'

interface ModelSummary {
  variant: string
  n: number
  okRate: number
  /** Share of OK calls the provider cut off at the token budget (`finish_reason: length`). */
  truncRate: number
  p50Ms: number | null
  p90Ms: number | null
  p50TtftMs: number | null
  meanCostUsd: number | null
  meanPromptTokens: number | null
  meanCompletionTokens: number | null
  meanReasoningTokens: number | null
  scores: Record<string, number | null>
  /**
   * How often the model returned its single most common answer.
   *
   * ⚠ THE GUARD ON `agreementWithBaseline`. A judge that answers "compliant" to everything scores
   * high agreement whenever the baseline mostly says compliant, and looks like a drop-in. A modal
   * share near 100% on a task with a mixed baseline means the model is not reading the item.
   */
  modalAnswerShare: number | null
  modalAnswer: string | null
  agreementWithBaseline: number | null
  /** Items this model refused that the baseline passed, and the reverse. See REFUSING_ANSWER. */
  stricterThanBaseline: number | null
  looserThanBaseline: number | null
  /** Pairwise vs baseline, per judge: wins / (wins + losses + ties), excluding inconsistent/error. */
  pairwise: Record<string, { wins: number; losses: number; ties: number; inconsistent: number; errors: number; winRate: number | null }>
  costIndex: number | null
  speedIndex: number | null
}

interface JobSummary {
  job: string
  description: string
  baseline: string
  items: number
  spendUsd: number
  judgeSpendUsd: number
  models: ModelSummary[]
}

const AGREEMENT_KEY: Record<string, string> = {
  'judge-red-line': 'outcome',
  'judge-claim-check': 'verdict',
  'judge-relevance': 'verdict',
  'judge-source-verify': 'verdict',
  'needs-search': 'answer',
}

/**
 * The answer that REFUSES work, per job.
 *
 * A disagreement rate is not a verdict on a gate: these gates fail in opposite directions, so the
 * DIRECTION of a disagreement is the whole finding. A source judge that is stricter than production
 * silently drops good research (it fails closed); a red-line judge that is stricter refuses clean
 * client work — the exact reason ENG-438 stayed off, where a "better" judge read the rules more
 * faithfully and refused MORE. Looser is the mirror risk: it lets breaches through.
 */
const REFUSING_ANSWER: Record<string, string> = {
  'judge-red-line': 'violated',
  'judge-claim-check': 'unsupported',
  'judge-relevance': 'off_topic',
  'judge-source-verify': 'does_not_support',
}

function jaccard(a: string[], b: string[]): number {
  const A = new Set(a)
  const B = new Set(b)
  const inter = [...A].filter((x) => B.has(x)).length
  const union = new Set([...A, ...B]).size
  return union === 0 ? 1 : inter / union
}

function rate(values: Array<boolean | null | undefined>): number | null {
  const present = values.filter((v): v is boolean => typeof v === 'boolean')
  return present.length === 0 ? null : present.filter(Boolean).length / present.length
}

function summarizeJob(results: ResultsFile, judgments: JudgmentsFile | null): JobSummary {
  const byVariant = new Map<string, CallRecord[]>()
  for (const r of results.records) {
    if (!byVariant.has(r.variant)) byVariant.set(r.variant, [])
    byVariant.get(r.variant)!.push(r)
  }
  const baselineRecs = new Map((byVariant.get(results.baseline) ?? []).map((r) => [r.itemId, r]))
  const base = (() => {
    const recs = (byVariant.get(results.baseline) ?? []).filter((r) => r.ok)
    return {
      cost: mean(recs.map((r) => r.costUsd).filter((c): c is number => typeof c === 'number')),
      p50: percentile(recs.map((r) => r.durationMs), 50),
    }
  })()

  const models: ModelSummary[] = []
  for (const [variant, recs] of byVariant) {
    const ok = recs.filter((r) => r.ok)
    const scoreKeys = new Set<string>()
    for (const r of recs) for (const k of Object.keys(r.scores)) scoreKeys.add(k)
    const scores: Record<string, number | null> = {}
    for (const k of scoreKeys) {
      const vals = ok.map((r) => r.scores[k])
      if (vals.every((v) => typeof v === 'boolean' || v === null || v === undefined)) scores[k] = rate(vals as Array<boolean | null>)
      else if (vals.some((v) => typeof v === 'number')) scores[k] = mean(vals.filter((v): v is number => typeof v === 'number'))
    }
    // Agreement with the baseline's verdict/answer/tags on the same item.
    let agreement: number | null = null
    let modalAnswerShare: number | null = null
    let modalAnswer: string | null = null
    const key = AGREEMENT_KEY[results.job]
    if (key) {
      const answers = ok.map((r) => r.scores[key]).filter((v): v is string => typeof v === 'string')
      if (answers.length > 0) {
        const counts = new Map<string, number>()
        for (const a of answers) counts.set(a, (counts.get(a) ?? 0) + 1)
        const [top, n] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]!
        modalAnswer = top
        modalAnswerShare = n / answers.length
      }
    }
    let stricter: number | null = null
    let looser: number | null = null
    if (variant !== results.baseline) {
      if (key) {
        const pairs = ok.map((r) => [r.scores[key], baselineRecs.get(r.itemId)?.scores[key]] as const).filter(([, b]) => b !== undefined && b !== null)
        agreement = pairs.length ? pairs.filter(([a, b]) => a === b).length / pairs.length : null
        const refuse = REFUSING_ANSWER[results.job]
        if (refuse) {
          stricter = pairs.filter(([a, b]) => a === refuse && b !== refuse).length
          looser = pairs.filter(([a, b]) => a !== refuse && b === refuse).length
        }
      } else if (results.job === 'classify-topics') {
        const pairs = ok.map((r) => {
          const a = r.scores.tags
          const b = baselineRecs.get(r.itemId)?.scores.tags
          return typeof a === 'string' && typeof b === 'string' ? jaccard(JSON.parse(a) as string[], JSON.parse(b) as string[]) : null
        }).filter((v): v is number => typeof v === 'number')
        agreement = mean(pairs)
      }
    }
    const pairwise: ModelSummary['pairwise'] = {}
    for (const j of judgments?.judgments.filter((j) => j.candidate === variant) ?? []) {
      const p = (pairwise[j.judge] ??= { wins: 0, losses: 0, ties: 0, inconsistent: 0, errors: 0, winRate: null })
      if (j.verdict === 'candidate') p.wins += 1
      else if (j.verdict === 'baseline') p.losses += 1
      else if (j.verdict === 'tie') p.ties += 1
      else if (j.verdict === 'inconsistent') p.inconsistent += 1
      else p.errors += 1
    }
    for (const p of Object.values(pairwise)) {
      const decided = p.wins + p.losses + p.ties
      p.winRate = decided ? (p.wins + 0.5 * p.ties) / decided : null
    }
    const cost = mean(ok.map((r) => r.costUsd).filter((c): c is number => typeof c === 'number'))
    const p50 = percentile(ok.map((r) => r.durationMs), 50)
    models.push({
      variant,
      n: recs.length,
      okRate: recs.length ? ok.length / recs.length : 0,
      // Share of successful calls the provider cut off at the token budget. A run can be 100% "ok"
      // and entirely useless: `gemini-3.8-flash` returned 12 of 12 captions and 19 of 20 video
      // prompts truncated MID-WORD, and every length-based score read that as a perfect result.
      // This column is the tell, and it belongs on every job whether or not its scorer checks.
      truncRate: ok.length ? ok.filter((r) => r.finishReason === 'length').length / ok.length : 0,
      p50Ms: p50,
      p90Ms: percentile(ok.map((r) => r.durationMs), 90),
      p50TtftMs: percentile(ok.map((r) => r.ttftMs).filter((t): t is number => typeof t === 'number'), 50),
      meanCostUsd: cost,
      meanPromptTokens: mean(ok.map((r) => r.promptTokens).filter((t): t is number => typeof t === 'number')),
      meanCompletionTokens: mean(ok.map((r) => r.completionTokens).filter((t): t is number => typeof t === 'number')),
      meanReasoningTokens: mean(ok.map((r) => r.reasoningTokens).filter((t): t is number => typeof t === 'number')),
      scores,
      modalAnswerShare,
      modalAnswer,
      agreementWithBaseline: agreement,
      stricterThanBaseline: stricter,
      looserThanBaseline: looser,
      pairwise,
      costIndex: cost !== null && base.cost ? cost / base.cost : null,
      speedIndex: p50 !== null && base.p50 ? base.p50 / p50 : null,
    })
  }
  models.sort((a, b) => (a.variant === results.baseline ? -1 : b.variant === results.baseline ? 1 : a.variant.localeCompare(b.variant)))
  return {
    job: results.job,
    description: results.description,
    baseline: results.baseline,
    items: results.items.length,
    spendUsd: results.spendUsd,
    judgeSpendUsd: judgments?.spendUsd ?? 0,
    models,
  }
}

const fmt = (v: number | null, digits = 0, suffix = ''): string => (v === null ? '—' : `${v.toFixed(digits)}${suffix}`)
const pct = (v: number | null): string => (v === null ? '—' : `${Math.round(v * 100)}%`)

function markdown(jobs: JobSummary[]): string {
  const lines: string[] = ['# Model bake-off summary', '', `Generated ${new Date().toISOString()}`, '']
  for (const job of jobs) {
    lines.push(`## ${job.job}`, '', job.description, '', `Baseline: \`${job.baseline}\` · items: ${job.items} · spend: $${job.spendUsd.toFixed(2)} (+ judge $${job.judgeSpendUsd.toFixed(2)})`, '')
    const scoreKeys = [...new Set(job.models.flatMap((m) => Object.keys(m.scores)))].filter((k) => !['tags', 'meterEvents', 'productionFirstTool', 'firstTool', 'verdict', 'answer', 'outcome', 'kind', 'chars', 'ratio', 'targetWords', 'bandMin', 'bandMax', 'replyChars', 'score', 'judgeLatencyMs'].includes(k))
    const judges = [...new Set(job.models.flatMap((m) => Object.keys(m.pairwise)))]
    // `n` FIRST after the model, and never omitted. A per-job spend ceiling stops the run mid-matrix,
    // so a candidate can appear with 8 of 40 items — and a rate computed on 8 items sitting in the
    // same column as one computed on 40 invites a comparison neither number supports.
    const head = ['model', 'n', 'ok', 'cut off', 'p50', 'p90', 'ttft p50', '$/item', 'cost×', 'speed×', 'in tok', 'out tok', 'reason tok', ...scoreKeys, 'modal answer', 'agree', 'stricter/looser', ...judges.map((j) => `win vs base (${j.split('/')[1]})`)]
    lines.push(`| ${head.join(' | ')} |`)
    lines.push(`|${head.map(() => '---|').join('')}`)
    for (const m of job.models) {
      const cells = [
        `\`${m.variant}\``,
        String(m.n),
        pct(m.okRate),
        m.truncRate > 0 ? `**${pct(m.truncRate)}**` : pct(m.truncRate),
        fmt(m.p50Ms, 0, 'ms'),
        fmt(m.p90Ms, 0, 'ms'),
        fmt(m.p50TtftMs, 0, 'ms'),
        m.meanCostUsd === null ? '—' : `$${m.meanCostUsd.toFixed(4)}`,
        fmt(m.costIndex, 2, '×'),
        fmt(m.speedIndex, 2, '×'),
        fmt(m.meanPromptTokens, 0),
        fmt(m.meanCompletionTokens, 0),
        fmt(m.meanReasoningTokens, 0),
        ...scoreKeys.map((k) => {
          const v = m.scores[k]
          return v === null || v === undefined ? '—' : Number.isInteger(v) && Math.abs(v) > 1 ? String(v) : v <= 1 && v >= 0 ? pct(v) : v.toFixed(1)
        }),
        m.modalAnswer === null ? '—' : `${pct(m.modalAnswerShare)} "${m.modalAnswer}"`,
        pct(m.agreementWithBaseline),
        m.stricterThanBaseline === null ? '—' : `+${m.stricterThanBaseline} / −${m.looserThanBaseline}`,
        ...judges.map((j) => {
          const p = m.pairwise[j]
          return p ? `${pct(p.winRate)} (${p.wins}W/${p.losses}L/${p.ties}T, ${p.inconsistent} split)` : '—'
        }),
      ]
      lines.push(`| ${cells.join(' | ')} |`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

function main(): void {
  if (!existsSync(OUT_DIR)) throw new Error(`${OUT_DIR} does not exist — run a job first`)
  const files = readdirSync(OUT_DIR).filter((f) => f.endsWith('.json') && !f.endsWith('.judgments.json') && f !== 'summary.json')
  const jobs: JobSummary[] = []
  for (const f of files) {
    const results = readJson<ResultsFile>(outPath(f))
    if (!results.records) continue
    const jPath = outPath(f.replace(/\.json$/, '.judgments.json'))
    const judgments = existsSync(jPath) ? readJson<JudgmentsFile>(jPath) : null
    jobs.push(summarizeJob(results, judgments))
  }
  jobs.sort((a, b) => a.job.localeCompare(b.job))
  writeJson(outPath('summary.json'), { generatedAt: new Date().toISOString(), jobs })
  const md = markdown(jobs)
  writeFileSync(outPath('summary.md'), md)
  console.log(md)
}

main()
