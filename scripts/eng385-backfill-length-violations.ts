/**
 * ENG-385 — backfill the stored length measure onto the rows whose verdict column it decided.
 *
 * ── What this repairs ──
 * Between 2026-08-17 (when §15 shipped) and 2026-08-22 (when ENG-385 landed), `verdictFrom`
 * resolved `violated` on a word-band breach alone and the breach was never written into
 * `guideline_check` — so nine rows read `violated` in the column over a record whose only stored
 * outcome said `compliant` with zero violations. The column is CORRECT on every one of them; the
 * record is missing the input it was decided on. This script writes that input —
 * `guideline_check.lengthViolations` — onto exactly those rows, and nothing else.
 *
 * ── Why the recomputed number can be trusted ──
 * The count is re-derived, and three guards keep the re-derivation honest:
 *
 *   1. BAND: resolved from the run's OWN `lens_version_id`, never the workspace's current lens —
 *      a moved band would answer about a different version's numbers.
 *   2. BODY: `guidelineBodyHash(id, stored body)` must equal the row's stamped
 *      `guideline_verdict_body_hash`. A match proves the stored prose IS the judged prose (the
 *      normaliser excises exactly what the pipeline adds after judging); a mismatch means the body
 *      changed since the verdict, and a count about different text is not backfilled.
 *   3. REPRODUCTION: after the patch, `verdictImpliedByRecord(record)` must equal the stored
 *      column. A row the patch cannot make self-consistent is left alone and printed loudly —
 *      an inexplicable row must stay visibly inexplicable, never cosmetically repaired.
 *
 * Any guard failing SKIPS the row with the reason printed. Skipping is a finding, not an error.
 *
 * ── Usage ──
 *   npx tsx scripts/eng385-backfill-length-violations.ts            # dry run: print, write nothing
 *   npx tsx scripts/eng385-backfill-length-violations.ts --apply    # write the patches
 *
 * Writes ONLY `guideline_check`, only on rows that fail the census, only adding the
 * `lengthViolations` key — never touching `guideline_verdict`, the body hash, or `final`. The
 * server-managed trigger exempts the service role this runs as.
 */

import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import {
  WRITER_CONSTRAINT_SELECT,
  resolveWriterConstraints,
} from '@/lib/clients/lens-writer-constraints'
import { resolveArticleBody } from '@/lib/content/article-body'
import { validateArticleLength } from '@/lib/content/article-requirements'
import { guidelineBodyHash, stripPipelineAdditions } from '@/lib/content/gate-body-hash'
import { verdictImpliedByRecord } from '@/lib/content/guideline-check-pass'
import type { GuidelineCheckRecord } from '@/lib/content/guideline-verdict'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

const APPLY = process.argv.includes('--apply')

