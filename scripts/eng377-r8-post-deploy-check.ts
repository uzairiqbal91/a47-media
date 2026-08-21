/**
 * ENG-377 R8 — does a post-fix generation record ONLY genuine sentence-length breaches?
 *
 * ── What this is ──
 * The Definition-of-Done check the plan left owner-less, made runnable so it cannot be satisfied by
 * inference. It finds every content output generated AFTER the ENG-377 cutover on a caps-confirmed
 * workspace, and for each recorded writing-rule breach it RE-DERIVES the count from the stored body
 * with the live splitter and compares the two.
 *
 * Plan: docs/plans/2026-08-21-2333-fix-eng377-citation-marker-sentence-splitter-plan.md (R8)
 * Cutover + results: docs/analysis/2026-08-22-eng377-splitter-before-after.md
 *
 * ── Usage ──
 *   npx tsx scripts/eng377-r8-post-deploy-check.ts
 *
 * READ-ONLY: every statement below is a `select`. Safe to run against production repeatedly.
 *
 * ── Why it verifies the SPAN and not just the count ──
 * Two different sets of breaches can have the same size, and a check that compares only totals
 * passes on a body it has never actually read. This one requires that every quoted span still
 * EXISTS in the stored body and still exceeds the cap when re-measured — the lesson from
 * `docs/solutions/.../a-smoke-test-recorded-as-a-catch-is-not-a-hand-check.md`: grep the body for
 * the string the verdict quotes, rather than trusting the verdict's own summary of it.
 *
 * ── What a PASS means, precisely ──
 * Every recorded breach is real prose that is genuinely over the client's confirmed cap. It does NOT
 * mean the piece is clean, and it does not prove the absence of breaches the counter missed — a
 * false NEGATIVE is invisible to a check that reads recorded flags. The measurement in the analysis
 * doc is what bounds that direction.
 */

import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import { resolveArticleBody } from '@/lib/content/article-body'
import { stripPipelineAdditions } from '@/lib/content/gate-body-hash'
import { countWritingRuleViolations } from '@/lib/content/writing-rule-count'
import type { WritingRuleCheck } from '@/lib/content/writing-rule-flag'
import {
  WRITER_CONSTRAINT_SELECT,
  resolveWriterConstraints,
} from '@/lib/clients/lens-writer-constraints'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

/**
 * The instant the fixed splitter began serving production (KTD6).
 *
 * The DEPLOY instant, not the merge instant: merging changes nothing about what production counts
 * with. Deployment `a47-newsroom-platform-andre-ukgpe8pl3` (merge commit 7dfbfbbe) reached READY here.
 */
const CUTOVER = '2026-08-21T17:52:26Z'

interface OutputRow {
  id: string
  run_id: string | null
  client_workspace_id: string | null
  created_at: string
  content: unknown
  writing_rule_status: string | null
  writing_rule_check: WritingRuleCheck | null
}

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be in .env.local')
  }
  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  console.log('ENG-377 R8 — post-cutover writing-rule records, verified against the stored body')
  console.log(`database: ${supabaseUrl}`)
  console.log(`cutover:  ${CUTOVER} (outputs created strictly after this ran the FIXED splitter)\n`)

  const { data: rows, error } = await sb
    .from('content_outputs')
    .select('id, run_id, client_workspace_id, created_at, content, writing_rule_status, writing_rule_check')
    .gt('created_at', CUTOVER)
    .order('created_at', { ascending: true })
  if (error) throw new Error(error.message)

  const outputs = (rows ?? []) as OutputRow[]
  const counted = outputs.filter((r) => r.writing_rule_check?.capsCounted)

  console.log(`  ${outputs.length} content output(s) created since the cutover`)
  console.log(`  ${counted.length} of them had the cap count actually run (capsCounted = true)\n`)

  if (counted.length === 0) {
    // Not a pass and not a failure. Saying which matters: an absent record is ambiguous between
    // "nothing generated yet" and "the counter is broken", and only the first is true here.
    console.log('  ⏳ NOT YET ANSWERABLE — no caps-confirmed generation has run since the cutover.')
    console.log('     The counter only stamps rows on workspaces with human-confirmed caps, so this')
    console.log('     stays open until such a workspace generates. Re-run this script then.')
    console.log('\n  (Re-running is the whole check — do NOT record R8 as satisfied by inference.)')
    return
  }

  const workspaces = await sb.from('client_workspaces').select('id, name')
  const wsName = new Map(((workspaces.data ?? []) as Array<{ id: string; name: string | null }>).map((w) => [w.id, w.name ?? w.id]))

  let genuine = 0
  let phantom = 0

  for (const row of counted) {
    const check = row.writing_rule_check!
    const body = stripPipelineAdditions(resolveArticleBody(row.content)?.body ?? '')
    const label = row.client_workspace_id ? wsName.get(row.client_workspace_id) ?? row.client_workspace_id : '(no workspace)'
    console.log(`  ${row.id}  ${label}  ${row.created_at}  status=${row.writing_rule_status}`)

    // Re-derive with the LIVE instrument, from the stored body, using the row's own constraints.
    const runRes = row.run_id
      ? await sb.from('runs').select('lens_version_id').eq('id', row.run_id).maybeSingle()
      : { data: null }
    const lensId = (runRes.data as { lens_version_id: string | null } | null)?.lens_version_id ?? null
    const lensRes = lensId
      ? await sb.from('lens_versions').select(WRITER_CONSTRAINT_SELECT).eq('id', lensId).maybeSingle()
      : { data: null }
    const constraints = resolveWriterConstraints(lensRes.data).constraints
    const recount = countWritingRuleViolations(body, constraints)

    console.log(`    cap ${constraints.maxSentenceWords} words / ${constraints.maxParagraphSentences} sentences`)
    console.log(`    recorded ${check.violations.length} breach(es); live re-count on the stored body: ${recount.length}`)

    for (const v of check.violations) {
      // The two questions a recorded breach has to survive, asked separately so a pass cannot come
      // from the record agreeing with itself.
      const present = body.includes(v.text)
      const stillOver = recount.some((r) => r.rule === v.rule && r.text === v.text)
      const verdict = present && stillOver ? 'GENUINE' : present ? 'PHANTOM (span exists but is NOT over the cap now)' : 'PHANTOM (span not found in the stored body)'
      if (present && stillOver) genuine += 1
      else phantom += 1
      console.log(`      [${verdict}] ${v.rule} ${v.measured}/${v.limit}`)
      console.log(`         "${v.text.replace(/\s+/g, ' ').slice(0, 180)}"`)
    }
    console.log('')
  }

  console.log(`  TOTAL: ${genuine} genuine, ${phantom} phantom`)
  console.log(phantom === 0
    ? '  ✅ R8 SATISFIED — every recorded breach since the cutover is real prose over the client\'s cap.'
    : '  ❌ R8 FAILED — a recorded breach does not survive re-measurement. Investigate before trusting the counter.')
  console.log('\n  Note: this reads RECORDED flags, so it cannot see a breach the counter missed.')
  console.log('  That direction is bounded by docs/analysis/2026-08-22-eng377-splitter-before-after.md.')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
