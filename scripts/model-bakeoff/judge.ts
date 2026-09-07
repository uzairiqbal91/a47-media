/**
 * ENG-571 — pairwise quality judging of a bake-off results file.
 *
 *   npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/judge.ts \
 *     --job=writer-article [--judges=a,b] [--ceiling=15] [--items=20] [--candidates=a,b] [--retry]
 *
 * For every item, each candidate's output is compared against the BASELINE model's output on the
 * same item, by each judge, TWICE — once as A/B and once as B/A — so position bias is measured, not
 * assumed away (see memory: paired-llm-judge-position-bias). A pair only counts when both orderings
 * agree; a split is recorded as `inconsistent` and excluded from the win rate.
 *
 * Output: `scripts/test-output/bakeoff/<job>.judgments.json`.
 */
import { existsSync } from 'node:fs'

import { arg, directCall, flag, loadEnv, mapWithConcurrency, outPath, readJson, Spend, writeJson, type BakeoffItem, type CallRecord } from './lib'
import { JOBS, type ResultsFile } from './registry'
import { renderChatStep } from './jobs/chat-step'
import { renderWriterArticle } from './jobs/writer-article'

export interface Judgment {
  itemId: string
  candidate: string
  baseline: string
  judge: string
  /** Verdict when the candidate was shown as A, then as B. */
  asA: 'candidate' | 'baseline' | 'tie' | 'error'
  asB: 'candidate' | 'baseline' | 'tie' | 'error'
  /** Agreed verdict across both orderings, or `inconsistent`. */
  verdict: 'candidate' | 'baseline' | 'tie' | 'inconsistent' | 'error'
  reasons: [string, string]
  costUsd: number
}

export interface JudgmentsFile {
  job: string
  baseline: string
  judges: string[]
  judgments: Judgment[]
  spendUsd: number
}

const DEFAULT_JUDGES = ['anthropic/claude-opus-5', 'openai/gpt-5.6-sol']

function render(job: string, record: CallRecord): string {
  if (job === 'chat-step') return renderChatStep(record)
  if (job === 'writer-article') return renderWriterArticle(record)
  return record.output ?? '(no output)'
}

async function askJudge(judge: string, rubric: string, brief: string, a: string, b: string): Promise<{ winner: 'A' | 'B' | 'tie' | 'error'; reason: string; cost: number }> {
  const system = [
    'You are a strict, impartial evaluator. You will see a brief, a rubric, and two responses labelled A and B.',
    'Decide which response better satisfies the rubric for this brief. Ties are allowed only when the two are genuinely equivalent.',
    'Answer with JSON only: {"winner":"A"|"B"|"tie","reason":"<one or two sentences naming the decisive difference>"}',
  ].join(' ')
  const user = `## RUBRIC\n${rubric}\n\n## BRIEF\n${brief}\n\n## RESPONSE A\n${a}\n\n## RESPONSE B\n${b}\n\nReturn the JSON verdict now.`
  // 2,000, not the 400 this started at.
  //
  // ⚠ THE SAME CAP TRAP THIS TICKET HAS NOW HIT FOUR TIMES, here in the instrument itself. Both
  // judges are reasoning models: at 400 tokens Opus 5 spent the budget deliberating and the JSON
  // arrived truncated mid-sentence — `{"winner":"B","reason":"Both are faithful and well-formed,
  // but B is more concrete and filmable (subject seated, light sh` — which the parser reported as
  // an unparseable verdict. 16 of 40 pairs were lost that way, all of them Opus's, and the loss
  // looked like an unreliable judge rather than a budget we set too low.
  //
  // A ceiling is not a target: a judge that answers in 60 tokens still answers in 60.
  const result = await directCall({ model: judge, system, user, temperature: 0, maxTokens: 2_000, timeoutMs: 180_000, responseFormat: { type: 'json_object' } })
  const cost = result.usage.costUsd ?? 0
  if (!result.ok) return { winner: 'error', reason: result.error ?? 'error', cost }
  try {
    const start = result.content.indexOf('{')
    const parsed = JSON.parse(result.content.slice(start >= 0 ? start : 0)) as { winner?: unknown; reason?: unknown }
    const w = String(parsed.winner ?? '').trim().toUpperCase()
    const winner = w === 'A' ? 'A' : w === 'B' ? 'B' : w === 'TIE' ? 'tie' : 'error'
    return { winner, reason: typeof parsed.reason === 'string' ? parsed.reason : '', cost }
  } catch {
    return { winner: 'error', reason: `unparseable: ${result.content.slice(0, 120)}`, cost }
  }
}

