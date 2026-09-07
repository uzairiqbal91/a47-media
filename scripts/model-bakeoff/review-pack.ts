/**
 * ENG-571 — build the blind review pack.
 *
 *   npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/review-pack.ts \
 *     --job=writer-article --candidate=<model> [--pairs=10] [--seed=571]
 *
 * The AI judge decides the quality column, and nothing checks the judge. This pack is that check:
 * ten real pairs, the two outputs stripped of any label, shown to the operator in a randomised
 * order, with the AI's own verdict withheld. If the operator's picks track the AI's, the quality
 * column can be trusted for the models the operator did not read; if they diverge, the AI judge is
 * the thing that needs fixing before any recommendation rests on it.
 *
 * ── What gets sampled ──
 * Pairs where the AI judge was CONSISTENT across both orderings (a split verdict tells the operator
 * nothing about the judge's taste, only about its stability, which is already measured). Ties are
 * included: a human calling a tie where the AI called a winner is exactly the disagreement worth
 * knowing about. Sampling is seeded so the pack is reproducible.
 *
 * Writes `scripts/test-output/bakeoff/review-pack.json`, which `build-review-artifact.ts` turns
 * into the page. The pack keeps `truth` (which side is the candidate) OUT of the shown fields and
 * in a separate map, so a reviewer reading the page source cannot be nudged by it.
 */
import { arg, outPath, readJson, writeJson, type CallRecord } from './lib'
import { JOBS, type ResultsFile } from './registry'
import type { JudgmentsFile } from './judge'
import { renderChatStep } from './jobs/chat-step'
import { renderWriterArticle } from './jobs/writer-article'

export interface ReviewPair {
  /** Stable id used as the db document key when the operator answers. */
  pairId: string
  itemId: string
  brief: string
  /** Left/right, already shuffled. Neither is labelled. */
  left: string
  right: string
}

export interface ReviewPack {
  job: string
  rubric: string
  candidate: string
  baseline: string
  generatedAt: string
  pairs: ReviewPair[]
  /** NOT shown on the page: which side was the candidate, and what the AI said. */
  truth: Record<string, { candidateSide: 'left' | 'right'; aiVerdict: string; judges: string[] }>
}

/** Deterministic PRNG so a pack can be regenerated exactly. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function render(job: string, record: CallRecord): string {
  if (job === 'chat-step') return renderChatStep(record)
  if (job === 'writer-article') return renderWriterArticle(record)
  return record.output ?? '(no output)'
}

function main(): void {
  const jobName = arg('job') ?? 'writer-article'
  const job = JOBS[jobName]
  if (!job?.briefFor) throw new Error(`--job must be a job with a brief: ${Object.keys(JOBS).join(', ')}`)
  const results = readJson<ResultsFile>(outPath(`${jobName}.json`))
  const judgments = readJson<JudgmentsFile>(outPath(`${jobName}.judgments.json`))
  const candidate = arg('candidate')
  if (!candidate) {
    const seen = [...new Set(judgments.judgments.map((j) => j.candidate))]
    throw new Error(`--candidate required, one of: ${seen.join(', ')}`)
  }
  const wanted = Number(arg('pairs') ?? 10)
  const rng = mulberry32(Number(arg('seed') ?? 571))

  const byItem = new Map<string, Map<string, CallRecord>>()
  for (const r of results.records) {
    // ⚠ A chat step is often a TOOL CALL with no text at all, and that is the step being judged.
    // Filtering on `output` alone dropped every such record — including the baseline's, which left
    // zero pairs and a run that reported "0 pairs to judge" as though it had succeeded.
    if (!r.ok || (!r.output && !(r.toolCalls && r.toolCalls.length > 0))) continue
    if (!byItem.has(r.itemId)) byItem.set(r.itemId, new Map())
    byItem.get(r.itemId)!.set(r.variant, r)
  }
  const itemsById = new Map(results.items.map((i) => [i.id, i]))

  // One entry per item: the judges that were consistent, and what they said.
  const consistent = new Map<string, { verdicts: string[]; judges: string[] }>()
  for (const j of judgments.judgments) {
    if (j.candidate !== candidate) continue
    if (j.verdict === 'inconsistent' || j.verdict === 'error') continue
    const entry = consistent.get(j.itemId) ?? { verdicts: [], judges: [] }
    entry.verdicts.push(j.verdict)
    entry.judges.push(j.judge)
    consistent.set(j.itemId, entry)
  }

  const eligible = [...consistent.keys()].filter((id) => {
    const recs = byItem.get(id)
    return recs?.has(candidate) && recs.has(results.baseline) && itemsById.has(id)
  })
  // Seeded shuffle, then take the first `wanted`.
  for (let i = eligible.length - 1; i > 0; i--) {
    const k = Math.floor(rng() * (i + 1))
    ;[eligible[i], eligible[k]] = [eligible[k]!, eligible[i]!]
  }
  const chosen = eligible.slice(0, wanted)

  const pairs: ReviewPair[] = []
  const truth: ReviewPack['truth'] = {}
  chosen.forEach((itemId, index) => {
    const recs = byItem.get(itemId)!
    const candText = render(jobName, recs.get(candidate)!)
    const baseText = render(jobName, recs.get(results.baseline)!)
    const candidateSide: 'left' | 'right' = rng() < 0.5 ? 'left' : 'right'
    const pairId = `p${String(index + 1).padStart(2, '0')}`
    pairs.push({
      pairId,
      itemId,
      brief: job.briefFor!(itemsById.get(itemId)!),
      left: candidateSide === 'left' ? candText : baseText,
      right: candidateSide === 'left' ? baseText : candText,
    })
    const entry = consistent.get(itemId)!
    truth[pairId] = {
      candidateSide,
      aiVerdict: entry.verdicts.every((v) => v === entry.verdicts[0]) ? entry.verdicts[0]! : 'judges-disagree',
      judges: entry.judges,
    }
  })

  const pack: ReviewPack = {
    job: jobName,
    rubric: job.pairwiseRubric ?? '',
    candidate,
    baseline: results.baseline,
    generatedAt: new Date().toISOString(),
    pairs,
    truth,
  }
  writeJson(outPath('review-pack.json'), pack)
  console.log(`[review-pack] ${pairs.length} pairs for ${candidate} vs ${results.baseline} (${eligible.length} eligible)`)
  const sides = pairs.filter((p) => truth[p.pairId]!.candidateSide === 'left').length
  console.log(`[review-pack] candidate on the left in ${sides} of ${pairs.length} pairs`)
  console.log(`[review-pack] → ${outPath('review-pack.json')}`)
}

main()
