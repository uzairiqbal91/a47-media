/**
 * ENG-276 — the post-merge smoke check, in plain English.
 *
 * ── Why this exists rather than a list of SQL for a human to run ──
 * The gate is invisible from the UI. It removes sources BEFORE the writer runs, so a correct run and
 * a run where the gate never fired produce the same-looking article — the difference lives only in
 * `news.research_recency`. And a Vercel preview cannot exercise it at all (the production-only
 * reconcile cron kills preview workflow runs within ~60s), so the smoke test is necessarily
 * "merge, then read production". This turns that read into one command with a verdict.
 *
 * ── Usage ──
 *   npx tsx scripts/eng276-verify-live.ts             # the 10 most recent researched articles
 *   npx tsx scripts/eng276-verify-live.ts --since 2026-08-19T00:00:00Z
 *
 * READ-ONLY. It writes nothing, so it is safe to run against production as often as you like.
 */

import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

/** The reason codes the gate can record, in the words a person would use. */
const REASON_LABEL: Record<string, string> = {
  off_topic: 'not actually about the topic',
  paid_placement: 'a paid placement / paid press release',
  undated: 'undated, inside a window that needs a date',
}

interface RecencyRecord {
  window?: Record<string, unknown>
  sources?: unknown[]
  /** ENG-276's third key. ABSENT means the article predates the gate — not that it dropped nothing. */
  dropped?: Array<{ url?: string; provider?: string; reason?: string }>
}

function arg(flag: string): string | undefined {
  const i = process.argv.indexOf(flag)
  return i >= 0 ? process.argv[i + 1] : undefined
}

async function main() {
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })
  console.log(`database: ${process.env.NEXT_PUBLIC_SUPABASE_URL}\n`)

  let query = sb
    .from('news')
    .select('news_id, title, date, sources, research_recency')
    .not('research_recency', 'is', null)
    .order('date', { ascending: false })
    .limit(10)
  const since = arg('--since')
  if (since) query = query.gte('date', since)

  const { data: rows, error } = await query
  if (error) throw new Error(`read failed: ${error.message}`)
  if (!rows?.length) {
    console.log('No researched articles found at all. Nothing to check yet.')
    return
  }

  let gated = 0
  let preGate = 0
  let totalDropped = 0
  let labelled = 0

  for (const row of rows) {
    const record = (row.research_recency ?? {}) as RecencyRecord
    const sources = Array.isArray(row.sources) ? (row.sources as Array<Record<string, unknown>>) : []
    const when = String(row.date ?? '').slice(0, 16).replace('T', ' ')
    console.log(`── ${when}  ${String(row.title ?? '(untitled)').slice(0, 62)}`)

    // ABSENT vs EMPTY is the whole diagnostic. An absent `dropped` key means the article was written
    // before the gate deployed; an empty array means the gate ran and found nothing to remove. A
    // check that treated them the same would report a gate that never shipped as a gate finding
    // nothing wrong — which is exactly the reassuring-but-false answer this script exists to avoid.
    if (record.dropped === undefined) {
      preGate += 1
      console.log('   • gate: NOT PRESENT — written before the gate shipped (expected for older rows)')
    } else {
      gated += 1
      if (record.dropped.length === 0) {
        console.log('   • gate: ran, removed nothing (this is the normal, healthy case)')
      } else {
        totalDropped += record.dropped.length
        console.log(`   • gate: ran, REMOVED ${record.dropped.length}:`)
        for (const drop of record.dropped) {
          const why = REASON_LABEL[String(drop.reason)] ?? String(drop.reason)
          console.log(`       - ${why}`)
          console.log(`         ${drop.url}`)
        }
      }
    }

    const classes = sources.filter((s) => typeof s.source_class === 'string')
    if (classes.length > 0) {
      labelled += classes.length
      console.log(`   • labels: ${classes.length} source(s) marked as a press release`)
    }
    console.log(`   • cited: ${sources.length} source(s)`)
    console.log('')
  }

  console.log('─'.repeat(72))
  console.log(`articles checked:        ${rows.length}`)
  console.log(`written THROUGH the gate: ${gated}`)
  console.log(`written before the gate:  ${preGate}`)
  console.log(`junk sources removed:     ${totalDropped}`)
  console.log(`press-release labels:     ${labelled}`)
  console.log('')

  if (gated === 0) {
    console.log('VERDICT: no article has gone through the gate yet.')
    console.log('  Generate one article on production, then run this again.')
    return
  }
  console.log('VERDICT: the gate is LIVE and recording.')
  if (totalDropped === 0) {
    console.log('  It has not needed to remove anything yet. That is a good sign, not a broken gate —')
    console.log('  most topics return clean sources. Try a broad, junk-prone topic to see it fire.')
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
