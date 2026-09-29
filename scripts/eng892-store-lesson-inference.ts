/**
 * ENG-892 — store, ONCE, what the app infers for lessons written before ENG-892.
 *
 * A pre-ENG-892 row has no `targets` and a NULL `check_spec`. The lesson loader infers both in memory
 * on every read (it never writes on a read path); this script runs the SAME inference
 * (`src/lib/learning/lessons.ts`) once and stores the answer, so every later read uses the stored
 * value and an explicit answer is never re-inferred over.
 *
 * Only rows whose `check_spec` IS NULL or whose `targets` are empty are touched, each written only
 * while it still looks that way, so a second run changes nothing.
 *
 * Run AFTER supabase/migrations/20260929_01_rejection_lessons.sql, against one database at a time:
 *   npx tsx scripts/eng892-store-lesson-inference.ts            # DRY by default: prints, writes nothing
 *   npx tsx scripts/eng892-store-lesson-inference.ts --apply    # writes
 */

import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import { readLessonRow } from '@/lib/learning/lessons'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const PAGE = 1000

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply')
  const sb = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, {
    auth: { persistSession: false },
  })

  const rows: Array<Record<string, unknown>> = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await sb
      .from('workspace_learning_rules')
      .select('id, client_workspace_id, rule_text, failure_signature, targets, check_spec, status')
      .or('check_spec.is.null,targets.eq.{}')
      .order('id', { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) throw new Error(`read failed: ${error.message}`)
    rows.push(...((data ?? []) as Array<Record<string, unknown>>))
    if (!data || data.length < PAGE) break
  }

  let written = 0
  for (const row of rows) {
    const read = readLessonRow(row)
    if (!read || !read.inferred) continue
    const { lesson } = read
    console.log(`${String(row.status).padEnd(9)} ${lesson.id}  targets=${lesson.targets.join(',')}  bans=${
      lesson.bans.map((ban) => `${ban.pattern}@${ban.field}`).join(',') || 'none'}  "${lesson.text.slice(0, 80)}"`)
    if (!apply) continue
    const guard = row.check_spec === null ? 'check_spec.is.null' : 'targets.eq.{}'
    const { error } = await sb
      .from('workspace_learning_rules')
      .update({ targets: lesson.targets, check_spec: { bans: lesson.bans } })
      .eq('id', lesson.id)
      .or(guard)
    if (error) console.error(`  write failed for ${lesson.id}: ${error.message}`)
    else written += 1
  }

  console.log(`\n${rows.length} row(s) without a stored inference.`)
  console.log(apply ? `${written} written.` : 'DRY RUN — nothing written. Re-run with --apply to write.')
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
