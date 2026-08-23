/**
 * ENG-371 U5 — how many EXISTING articles breach the writing rules their client confirmed.
 *
 * ── What this is ──
 * A READ-ONLY measurement. It re-counts every current content output against the caps its
 * generating lens version carried and the §9 source minimum its workspace confirmed, sorts each row
 * into exactly ONE bucket, and prints the per-workspace breach rates ENG-327 asks for. It stamps
 * nothing: no row is given a `writing_rule_status`, and the forward-only decision (KD3) is why —
 * flagging already-published pieces would surface a badge on work nobody can act on any more.
 *
 * Plan: docs/plans/2026-08-21-1537-fix-eng371-requirements-check-never-runs-plan.md (U5, KTD7)
 *
 * ── Usage ──
 *   npx tsx scripts/eng371-writing-rule-breach-report.ts
 *
 * READ-ONLY: every statement below is a `select`. Safe to run against production repeatedly.
 *
 * ── The two things this report cannot recover, both printed with the table ──
 *  1. `recordConfirmedConstraints` UPDATEs the lens version in place instead of creating a new one.
 *     A row created BEFORE its version's `writer_constraints_confirmed_at` is therefore bucketed
 *     `unconfirmed-at-generation` and never counted — but a row created AFTER it is counted against
 *     the version's values AS THEY STAND TODAY. If a cap was re-confirmed tighter in place, the old
 *     rows are judged by the new number and nothing on disk holds the old one.
 *  2. The §9 minimum has no per-row history at all. Its rate is current-rules-only.
 */

import { readFileSync } from 'node:fs'

import { createClient } from '@supabase/supabase-js'

import { readFormatIntent } from '@/lib/content/format-intent'
import { resolveArticleBody } from '@/lib/content/article-body'
import { normalizeSources } from '@/lib/content/sources'
import { stripPipelineAdditions } from '@/lib/content/gate-body-hash'
import { countIndependentSources } from '@/lib/content/writing-rule-count'
import { confirmedSourceMinimumFromPayload } from '@/lib/brand/guideline-source-minimum'
import {
  BUCKET_PREDICATE,
  WRITING_RULE_BUCKETS,
  WRITING_RULE_NAMES,
  assertBucketSum,
  classifyWritingRuleRow,
  type WritingRuleBucket,
  type WritingRuleName,
} from '@/lib/content/writing-rule-report'
import {
  WRITER_CONSTRAINT_SELECT,
  resolveWriterConstraints,
} from '@/lib/clients/lens-writer-constraints'

for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
  const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
  if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^["']|["']$/g, '')
}

/**
 * The window, pinned so a re-run reproduces the same table.
 *
 * There is no ship-date straddle to worry about here — the counter does not exist on any of these
 * rows, so the whole population is "pre-ship" by construction and the denominator cannot drift
 * under the feature. The end instant is pinned anyway: a table that cannot be reproduced is not
 * evidence, and the predicate is printed with the result for the same reason.
 */
const WINDOW_END = '2026-08-21T00:00:00Z'

interface OutputRow {
  id: string
  run_id: string | null
  client_workspace_id: string | null
  created_at: string
  content: unknown
  sources: unknown
}

interface RunRow {
  id: string
  lens_version_id: string | null
  metadata: unknown
  format_specs: { spec_name: string | null; format: string | null } | null
}

function rule(title: string) {
  console.log(`\n${'─'.repeat(96)}\n${title}\n${'─'.repeat(96)}`)
}

function pct(n: number, d: number): string {
  return d === 0 ? 'n/a (empty denominator)' : `${((n / d) * 100).toFixed(1)}%`
}

