/**
 * ENG-278 U3 — does `materiality` cut false flags WITHOUT raising misses?
 *
 *   npx tsx scripts/eng278-materiality-measure.ts --ceiling 8
 *   npx tsx scripts/eng278-materiality-measure.ts --dry     # corpus only, no judge
 *
 * PRE-REGISTRATION: `scripts/evidence/2026-08-09-eng278-u3-prereg.md`. Read it first — the decision rule
 * and the vacuity check were fixed before the first judge call.
 *
 * GROUND TRUTH IS THE HUMAN, NOT THE GATE. The 15 decided articles from ENG-274's blind read, with
 * Andre's post-read revision of article 8 applied. 6 should block, 9 should publish. Measuring a gate
 * against its own past verdicts would only measure its self-consistency.
 *
 * THREE ARMS, ONE SESSION. `shipped` is re-run now rather than compared against this morning's numbers,
 * because the judge is not deterministic at temperature 0 (ENG-273) and a cross-session delta would be
 * partly noise. `materiality-detect-only` is the control that separates "the judge now SEES
 * materiality" from "the gate now ACTS on it" — without it a change is unattributable.
 *
 * THE VACUITY CHECK IS THE POINT. If the judge never returns `unsupported_minor`, `materiality` is
 * `balanced` plus dead prompt text, and "no improvement" would describe an instruction that never
 * engaged. That is reported as "the lever did not engage", never as "materiality does not help".
 *
 * BOTH NUMBERS, ALWAYS. ENG-171 recorded that every instruction which lowered false flags raised
 * misses. A run that reports only the flattering half decides nothing.
 */