async function main(): Promise<void> {
  loadEnv()
  const jobName = arg('job')
  if (!jobName || !JOBS[jobName]) throw new Error(`--job must be one of: ${Object.keys(JOBS).join(', ')}`)
  const job = JOBS[jobName]!
  if (!job.pairwiseRubric || !job.briefFor) throw new Error(`${job.name} has no pairwise rubric — it is scored deterministically in report.ts`)
  const judges = arg('judges')?.split(',').map((s) => s.trim()).filter(Boolean) ?? DEFAULT_JUDGES
  const ceiling = Number(arg('ceiling') ?? 15)
  const itemLimit = Number(arg('items') ?? 1_000)
  // Judge a SHORTLIST, not every candidate: pairwise judging costs 4 model calls per pair, and a
  // model that already failed the deterministic gates does not need its prose read.
  const only = arg('candidates')?.split(',').map((s) => s.trim()).filter(Boolean) ?? null
  const results = readJson<ResultsFile>(outPath(`${job.name}.json`))
  const baseline = arg('baseline') ?? results.baseline
  const outFile = outPath(`${job.name}.judgments.json`)
  const previous = existsSync(outFile) ? readJson<JudgmentsFile>(outFile) : null
  /**
   * `--retry` drops errored judgments so they are asked again.
   *
   * ⚠ Same reason `run.ts` has `--retry-errors`. A judgment can fail for a reason that says nothing
   * about the pair: the OpenRouter account ran dry mid-run and 39 of 60 chat judgments came back
   * `HTTP 402`. Without this they would sit in the file forever as unjudgeable pairs, quietly
   * shrinking the sample every later read is computed on.
   *
   * An `inconsistent` verdict is NOT an error and is never dropped — that is a real finding about
   * the judge's position stability, and re-rolling it until it agrees with itself would be the
   * opposite of measuring it.
   */
  const retry = flag('retry')
  const keptJudgments = previous?.judgments ?? []
  const judgments: Judgment[] = retry ? keptJudgments.filter((j) => j.verdict !== 'error') : keptJudgments
  if (retry && keptJudgments.length !== judgments.length) {
    console.log(`[judge] --retry: dropped ${keptJudgments.length - judgments.length} errored judgments for re-attempt`)
  }
  const done = new Set(judgments.map((j) => `${j.itemId}|${j.candidate}|${j.judge}`))
  const spend = new Spend(ceiling)
  spend.total = previous?.spendUsd ?? 0

  const byItem = new Map<string, Map<string, CallRecord>>()
  for (const r of results.records) {
    // ⚠ A chat step is often a TOOL CALL with no text at all, and that is the step being judged.
    // Filtering on `output` alone dropped every such record — including the baseline's, which left
    // zero pairs and a run that reported "0 pairs to judge" as though it had succeeded.
    if (!r.ok || (!r.output && !(r.toolCalls && r.toolCalls.length > 0))) continue
    if (!byItem.has(r.itemId)) byItem.set(r.itemId, new Map())
    byItem.get(r.itemId)!.set(r.variant, r)
  }
  const itemsById = new Map<string, BakeoffItem>(results.items.map((i) => [i.id, i]))
  const variants = [...new Set(results.records.map((r) => r.variant))]
    .filter((v) => v !== baseline)
    .filter((v) => !only || only.includes(v))
  const judgeableItems = [...byItem.keys()].filter((id) => byItem.get(id)!.has(baseline)).slice(0, itemLimit)

  const tasks: Array<{ itemId: string; candidate: string; judge: string }> = []
  for (const itemId of judgeableItems) {
    const recs = byItem.get(itemId)!
    for (const candidate of variants) {
      if (!recs.has(candidate)) continue
      for (const judge of judges) {
        if (done.has(`${itemId}|${candidate}|${judge}`)) continue
        tasks.push({ itemId, candidate, judge })
      }
    }
  }
  console.log(`[judge] ${job.name}: ${tasks.length} pairs to judge (${judges.length} judges, baseline ${baseline}), ceiling $${ceiling}`)
  const save = () => writeJson(outFile, { job: job.name, baseline, judges, judgments, spendUsd: Math.round(spend.total * 1_000) / 1_000 } satisfies JudgmentsFile)

  let stopped = false
  await mapWithConcurrency(tasks, 6, async (t) => {
    if (stopped) return
    if (spend.total >= ceiling) { stopped = true; console.log('[judge] ceiling reached'); return }
    const item = itemsById.get(t.itemId)!
    const recs = byItem.get(t.itemId)!
    const cand = render(job.name, recs.get(t.candidate)!)
    const base = render(job.name, recs.get(baseline)!)
    const brief = job.briefFor!(item)
    const [first, second] = await Promise.all([
      askJudge(t.judge, job.pairwiseRubric!, brief, cand, base),
      askJudge(t.judge, job.pairwiseRubric!, brief, base, cand),
    ])
    spend.add(first.cost + second.cost)
    const asA = first.winner === 'A' ? 'candidate' : first.winner === 'B' ? 'baseline' : first.winner
    const asB = second.winner === 'B' ? 'candidate' : second.winner === 'A' ? 'baseline' : second.winner
    const verdict: Judgment['verdict'] = asA === 'error' || asB === 'error' ? 'error' : asA === asB ? asA : 'inconsistent'
    judgments.push({ itemId: t.itemId, candidate: t.candidate, baseline, judge: t.judge, asA, asB, verdict, reasons: [first.reason, second.reason], costUsd: first.cost + second.cost })
    console.log(`  ${verdict.padEnd(12)} ${t.candidate.padEnd(40)} by ${t.judge.padEnd(28)} ${t.itemId.slice(0, 14)}`)
    save()
  })
  save()
  console.log(`[judge] done: ${judgments.length} judgments, spend $${spend.total.toFixed(3)} → ${outFile}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
