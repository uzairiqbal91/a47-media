/**
 * ENG-262 — 30 REAL pipeline articles on xyz-2, to measure enforcement convergence
 * on real client-shaped content rather than the harness's synthetic corpus.
 *
 *   npx tsx <this file> --n 30 --ceiling 30
 *   npx tsx <this file> --n 2  --ceiling 30      # smoke first
 *
 * Spend is bounded by OpenRouter's own usage counter (not an estimate): the baseline is
 * read before the first article and re-read after every completion. Over ceiling ⇒ STOP.
 *
 * Enforcement env is set here to the configuration production is already proven to run
 * (an `enforced` outcome on this workspace is only reachable through the full conjunction).
 * Production's own variables are not touched.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

// ── env, before anything imports a module that reads it ────────────────────────────────────────
for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const WORKSPACE = '2526fc16-6d08-487a-80ec-805b88d9845f' // xyz-2 (test workspace)
const PUBLISHER = '3fdec07a-342e-4511-9313-e7c268d7ec7c'
const LENS_VERSION = '4263e0d5-ccd4-4882-bc11-7e24d593e764'
const FORMAT_SPEC = '71fd3b78-5343-44ef-87b2-54f2660882b8'

process.env.CONSTRAINT_ENFORCEMENT_ENABLED = 'true'
process.env.CONSTRAINT_ENFORCEMENT_WORKSPACES = WORKSPACE

const OUT_BASE = '/private/tmp/claude-501/-Users-andreteow-windsurf-projects-a47-projects-a47-newsroom-platform-andre/6ef3c8e4-aa09-4327-a32c-208499d59b1d/scratchpad/enforcement-corpus-results'

const arg = (k: string, d: number): number => {
  const i = process.argv.indexOf(k)
  return i >= 0 && process.argv[i + 1] ? Number(process.argv[i + 1]) : d
}
const N = arg('--n', 30)
const CEILING_USD = arg('--ceiling', 30)
const CONCURRENCY = arg('--concurrency', 3)
const argStr = (k: string, d: string | null): string | null => {
  const i = process.argv.indexOf(k)
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : d
}
/**
 * Overrides the per-article `format_intent.description`. The default (the headline) produces
 * ordinary news prose, which across 32 articles never once contained a body question or a body
 * exclamation — so the two `forbid*` rules have never executed on real output. A rhetorical-style
 * intent is how we get the writer to emit the shapes those rules exist to catch.
 */
const INTENT = argStr('--intent', null)
const TAG = argStr('--tag', 'default')

async function usage(): Promise<number> {
  const r = await fetch('https://openrouter.ai/api/v1/credits', {
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
  })
  const j = (await r.json()) as { data?: { total_usage?: number } }
  const u = j.data?.total_usage
  if (typeof u !== 'number') throw new Error('could not read OpenRouter usage — refusing to run unbounded')
  return u
}

type Row = {
  newsId: string
  title: string
  runId?: string
  outcome?: string
  violationsBefore?: number | null
  violationsShipped?: number | null
  rejectedReasons?: string[]
  passes?: number
  error?: string
}