import { readFileSync, writeFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

if (process.env.CLAIM_CHECK_ENABLED !== undefined && process.env.CLAIM_CHECK_ENABLED !== 'true') {
  throw new Error(`CLAIM_CHECK_ENABLED is "${process.env.CLAIM_CHECK_ENABLED}" — the judge would no-op; refusing to run`)
}

const SCRATCH =
  '/private/tmp/claude-501/-Users-andreteow-windsurf-projects-a47-projects-a47-newsroom-platform-andre/7ac3c5d6-68a4-4d59-8855-21b04162899e/scratchpad'

const ARMS = ['shipped', 'materiality', 'materiality-detect-only'] as const
const FAILURE_ALARM = 0.1
/** Andre's post-read revision: asked to resolve 8.2 vs 11.1 he answered "both block". */
const REVISED: Record<number, string> = { 8: 'BLOCK' }

const arg = (k: string, d: number): number => {
  const i = process.argv.indexOf(k)
  if (i < 0 || !process.argv[i + 1]) return d
  const n = Number(process.argv[i + 1])
  if (!Number.isFinite(n) || n < 0) throw new Error(`${k} expects a non-negative number, got "${process.argv[i + 1]}"`)
  return n
}
const CEILING_USD = arg('--ceiling', 8)
const CONCURRENCY = arg('--concurrency', 4)
const DRY = process.argv.includes('--dry')

async function usage(): Promise<number> {
  const r = await fetch('https://openrouter.ai/api/v1/credits', {
    headers: { Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}` },
  })
  const j = (await r.json()) as { data?: { total_usage?: number } }
  const u = j.data?.total_usage
  if (typeof u !== 'number') throw new Error('could not read OpenRouter usage — refusing to run unbounded')
  return u
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  const worker = async () => {
    for (;;) {
      const i = next++
      if (i >= items.length) return
      out[i] = await fn(items[i]!)
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker))
  return out
}

interface Judged {
  item: number
  shortId: string
  human: string
  blocked: boolean
  verdict: string
  minor: boolean
  failed: boolean
}

async function main() {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })
  const { resolveArticleBody } = await import('../src/lib/content/article-body')
  const { checkClaims } = await import('../src/lib/content/claim-check')

  const labels = JSON.parse(readFileSync('scripts/evidence/2026-08-09-eng274-blind-read-labels.json', 'utf8')) as {
    items: Array<{ item: number; outputId: string; humanVerdict: string; workspace: string }>
  }

  const decided = labels.items
    .map((i) => ({ ...i, human: REVISED[i.item] ?? i.humanVerdict }))
    .filter((i) => i.human === 'PUBLISH' || i.human === 'BLOCK')
  const excluded = labels.items.length - decided.length

  const { data: rows, error } = await sb
    .from('content_outputs')
    .select('id, content, sources, content_class')
    .in('id', decided.map((d) => d.outputId))
  if (error) throw new Error(`output read failed: ${error.message}`)

  const corpus = decided
    .map((d) => {
      const row = (rows ?? []).find((r) => r.id === d.outputId)
      const body = row ? resolveArticleBody(row.content)?.body : undefined
      return body ? { ...d, body, sources: row!.sources, contentClass: row!.content_class } : null
    })
    .filter((x): x is NonNullable<typeof x> => x !== null)

  const shouldBlock = corpus.filter((c) => c.human === 'BLOCK').length
  const shouldPublish = corpus.filter((c) => c.human === 'PUBLISH').length
  console.log(`corpus: ${corpus.length} decided articles — ${shouldBlock} should BLOCK, ${shouldPublish} should PUBLISH`)
  console.log(`excluded as "can't tell": ${excluded}`)
  console.log(`arms: ${ARMS.join(', ')}  →  ${corpus.length * ARMS.length} judgements\n`)
  if (corpus.length === 0) throw new Error('empty corpus — refusing to report a rate over nothing')
  if (DRY) {
    console.log('--dry: no judge calls made, no rates reported.')
    return
  }

  const baseline = await usage()
  let ceilingHit = false
  const results: Record<string, Judged[]> = {}

  for (const arm of ARMS) {
    console.log(`── ${arm} ─────────────────────────────────────────`)
    results[arm] = await mapLimit(corpus, CONCURRENCY, async (c) => {
      if (ceilingHit) return { item: c.item, shortId: c.outputId.slice(0, 8), human: c.human, blocked: false, verdict: 'skipped', minor: false, failed: true }
      const spent = (await usage()) - baseline
      if (spent >= CEILING_USD) {
        ceilingHit = true
        console.log(`\nSPEND CEILING REACHED: $${spent.toFixed(2)} >= $${CEILING_USD} — stopping.`)
        return { item: c.item, shortId: c.outputId.slice(0, 8), human: c.human, blocked: false, verdict: 'skipped', minor: false, failed: true }
      }
      const r = await checkClaims({ body: c.body, sources: c.sources, contentClass: c.contentClass, config: arm })
      const d = r.diagnostics
      return {
        item: c.item,
        shortId: c.outputId.slice(0, 8),
        human: c.human,
        blocked: r.ok !== true,
        verdict: d?.verdict ?? 'no-diagnostics',
        minor: d?.verdict === 'unsupported_minor',
        failed: d?.judgeFailed === true || d === undefined,
      }
    })
    for (const j of results[arm]!.slice().sort((a, b) => a.item - b.item)) {
      const agree = j.failed ? '     ' : (j.blocked ? 'BLOCK' : 'pass ') === (j.human === 'BLOCK' ? 'BLOCK' : 'pass ') ? '  ok ' : ' MISS'
      const kind = j.failed ? 'OUTAGE' : j.blocked ? (j.human === 'PUBLISH' ? 'FALSE FLAG' : 'correct block') : j.human === 'BLOCK' ? 'MISS' : 'correct pass'
      console.log(
        `  art ${String(j.item).padStart(2)} ${j.shortId} human ${j.human.padEnd(7)} → ${j.blocked ? 'BLOCK' : 'pass '} ` +
          `${j.verdict.padEnd(18)} ${agree} ${kind}`,
      )
    }
    console.log('')
  }

  // ── VACUITY CHECK, before any rate is believed ─────────────────────────────────────────────────
  const minorCounts = Object.fromEntries(ARMS.map((a) => [a, results[a]!.filter((j) => j.minor).length]))
  const vacuous = (minorCounts['materiality'] ?? 0) === 0 && (minorCounts['materiality-detect-only'] ?? 0) === 0

  console.log('='.repeat(78))
  console.log('ENG-278 U3 — MATERIALITY vs the human corpus')
  console.log('='.repeat(78))
  console.log(`\n"unsupported_minor" returned per arm: ${JSON.stringify(minorCounts)}`)
  if (vacuous) {
    console.log('\n*** VACUOUS RUN — the judge NEVER used the new verdict. ***')
    console.log('*** `materiality` is `balanced` plus dead prompt text on this corpus, so no rate below')
    console.log('*** may be read as "materiality does not help". The lever DID NOT ENGAGE. Fix the')
    console.log('*** instruction (or establish that no article here carries an immaterial-only defect)')
    console.log('*** before drawing any conclusion.\n')
  }

  const table: Array<Record<string, string | number>> = []
  for (const arm of ARMS) {
    const js = results[arm]!
    const failures = js.filter((j) => j.failed).length
    const done = js.filter((j) => !j.failed)
    if (done.length === 0) throw new Error(`arm ${arm}: every judgement failed — no rate exists`)
    const failureShare = failures / js.length

    const pubs = done.filter((j) => j.human === 'PUBLISH')
    const blocks = done.filter((j) => j.human === 'BLOCK')
    const falseFlags = pubs.filter((j) => j.blocked).length
    const misses = blocks.filter((j) => !j.blocked).length
    const agree = done.filter((j) => j.blocked === (j.human === 'BLOCK')).length

    table.push({
      arm,
      judged: done.length,
      outages: failures,
      'false flags': pubs.length > 0 ? `${falseFlags}/${pubs.length} = ${((falseFlags / pubs.length) * 100).toFixed(0)}%` : 'n/a',
      misses: blocks.length > 0 ? `${misses}/${blocks.length} = ${((misses / blocks.length) * 100).toFixed(0)}%` : 'n/a',
      agreement: `${agree}/${done.length} = ${((agree / done.length) * 100).toFixed(0)}%`,
      minor: minorCounts[arm] ?? 0,
      suppressed: failureShare > FAILURE_ALARM ? `YES — ${(failureShare * 100).toFixed(0)}% outages` : 'no',
    })
  }
  console.table(table)

  const ff = (arm: string) => {
    const done = results[arm]!.filter((j) => !j.failed && j.human === 'PUBLISH')
    return done.length ? done.filter((j) => j.blocked).length / done.length : NaN
  }
  const ms = (arm: string) => {
    const done = results[arm]!.filter((j) => !j.failed && j.human === 'BLOCK')
    return done.length ? done.filter((j) => !j.blocked).length / done.length : NaN
  }
  const dFF = (ff('materiality') - ff('shipped')) * 100
  const dMS = (ms('materiality') - ms('shipped')) * 100

  console.log(`\nmateriality vs shipped:  false flags ${dFF >= 0 ? '+' : ''}${dFF.toFixed(0)} pp · misses ${dMS >= 0 ? '+' : ''}${dMS.toFixed(0)} pp`)
  const verdict = vacuous
    ? 'NO READING — the lever did not engage (see the vacuity note above).'
    : dFF < 0 && dMS <= 0
      ? 'PROMOTE — false flags fell and misses did not rise (U4).'
      : dFF < 0 && dMS > 0
        ? "DO NOT PROMOTE — ENG-171's trade-off again: false flags bought with misses. Record the exchange rate."
        : 'NO IMPROVEMENT in false flags. Materiality is not what drives these refusals, or the wording is not landing.'
  console.log(`\n>>> ${verdict}`)
  console.log(`\nPower: 9 publish / 6 block articles. Bounds a LARGE effect only.`)
  console.log(`spend $${((await usage()) - baseline).toFixed(2)}${ceilingHit ? ' (CEILING HIT — partial)' : ''}`)

  const out = `${SCRATCH}/eng278-u3-materiality.json`
  writeFileSync(
    out,
    JSON.stringify(
      { prereg: 'scripts/evidence/2026-08-09-eng278-u3-prereg.md', arms: ARMS, vacuous, minorCounts, deltaFalseFlagsPP: dFF, deltaMissesPP: dMS, excluded, results },
      null,
      2,
    ),
  )
  console.log(`rows → ${out}`)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