interface OutputRow {
  id: string
  created_at: string
  run_id: string | null
  client_workspace_id: string | null
  guideline_verdict: string | null
  guideline_verdict_body_hash: string | null
  guideline_check: GuidelineCheckRecord | null
  content: unknown
}

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be in .env.local')
  }
  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  // Every verdict-bearing row. The fleet's verdict-bearing set is tens of rows, not thousands, so
  // a single 1000-row page is a comfortable ceiling — asserted rather than assumed below.
  const { data, error } = await sb
    .from('content_outputs')
    .select('id, created_at, run_id, client_workspace_id, guideline_verdict, guideline_verdict_body_hash, guideline_check, content')
    .not('guideline_verdict', 'is', null)
    .order('created_at', { ascending: true })
    .limit(1000)
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as OutputRow[]
  if (rows.length === 1000) throw new Error('page cap hit — add paging before trusting this census')

  const workspaces = await sb.from('client_workspaces').select('id, name')
  if (workspaces.error) throw new Error(workspaces.error.message)
  const wsName = new Map((workspaces.data ?? []).map((w) => [w.id as string, w.name as string]))

  // ── The census: rows whose stored record cannot reproduce their own column ──
  const decoupled = rows.filter(
    (r) =>
      r.guideline_check !== null &&
      verdictImpliedByRecord(r.guideline_check) !== r.guideline_verdict,
  )
  console.log(`verdict-bearing rows          ${rows.length}`)
  console.log(`record disagrees with column  ${decoupled.length}\n`)

  // ── Band per row, from the run's OWN lens version ──
  const runIds = [...new Set(decoupled.map((r) => r.run_id).filter((id): id is string => Boolean(id)))]
  const { data: runData, error: runErr } = await sb
    .from('runs')
    .select('id, lens_version_id')
    .in('id', runIds)
  if (runErr) throw new Error(runErr.message)
  const runById = new Map(
    ((runData ?? []) as Array<{ id: string; lens_version_id: string | null }>).map((r) => [r.id, r]),
  )
  const versionIds = [
    ...new Set(
      [...runById.values()].map((r) => r.lens_version_id).filter((id): id is string => Boolean(id)),
    ),
  ]
  const { data: versionData, error: versionErr } = await sb
    .from('lens_versions')
    .select(WRITER_CONSTRAINT_SELECT)
    .in('id', versionIds)
  if (versionErr) throw new Error(versionErr.message)
  // Runtime-built select string, so supabase-js refuses the direct cast — same hop as the ENG-313
  // scripts.
  const versionById = new Map(
    ((versionData ?? []) as unknown as Array<Record<string, unknown>>).map((v) => [v.id as string, v]),
  )

  let patched = 0
  let skipped = 0
  for (const row of decoupled) {
    const label = `${row.id.slice(0, 8)}  ${wsName.get(row.client_workspace_id ?? '') ?? '(self-serve)'}  ${row.created_at}`
    const skip = (reason: string) => {
      skipped += 1
      console.log(`SKIP   ${label}\n       ${reason}`)
    }

    const record = row.guideline_check!
    if (record.lengthViolations !== undefined) {
      skip('record already carries a length measure — never overwritten')
      continue
    }
    const versionId = row.run_id ? (runById.get(row.run_id)?.lens_version_id ?? null) : null
    const version = versionId ? versionById.get(versionId) : undefined
    const band = version ? resolveWriterConstraints(version).articleLength : null
    if (!band) {
      skip('no confirmed band on the run’s own lens version — the block cannot be explained from stored data')
      continue
    }
    const body = resolveArticleBody(row.content)?.body
    if (!body) {
      skip('no resolvable article body on the row')
      continue
    }
    if (guidelineBodyHash(row.id, body) !== row.guideline_verdict_body_hash) {
      skip('body hash mismatch — the text changed since the verdict, so a count about it would describe different prose')
      continue
    }
    // The judged prose is the stored body minus exactly what the pipeline adds after judging.
    const violations = validateArticleLength(stripPipelineAdditions(body), band)
    if (violations.length === 0) {
      skip(`recount is INSIDE the band ${band.min ?? '—'}–${band.max ?? '—'} — this row is not a word-band block; leave it visibly unexplained`)
      continue
    }
    const patchedRecord: GuidelineCheckRecord = { ...record, lengthViolations: violations }
    if (verdictImpliedByRecord(patchedRecord) !== row.guideline_verdict) {
      skip('patched record still cannot reproduce the column — not a length decoupling')
      continue
    }

    const v = violations[0]!
    const detail = v.code === 'article_words_over' ? `${v.actual} words over cap ${v.max}` : `${v.actual} words under floor ${v.min}`
    if (APPLY) {
      const { error: updateErr } = await sb
        .from('content_outputs')
        .update({ guideline_check: patchedRecord })
        .eq('id', row.id)
      if (updateErr) throw new Error(`update ${row.id}: ${updateErr.message}`)
      patched += 1
      console.log(`PATCH  ${label}\n       band ${band.min ?? '—'}–${band.max ?? '—'}  →  ${detail}`)
    } else {
      console.log(`WOULD  ${label}\n       band ${band.min ?? '—'}–${band.max ?? '—'}  →  ${detail}`)
    }
  }

  console.log(`\n${APPLY ? 'patched' : 'would patch'} ${APPLY ? patched : decoupled.length - skipped}, skipped ${skipped}`)

  if (APPLY) {
    // ── Re-census, from the database, not from memory ──
    const after = await sb
      .from('content_outputs')
      .select('id, guideline_verdict, guideline_check')
      .not('guideline_verdict', 'is', null)
      .limit(1000)
    if (after.error) throw new Error(after.error.message)
    const stillDecoupled = ((after.data ?? []) as OutputRow[]).filter(
      (r) =>
        r.guideline_check !== null &&
        verdictImpliedByRecord(r.guideline_check) !== r.guideline_verdict,
    )
    console.log(`re-census: records disagreeing with their column  ${stillDecoupled.length}`)
    for (const r of stillDecoupled) console.log(`  still decoupled: ${r.id}`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
