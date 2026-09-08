/**
 * ENG-571 — run a bake-off job across candidate models.
 *
 *   npx tsx -r ./scripts/model-bakeoff/server-only-shim.cjs scripts/model-bakeoff/run.ts \
 *     --job=writer-article --limit=20 --ceiling=12 [--models=a,b,c] [--tier=general] \
 *     [--reasoning=low] [--concurrency=6] [--dry] [--resume] [--retry-errors]
 *
 * Jobs: chat-step, writer-article, judge-red-line, judge-claim-check, judge-relevance,
 *       judge-source-verify, caption-fit, classify-topics, needs-search, enhance-video-prompt.
 *
 * Models run CONCURRENTLY (one worker per model); items run SEQUENTIALLY within a model. Output:
 * `scripts/test-output/bakeoff/<job>.json` — items, records, spend. `--resume` skips (item, variant)
 * pairs already in that file, so a run cut by the ceiling can be continued.
 */
import { existsSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

import { arg, flag, loadEnv, mapWithConcurrency, outPath, readJson, Spend, SpendCeilingReached, supabase, TIERS, writeJson, type BakeoffItem, type BakeoffJob, type CallRecord, type JobContext, type ReasoningOption, type TierName } from './lib'
import { JOBS, type ResultsFile } from './registry'

/**
 * One run per job, enforced.
 *
 * ⚠ TWO PROCESSES ON ONE RESULTS FILE SILENTLY DESTROY EACH OTHER'S WORK. Each holds its own
 * in-memory record list, read once at start, and writes the WHOLE file on every save — so the
 * second to save drops every row the first added, with no error and no sign in either log.
 *
 * That is not hypothetical. Starting a `--reasoning=none` arm for two models while the base run was
 * still going produced 20 good records that were gone within a minute, overwritten by a base-run
 * save that had never seen them. A results file is a shared mutable document and nothing arbitrates
 * two writers on it — the same shape as two sessions in one git worktree.
 *
 * `O_EXCL` is the arbitration: the create fails if the lock exists. A stale lock (a killed run) is
 * cleared after LOCK_STALE_MS so a crash does not wedge the job forever.
 */
const LOCK_STALE_MS = 30 * 60_000

function acquireJobLock(job: string): () => void {
  const lockPath = outPath(`.${job}.lock`)
  mkdirSync(dirname(lockPath), { recursive: true })
  try {
    // The timestamp is the file's INITIAL content, written by the same exclusive create. Creating
    // it empty and stamping it afterwards leaves a window in which the file exists but is empty:
    // a second run failing its own `wx` in that window reads '', `Number('')` is 0, the age comes
    // out as the whole Unix epoch, and it deletes a LIVE lock and proceeds. Both runs then hold
    // their own record list and write the whole results file — the exact failure this lock exists
    // to prevent, reintroduced by the lock itself.
    writeFileSync(lockPath, String(Date.now()), { flag: 'wx' })
  } catch {
    const age = Date.now() - (existsSync(lockPath) ? Number(readLockTime(lockPath)) : 0)
    if (Number.isFinite(age) && age < LOCK_STALE_MS) {
      throw new Error(
        `another run of "${job}" is already writing ${outPath(`${job}.json`)}. Two runs on one `
        + 'results file overwrite each other with no error — wait for it, or delete '
        + `${lockPath} if you are sure it is stale.`,
      )
    }
    unlinkSync(lockPath)
    writeFileSync(lockPath, String(Date.now()), { flag: 'wx' })
  }
  const release = () => {
    try {
      unlinkSync(lockPath)
    } catch {
      // already gone
    }
  }
  process.on('exit', release)
  process.on('SIGINT', () => { release(); process.exit(130) })
  process.on('SIGTERM', () => { release(); process.exit(143) })
  return release
}

function readLockTime(path: string): string {
  try {
    return require('node:fs').readFileSync(path, 'utf8') as string
  } catch {
    return '0'
  }
}

async function main(): Promise<void> {
  loadEnv()
  const jobName = arg('job')
  if (!jobName || !JOBS[jobName]) throw new Error(`--job must be one of: ${Object.keys(JOBS).join(', ')}`)
  const job = JOBS[jobName]!
  const limit = Number(arg('limit') ?? 20)
  const ceiling = Number(arg('ceiling') ?? 10)
  const concurrency = Number(arg('concurrency') ?? 6)
  const tier = (arg('tier') as TierName | undefined) ?? job.tier
  const models = (arg('models')?.split(',').map((m) => m.trim()).filter(Boolean)) ?? [...TIERS[tier]]
  const effort = arg('reasoning') as ReasoningOption['effort'] | undefined
  if (effort && !job.supportsReasoning) {
    throw new Error(
      `--reasoning cannot be measured on "${job.name}": it drives a production function whose caller `
      + 'has no reasoning option, so the flag would never reach the provider and the arm would be a '
      + 'mislabelled duplicate of the base run. Add a reasoning option to the production caller first.',
    )
  }
  const reasoning: ReasoningOption | null = effort ? { effort } : null
  const dry = flag('dry')
  const resume = flag('resume')

  const spend = new Spend(ceiling)
  const ctx: JobContext = { sb: supabase(), spend, reasoning, log: (line) => console.log(line) }
  const path = outPath(`${job.name}.json`)
  // Taken AFTER the argument checks so a bad invocation does not leave a lock behind, and BEFORE
  // any read of the results file.
  const releaseLock = dry ? () => {} : acquireJobLock(job.name)
  const previous = resume && existsSync(path) ? readJson<ResultsFile>(path) : null

  ctx.log(`[bakeoff] job=${job.name} tier=${tier} models=${models.length} limit=${limit} ceiling=$${ceiling}${reasoning ? ` reasoning=${reasoning.effort}` : ''}`)
  const items = previous?.items ?? (await job.loadItems(ctx, limit))
  ctx.log(`[bakeoff] ${items.length} items loaded${previous ? ' (from previous run)' : ''}`)
  if (dry) {
    for (const item of items) ctx.log(`  · ${item.id}  ${JSON.stringify(item.meta).slice(0, 160)}`)
    return
  }

  /**
   * `--retry-errors` drops failed records so `--resume` re-attempts them.
   *
   * ⚠ `--resume` alone skips any (item, variant) it has ALREADY SEEN, success or failure — which is
   * right for a run cut short by its spend ceiling and wrong for one cut short by something
   * external. On 2026-09-07 the OpenRouter account ran dry mid-sweep and 67 of 82 writer records
   * were `HTTP 402`; resuming would have kept every one of those as the model's result and reported
   * a 17% success rate as if it were a fact about the model.
   *
   * Deliberately opt-in. Automatically retrying failures would hide a model that genuinely fails,
   * and would loop on one that fails every time.
   */
  const retryErrors = flag('retry-errors')
  const kept = previous?.records ?? []
  const records: CallRecord[] = retryErrors ? kept.filter((r) => r.ok) : kept
  if (retryErrors && kept.length !== records.length) {
    ctx.log(`[bakeoff] --retry-errors: dropped ${kept.length - records.length} failed records for re-attempt`)
  }
  const done = new Set(records.map((r) => `${r.itemId}|${r.variant}`))
  const file: ResultsFile = {
    job: job.name,
    description: job.description,
    baseline: job.baseline,
    startedAt: previous?.startedAt ?? new Date().toISOString(),
    finishedAt: null,
    models: [...new Set([...(previous?.models ?? []), ...models])],
    reasoning,
    items,
    records,
    spendUsd: previous?.spendUsd ?? 0,
    stoppedBy: null,
  }
  spend.total = file.spendUsd
  let stopped: string | null = null
  const save = () => {
    file.spendUsd = Math.round(spend.total * 1_000) / 1_000
    file.stoppedBy = stopped
    writeJson(path, file)
  }

  await mapWithConcurrency(models, concurrency, async (model) => {
    for (const item of items) {
      if (stopped) return
      const variant = reasoning ? `${model}@reasoning=${reasoning.effort}` : model
      if (done.has(`${item.id}|${variant}`)) continue
      try {
        spend.check()
      } catch (error) {
        stopped = error instanceof SpendCeilingReached ? error.message : String(error)
        ctx.log(`[bakeoff] ${stopped}`)
        return
      }
      let record: CallRecord
      try {
        record = await job.run(item, model, ctx)
      } catch (error) {
        record = {
          job: job.name, itemId: item.id, model, variant, ok: false,
          error: error instanceof Error ? error.message.split('\n')[0] : String(error),
          httpStatus: null, durationMs: 0, ttftMs: null, promptTokens: null, completionTokens: null,
          reasoningTokens: null, cachedTokens: null, costUsd: null, finishReason: null, output: null, scores: {},
        }
      }
      records.push(record)
      done.add(`${item.id}|${variant}`)
      spend.add(record.costUsd)
      const cost = record.costUsd === null ? '—' : `$${record.costUsd.toFixed(4)}`
      ctx.log(`  ${record.ok ? 'ok ' : 'ERR'} ${variant.padEnd(44)} ${item.id.slice(0, 18).padEnd(18)} ${String(record.durationMs).padStart(6)}ms ${cost.padStart(8)}${record.error ? `  ${record.error.slice(0, 80)}` : ''}`)
      save()
    }
  })

  file.finishedAt = new Date().toISOString()
  save()
  releaseLock()
  ctx.log(`[bakeoff] done: ${records.length} records, spend $${spend.total.toFixed(3)} → ${path}${stopped ? ` (stopped: ${stopped})` : ''}`)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