async function main() {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })

  // Import AFTER env is set — the module graph reads the flags at call time, but keep the
  // ordering unambiguous rather than relying on that.
  const { generateAnglesForRun, generateStoryboardForRun, generateContentForRun } = await import(
    '../src/lib/automation/pipeline'
  )

  const { data: news, error } = await sb
    .from('news')
    .select('news_id, title')
    .eq('publisher_id', PUBLISHER)
    .not('deep_research_article', 'is', null)
    .order('created_at', { ascending: false })
    .limit(N * 2)
  if (error || !news?.length) throw new Error(`no news: ${error?.message}`)

  const picked = news.slice(0, N)
  const baseline = await usage()
  console.log(`baseline OpenRouter usage: $${baseline.toFixed(2)} · ceiling +$${CEILING_USD} · n=${picked.length}`)

  const OUT = `${OUT_BASE}-${TAG}.json`
  const results: Row[] = existsSync(OUT) ? (JSON.parse(readFileSync(OUT, 'utf8')) as Row[]).filter((r) => r.outcome) : []
  const done = new Set(results.filter((r) => r.outcome).map((r) => r.newsId))
  let stopped = false

  const queue = picked.filter((n) => !done.has(n.news_id as string))
  const save = () => writeFileSync(OUT, JSON.stringify(results, null, 2))

  const worker = async () => {
    while (queue.length && !stopped) {
      const item = queue.shift()!
      const spent = (await usage()) - baseline
      if (spent >= CEILING_USD) {
        stopped = true
        console.log(`\nSPEND CEILING REACHED: $${spent.toFixed(2)} >= $${CEILING_USD} — stopping.`)
        break
      }

      const row: Row = { newsId: item.news_id as string, title: (item.title as string)?.slice(0, 70) ?? '' }
      results.push(row)
      try {
        const { data: run, error: runErr } = await sb
          .from('runs')
          .insert({
            publisher_id: PUBLISHER,
            news_id: item.news_id,
            lens_version_id: LENS_VERSION,
            format_spec_id: FORMAT_SPEC,
            client_workspace_id: WORKSPACE,
            status: 'generating',
            metadata: {
              format_intent: {
                words: 800,
                modality: 'text',
                description: INTENT === null ? item.title : `${INTENT} Topic: ${item.title}`,
              },
            },
          })
          .select('id')
          .single()
        if (runErr || !run) throw new Error(`run insert: ${runErr?.message}`)
        row.runId = run.id as string

        // Full pipeline order. `selectAngle` is replaced by a fixed index-0 pick: the AI
        // selector costs a call and adds variance we are not measuring here.
        await generateAnglesForRun(run.id as string, sb as never)
        await sb.from('runs').update({ selected_angle_index: 0, selected_style_index: 0 }).eq('id', run.id)
        await generateStoryboardForRun(run.id as string, sb as never)
        await generateContentForRun(run.id as string, sb as never)

        const { data: after } = await sb.from('runs').select('metadata').eq('id', run.id).single()
        const rec = (after?.metadata as Record<string, undefined | Record<string, undefined | Record<string, unknown>>>)
          ?.constraint_enforcement?.['pipeline-text']
        row.outcome = (rec?.outcome as string) ?? 'NO-RECORD'
        row.violationsBefore = (rec?.violationsBefore as number) ?? null
        row.violationsShipped = (rec?.violationsShipped as number) ?? null
        row.passes = Array.isArray(rec?.passes) ? (rec!.passes as unknown[]).length : 0
        row.rejectedReasons = Array.isArray(rec?.passes)
          ? (rec!.passes as { rejectedReasons?: string[] }[]).flatMap((p) => p.rejectedReasons ?? [])
          : []
        console.log(
          `${results.filter((r) => r.outcome || r.error).length}/${picked.length}  ${row.outcome.padEnd(14)}` +
            ` ${String(row.violationsBefore ?? '-').padStart(3)}→${String(row.violationsShipped ?? '-').padEnd(3)}` +
            ` ${row.rejectedReasons?.join(',') ?? ''}  ${row.title}`,
        )
      } catch (e) {
        row.error = e instanceof Error ? e.message.slice(0, 200) : String(e)
        console.log(`  ERROR  ${row.title}: ${row.error}`)
      }
      save()
    }
  }

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, queue.length) }, worker))

  const spent = (await usage()) - baseline
  save()
  const finished = results.filter((r) => r.outcome)
  // Both outcomes REPLACE the writer's text (ENG-268). Counting only 'enforced' understated the
  // post-ENG-268 batch as 66% when 86% of pieces were actually repaired — the same undercount the
  // parity harness's GATE C-prime had, in the one place it would be quoted from.
  const enforced = finished.filter((r) => r.outcome === 'enforced' || r.outcome === 'improved').length
  console.log(`\n── done ──`)
  console.log(`articles: ${finished.length} · repaired (enforced+improved): ${enforced} (${((100 * enforced) / (finished.length || 1)).toFixed(0)}%)`)
  console.log(`spend: $${spent.toFixed(2)} of $${CEILING_USD}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