async function main() {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!supabaseUrl || !serviceKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be in .env.local')
  }
  const sb = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false } })

  /** PostgREST caps a page at 1000 rows; every read below pages through it. */
  async function page<T>(
    build: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>,
  ): Promise<T[]> {
    const rows: T[] = []
    for (let from = 0; ; from += 1000) {
      const { data, error } = await build(from, from + 999)
      if (error) throw new Error(error.message)
      const batch = (data ?? []) as T[]
      rows.push(...batch)
      if (batch.length < 1000) return rows
    }
  }

  console.log('ENG-371 — writing-rule breach rates over EXISTING articles (READ-ONLY)')
  console.log(`database: ${supabaseUrl}`)
  console.log(`population: content_outputs where is_current = true and created_at <= ${WINDOW_END}`)

  const outputs = await page<OutputRow>((from, to) =>
    sb
      .from('content_outputs')
      .select('id, run_id, client_workspace_id, created_at, content, sources')
      .eq('is_current', true)
      .lte('created_at', WINDOW_END)
      .range(from, to),
  )

  const runs = await page<RunRow>((from, to) =>
    sb
      .from('runs')
      .select('id, lens_version_id, metadata, format_specs(spec_name, format)')
      .range(from, to),
  )
  const runById = new Map(runs.map((row) => [row.id, row]))

  const lensVersions = await page<Record<string, unknown>>((from, to) =>
    sb.from('lens_versions').select(WRITER_CONSTRAINT_SELECT).range(from, to),
  )
  const lensById = new Map(lensVersions.map((row) => [row.id as string, row]))

  // ─── The §9 minimum, per workspace, CURRENT rules only (KTD7) ───
  const guidelines = await page<{ id: string; client_workspace_id: string | null }>((from, to) =>
    sb.from('editorial_guidelines').select('id, client_workspace_id').is('archived_at', null).range(from, to),
  )
  const versions = await page<{ editorial_guideline_id: string; json_payload: unknown }>((from, to) =>
    sb
      .from('editorial_guideline_versions')
      .select('editorial_guideline_id, json_payload')
      .eq('is_current', true)
      .eq('is_approved', true)
      .is('archived_at', null)
      .range(from, to),
  )
  const payloadByGuideline = new Map(versions.map((row) => [row.editorial_guideline_id, row.json_payload]))
  const sourceMinimumByWorkspace = new Map<string, number>()
  for (const guideline of guidelines) {
    if (!guideline.client_workspace_id) continue
    const minimum = confirmedSourceMinimumFromPayload(payloadByGuideline.get(guideline.id))
    if (minimum !== null) sourceMinimumByWorkspace.set(guideline.client_workspace_id, minimum)
  }

  const workspaces = await page<{ id: string; name: string | null }>((from, to) =>
    sb.from('client_workspaces').select('id, name').range(from, to),
  )
  const workspaceName = new Map(workspaces.map((row) => [row.id, row.name ?? row.id]))
  const wsLabel = (id: string | null) => (id ? workspaceName.get(id) ?? id : '(no workspace — self-serve)')

  // ─── Classify ───────────────────────────────────────────────────────────────────────────────
  interface Classified {
    row: OutputRow
    bucket: WritingRuleBucket
    rulesInForce: WritingRuleName[]
    rulesBreached: WritingRuleName[]
    sample: string | null
  }
  const classified: Classified[] = outputs.map((row) => {
    const run = row.run_id ? runById.get(row.run_id) : undefined
    const intent = readFormatIntent(run?.metadata)
    const modality = intent?.modality
    // The pipeline's own expression (`pipeline.ts` — `const isTextFormat = m ? …`), re-derived.
    const isText = modality
      ? modality === 'text'
      : (run?.format_specs?.format || '').toLowerCase() === 'text'

    const lensRow = run?.lens_version_id ? lensById.get(run.lens_version_id) : undefined
    const boundVersion = lensRow
      ? (() => {
        const resolved = resolveWriterConstraints(lensRow)
        return {
          constraints: resolved.constraints,
          provenance: resolved.provenance,
          confirmedAt: (lensRow.writer_constraints_confirmed_at as string | null) ?? null,
        }
      })()
      : null

    const resolvedBody = resolveArticleBody(row.content)?.body ?? null
    const classification = classifyWritingRuleRow({
      isText,
      // The SAME two excisions the live counter never sees: the canonical footnote is appended
      // after the count, and the images are inlined after the insert.
      body: resolvedBody === null ? null : stripPipelineAdditions(resolvedBody),
      createdAt: row.created_at,
      boundVersion,
      sourceMinimum: row.client_workspace_id
        ? sourceMinimumByWorkspace.get(row.client_workspace_id) ?? null
        : null,
      sourceCount: countIndependentSources(normalizeSources(row.sources)),
    })
    return {
      row,
      bucket: classification.bucket,
      rulesInForce: classification.rulesInForce,
      rulesBreached: classification.rulesBreached,
      sample: classification.violations[0]?.text ?? null,
    }
  })

  // ─── 1 · Buckets, exclusive, summing to the whole ───────────────────────────────────────────
  rule('1 · EVERY ROW IN EXACTLY ONE BUCKET')
  const counts = new Map<WritingRuleBucket, number>()
  for (const item of classified) counts.set(item.bucket, (counts.get(item.bucket) ?? 0) + 1)
  for (const bucket of WRITING_RULE_BUCKETS) {
    const count = counts.get(bucket) ?? 0
    console.log(`  ${String(count).padStart(5)}  ${bucket.padEnd(28)} ${BUCKET_PREDICATE[bucket]}`)
  }
  // Throws rather than warns: parts that do not add to the whole mean rows were silently dropped,
  // and a silent drop looks exactly like a rule that never fires.
  assertBucketSum(counts, classified.length)
  console.log(`\n  sum asserted: ${classified.length} rows examined, ${classified.length} bucketed.`)

  // ─── 2 · The rates, with BOTH populations named ─────────────────────────────────────────────
  rule('2 · BREACH RATES — numerator and denominator named on every line (ENG-327)')

  const measured = classified.filter((item) => item.rulesInForce.length > 0)
  const breached = measured.filter((item) => item.rulesBreached.length > 0)
  console.log(`  MEASURED POPULATION  ${measured.length}/${classified.length} = ${pct(measured.length, classified.length)}`)
  console.log('    numerator:   current outputs with at least one confirmed rule in force at generation')
  console.log('    denominator: EVERY current output — every format, every workspace, all time to the window end')

  console.log(`\n  OVERALL BREACH RATE  ${breached.length}/${measured.length} = ${pct(breached.length, measured.length)}`)
  console.log('    numerator:   measured rows breaching at least one rule in force for them')
  console.log('    denominator: the measured population above — NOT every output')

  console.log('\n  per rule, over the rows that rule was actually in force for:')
  for (const name of WRITING_RULE_NAMES) {
    const inForce = classified.filter((item) => item.rulesInForce.includes(name))
    const hits = inForce.filter((item) => item.rulesBreached.includes(name))
    console.log(
      `    ${name.padEnd(18)} ${String(hits.length).padStart(5)}/${String(inForce.length).padEnd(5)} = ${pct(hits.length, inForce.length)}`,
    )
  }
  console.log(
    '\n  (a multi-rule row counts in EVERY rule numerator above and in exactly ONE bucket in §1 —'
    + '\n   the two tables answer different questions and are not expected to add up to each other.)',
  )

  // ─── 3 · Per workspace ──────────────────────────────────────────────────────────────────────
  rule('3 · PER WORKSPACE — which client is held to what, and how often it is missed')
  const byWorkspace = new Map<string, Classified[]>()
  for (const item of classified) {
    const key = wsLabel(item.row.client_workspace_id)
    byWorkspace.set(key, [...(byWorkspace.get(key) ?? []), item])
  }
  const rows = [...byWorkspace.entries()]
    .map(([label, items]) => {
      const measuredHere = items.filter((item) => item.rulesInForce.length > 0)
      const breachedHere = measuredHere.filter((item) => item.rulesBreached.length > 0)
      return { label, total: items.length, measured: measuredHere, breached: breachedHere }
    })
    .sort((a, b) => b.measured.length - a.measured.length || b.total - a.total)
  console.log('  workspace                            all   measured   breached   rate')
  for (const entry of rows) {
    console.log(
      `  ${entry.label.slice(0, 34).padEnd(34)} ${String(entry.total).padStart(5)}`
      + `   ${String(entry.measured.length).padStart(8)}`
      + `   ${String(entry.breached.length).padStart(8)}`
      + `   ${pct(entry.breached.length, entry.measured.length)}`,
    )
  }

  // ─── 4 · What the numbers cannot say ────────────────────────────────────────────────────────
  rule('4 · LIMITS — stated with the table, not underneath it')
  console.log(
    '  * Confirmations PATCH the lens version in place. Rows created after a version\'s\n'
    + '    writer_constraints_confirmed_at are counted against that version\'s values AS THEY STAND\n'
    + '    TODAY; a cap re-confirmed tighter in place is unrecoverable from the data.',
  )
  console.log(
    '  * The §9 source minimum has NO per-row history. Its rate above is current-rules-only:\n'
    + `    ${sourceMinimumByWorkspace.size} workspace(s) carry a human-confirmed minimum today, and every one of their\n`
    + '    rows is judged by it regardless of when it was written.',
  )
  console.log(
    '  * `unbindable` rows are not "clean" — they are rows whose generating lens version cannot be\n'
    + '    recovered, so no rule can be attributed to them at all.',
  )
  console.log(
    '  * Nothing here says whether the live enforcement loop repaired a breach before it saved:\n'
    + '    it records into runs.metadata, not onto the row. These are the breaches that SURVIVED.',
  )

  const example = classified.find((item) => item.sample)
  if (example) {
    console.log(
      `\n  one breaching sentence, verbatim (content_outputs.${example.row.id}):\n    "${example.sample!.slice(0, 220)}"`,
    )
  }

  rule('DONE — read-only. Nothing was written.')
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
