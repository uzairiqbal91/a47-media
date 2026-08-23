/**
 * Retire the length-only BLOCKS left by the pre-2026-08-22 policy.
 *
 * ── The decision this carries out ──
 * A word-band miss WARNS; it does not refuse (see `verdictFrom` in
 * `src/lib/content/guideline-check-pass.ts`). Nine rows were written while the opposite was true
 * and still read `violated` on a piece the judge itself passed. Left alone they would keep painting
 * an "Awaiting clearance" pill on five production pieces, keep filling the
 * `awaiting_guideline_clearance` queue, and — the reason this cannot wait — keep counting as blocks
 * in the numerator ENG-313's 2026-08-24 enforcement re-check reads.
 *
 * Each row's verdict becomes `guideline_check.final.outcome`: the judge's OWN answer, already on
 * the row. Nothing is invented and nothing is re-judged.
 *
 * ── What is deliberately NOT touched ──
 *   guideline_check              the record stands, `lengthViolations` included — the warning's data
 *   guideline_verdict_body_hash  the verdict still describes the same body; the binding is unchanged
 *   the article body             never
 *
 * ── Guards (a row failing any of them is SKIPPED and printed, never quietly fixed) ──
 *   1. the column must be exactly `violated` — `stale_after_violation` means the body was edited
 *      after the block and is a different question, so it is refused here rather than guessed at;
 *   2. the record must carry a length miss — otherwise this is not a length block;
 *   3. the record's own judge outcome must be non-`violated` — a piece blocked on PROSE keeps its
 *      block, whether or not it also ran long;
 *   4. after the patch `verdictImpliedByRecord` must equal the new column — the ENG-385 invariant,
 *      re-checked per row rather than assumed.
 *
 * ── Usage ──
 *   npx tsx scripts/eng385-retire-length-blocks.ts            # dry run: print, write nothing
 *   npx tsx scripts/eng385-retire-length-blocks.ts --apply    # write
 */

import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import { verdictImpliedByRecord } from '@/lib/content/guideline-check-pass'
import { describeArticleLengthViolation, type GuidelineCheckRecord } from '@/lib/content/guideline-verdict'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const APPLY = process.argv.includes('--apply')

interface OutputRow {
  id: string
  created_at: string
  client_workspace_id: string | null
  guideline_verdict: string | null
  guideline_check: GuidelineCheckRecord | null
}

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be in .env.local')
  }
  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  const { data, error } = await sb
    .from('content_outputs')
    .select('id, created_at, client_workspace_id, guideline_verdict, guideline_check')
    .not('guideline_verdict', 'is', null)
    .order('created_at', { ascending: true })
    .limit(1000)
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as OutputRow[]
  if (rows.length === 1000) throw new Error('page cap hit — add paging before trusting this census')

  const workspaces = await sb.from('client_workspaces').select('id, name')
  if (workspaces.error) throw new Error(workspaces.error.message)
  const wsName = new Map((workspaces.data ?? []).map((w) => [w.id as string, w.name as string]))

  const candidates = rows.filter(
    (r) => r.guideline_check !== null && verdictImpliedByRecord(r.guideline_check) !== r.guideline_verdict,
  )
  console.log(`verdict-bearing rows                       ${rows.length}`)
  console.log(`column disagrees with record under WARN    ${candidates.length}\n`)

  let patched = 0
  let skipped = 0
  for (const row of candidates) {
    const record = row.guideline_check!
    const label = `${row.id.slice(0, 8)}  ${wsName.get(row.client_workspace_id ?? '') ?? '(self-serve)'}  ${row.created_at}`
    const skip = (reason: string) => {
      skipped += 1
      console.log(`SKIP   ${label}\n       ${reason}`)
    }

    if (row.guideline_verdict !== 'violated') {
      skip(`column is \`${row.guideline_verdict}\`, not \`violated\` — out of scope, decide it by hand`)
      continue
    }
    const lengths = record.lengthViolations ?? []
    if (lengths.length === 0) {
      skip('record carries no length miss — this is not a length block')
      continue
    }
    if (record.final.outcome === 'violated') {
      skip('the judge itself found a prose violation — the block stands on its own merits')
      continue
    }

    const next = record.final.outcome
    if (verdictImpliedByRecord(record) !== next) {
      skip(`the record implies \`${verdictImpliedByRecord(record)}\`, not \`${next}\` — refusing to guess`)
      continue
    }

    const missed = lengths.map((lv) => describeArticleLengthViolation(lv).redLine).join('; ')
    if (APPLY) {
      const { error: updateErr } = await sb
        .from('content_outputs')
        .update({ guideline_verdict: next })
        .eq('id', row.id)
      if (updateErr) throw new Error(`update ${row.id}: ${updateErr.message}`)
      patched += 1
      console.log(`PATCH  ${label}\n       violated → ${next}   (still warned: ${missed})`)
    } else {
      console.log(`WOULD  ${label}\n       violated → ${next}   (still warned: ${missed})`)
    }
  }

  console.log(`\n${APPLY ? 'patched' : 'would patch'} ${APPLY ? patched : candidates.length - skipped}, skipped ${skipped}`)

  if (APPLY) {
    const after = await sb
      .from('content_outputs')
      .select('id, guideline_verdict, guideline_check')
      .not('guideline_verdict', 'is', null)
      .limit(1000)
    if (after.error) throw new Error(after.error.message)
    const rowsAfter = (after.data ?? []) as OutputRow[]
    const stillDecoupled = rowsAfter.filter(
      (r) => r.guideline_check !== null && verdictImpliedByRecord(r.guideline_check) !== r.guideline_verdict,
    )
    const stillWarned = rowsAfter.filter((r) => (r.guideline_check?.lengthViolations ?? []).length > 0)
    console.log(`re-census: columns disagreeing with their record  ${stillDecoupled.length}`)
    for (const r of stillDecoupled) console.log(`  still decoupled: ${r.id}`)
    // The warning must SURVIVE the retirement — that is the whole difference between "warn" and
    // "silently stop caring".
    console.log(`re-census: rows still carrying a length warning   ${stillWarned.length}`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
