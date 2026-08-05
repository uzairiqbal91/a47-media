/**
 * Backfill: regenerate sample → qa → master lenses for every client workspace
 * to match the May 2026 prompt structure (evidence-anchored sample bullets,
 * Additional Context section on qa+master, no Metadata table on master).
 *
 * Reuses the exact business-logic functions the API routes call —
 * generateSampleLensForClient / generateQaLensForClient /
 * generateMasterLensForClient — so the regenerated lenses go through the same
 * validator, CAS, and version-bump path as a live AM-triggered run.
 *
 * Definitive policy (decided by user 2026-05-13): if the workspace's current
 * master lens is Definitive at the start of the run, the regenerated master
 * is auto-promoted to Definitive via `promote_master_to_definitive` so the
 * /v1/clients/[w]/master-lens.md contract stays live without manual review.
 *
 * Usage:
 *   BACKFILL_USER_ID=<staff-user-uuid> npx tsx scripts/backfill-house-lens-prompts.ts
 *   BACKFILL_USER_ID=<...> WORKSPACE_ID=<one-uuid> npx tsx scripts/backfill-house-lens-prompts.ts
 *
 * Required env vars:
 *   NEXT_PUBLIC_SUPABASE_URL
 *   SUPABASE_SERVICE_ROLE_KEY
 *   OPENROUTER_API_KEY
 *   BACKFILL_USER_ID — staff user UUID to attribute audit rows to
 *
 * Optional env vars:
 *   WORKSPACE_ID — restrict the backfill to a single workspace (smoke test)
 *   SKIP_WORKSPACE_IDS — comma-separated workspace UUIDs to exclude (e.g.
 *                  already-regenerated workspaces from a prior smoke test)
 *   DRY_RUN=1    — read-only audit pass; lists what WOULD be regenerated
 *                  without making AI calls or DB writes
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { config } from 'dotenv'
import { generateSampleLensForClient } from '../src/lib/clients/sample-lens-generator'
import { generateQaLensForClient } from '../src/lib/clients/qa-lens-generator'
import { generateMasterLensForClient } from '../src/lib/clients/master-lens-generator'
import { markMasterDefinitive } from '../src/lib/clients/master-lens-definitive'

config({ path: '.env.local' })

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL
const SUPABASE_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY
const BACKFILL_USER_ID = process.env.BACKFILL_USER_ID
const ONLY_WORKSPACE_ID = process.env.WORKSPACE_ID || null
const SKIP_WORKSPACE_IDS = new Set(
  (process.env.SKIP_WORKSPACE_IDS ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(s => s.length > 0)
)
const DRY_RUN = process.env.DRY_RUN === '1'

if (!SUPABASE_URL || !SUPABASE_SERVICE_KEY || !OPENROUTER_API_KEY) {
  console.error(
    'Missing required env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, OPENROUTER_API_KEY'
  )
  process.exit(1)
}
if (!BACKFILL_USER_ID) {
  console.error(
    'Missing BACKFILL_USER_ID — set to the staff user UUID that audit rows should be attributed to.'
  )
  process.exit(1)
}

const supabase: SupabaseClient = createClient(
  SUPABASE_URL,
  SUPABASE_SERVICE_KEY
)

interface WorkspaceRow {
  id: string
  name: string
  am_user_id: string | null
  editorial_owner_name: string | null
  interview_date: string | null
  primary_beats: string[] | null
  next_refresh_due: string | null
  sample_inputs: unknown
}

interface Counters {
  workspacesSeen: number
  sampleOk: number
  sampleSkipped: number
  sampleFailed: number
  qaOk: number
  qaSkipped: number
  qaFailed: number
  masterOk: number
  masterSkipped: number
  masterFailed: number
  definitiveCarried: number
  definitiveCarryFailed: number
  /** Promotion succeeded but the workspace did not go live (U9a). A DIFFERENT failure. */
  unlockFailed: number
}

async function main() {
  console.log(
    `[backfill] mode=${DRY_RUN ? 'DRY_RUN' : 'EXECUTE'} ` +
      `user=${BACKFILL_USER_ID} ` +
      `target=${ONLY_WORKSPACE_ID ?? 'ALL'}`
  )

  const { data: workspaceRows, error } = await listWorkspaces()
  if (error) {
    console.error('[backfill] failed to list workspaces:', error.message)
    process.exit(1)
  }
  if (!workspaceRows || workspaceRows.length === 0) {
    console.log('[backfill] no workspaces matched the filter — nothing to do.')
    return
  }
  console.log(`[backfill] processing ${workspaceRows.length} workspaces`)

  const counters: Counters = {
    workspacesSeen: 0,
    sampleOk: 0,
    sampleSkipped: 0,
    sampleFailed: 0,
    qaOk: 0,
    qaSkipped: 0,
    qaFailed: 0,
    masterOk: 0,
    masterSkipped: 0,
    masterFailed: 0,
    definitiveCarried: 0,
    definitiveCarryFailed: 0,
    unlockFailed: 0,
  }

  for (const ws of workspaceRows) {
    if (SKIP_WORKSPACE_IDS.has(ws.id)) {
      console.log(`\n─── ${ws.name} (${ws.id}) — SKIPPED via SKIP_WORKSPACE_IDS`)
      continue
    }
    counters.workspacesSeen++
    console.log(`\n─── ${ws.name} (${ws.id}) ───`)
    try {
      await processWorkspace(ws, counters)
    } catch (err) {
      console.error(
        `  [fatal] uncaught error for workspace ${ws.id}: ${(err as Error).message}`
      )
    }
  }

  console.log('\n=========================== summary ===========================')
  console.log(`Workspaces seen:           ${counters.workspacesSeen}`)
  console.log(
    `Sample:   ok=${counters.sampleOk}   skipped=${counters.sampleSkipped}   failed=${counters.sampleFailed}`
  )
  console.log(
    `Q&A:      ok=${counters.qaOk}      skipped=${counters.qaSkipped}      failed=${counters.qaFailed}`
  )
  console.log(
    `Master:   ok=${counters.masterOk}   skipped=${counters.masterSkipped}   failed=${counters.masterFailed}`
  )
  console.log(
    `Definitive carry-forward: ok=${counters.definitiveCarried}   failed=${counters.definitiveCarryFailed}`
  )
  console.log(
    `Workspace go-live:        failed=${counters.unlockFailed}  (promoted, but still locked — see ops_alerts)`
  )
}

async function listWorkspaces(): Promise<{
  data: WorkspaceRow[] | null
  error: { message: string } | null
}> {
  let query = supabase
    .from('client_workspaces')
    .select(
      'id, name, am_user_id, editorial_owner_name, interview_date, primary_beats, next_refresh_due, sample_inputs'
    )
    .is('archived_at', null)
    .order('created_at', { ascending: true })
  if (ONLY_WORKSPACE_ID) {
    query = query.eq('id', ONLY_WORKSPACE_ID)
  }
  const { data, error } = await query
  return {
    data: (data as WorkspaceRow[] | null) ?? null,
    error: error ? { message: error.message } : null,
  }
}

async function processWorkspace(ws: WorkspaceRow, counters: Counters) {
  // ─── Snapshot prior Definitive state BEFORE regenerating ───
  // The is_definitive flag lives on the lens_versions COLUMN (set atomically
  // by `promote_master_to_definitive`). The json_payload field of the same
  // name is informational only — the generator always sets it to `false`,
  // and the promotion RPC doesn't update it. Always read the column.
  const { data: priorMasterRow } = await supabase
    .from('lens_versions')
    .select('is_definitive, lens_id, lenses!inner(client_workspace_id, archived_at)')
    .eq('lens_type', 'master')
    .eq('is_current', true)
    .eq('lenses.client_workspace_id', ws.id)
    .is('lenses.archived_at', null)
    .maybeSingle()
  const priorMasterIsDefinitive =
    (priorMasterRow as { is_definitive?: boolean } | null)?.is_definitive ===
    true
  if (priorMasterIsDefinitive) {
    console.log(`  prior master is Definitive — will auto-promote new version`)
  }

  // ─── Sample regen ───
  const samples = Array.isArray(ws.sample_inputs)
    ? (ws.sample_inputs as unknown[]).filter(
        s => typeof s === 'string' && (s as string).trim().length >= 100
      )
    : []

  if (samples.length < 3) {
    console.log(
      `  [sample]  skipped — sample_inputs has ${samples.length} usable entries (need 3+)`
    )
    counters.sampleSkipped++
    counters.qaSkipped++
    counters.masterSkipped++
    return
  }

  if (DRY_RUN) {
    console.log(
      `  [sample]  would regenerate from ${samples.length} samples`
    )
  } else {
    const sampleResult = await generateSampleLensForClient({
      client: supabase,
      workspaceId: ws.id,
      workspaceName: ws.name,
      userId: BACKFILL_USER_ID as string,
      samples,
    })
    if (sampleResult.ok) {
      console.log(
        `  [sample]  ok — v${sampleResult.body.version_number}`
      )
      counters.sampleOk++
    } else {
      console.error(
        `  [sample]  failed (${sampleResult.status}): ${sampleResult.body.error}`
      )
      counters.sampleFailed++
      counters.qaSkipped++
      counters.masterSkipped++
      return
    }
  }

  // ─── Q&A regen ───
  // Need an interview row with fully populated captured_answers.
  const { data: interviewRow } = await supabase
    .from('client_interviews')
    .select('captured_answers')
    .eq('client_workspace_id', ws.id)
    .is('archived_at', null)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const captured = (interviewRow as {
    captured_answers: Record<string, unknown> | null
  } | null)?.captured_answers
  const requiredKeys = [
    'brand_voice',
    'target_audience',
    'topics_covered',
    'tone_style',
    'editorial_perspective',
    'content_goals',
  ]
  const missingAnswers = requiredKeys.filter(k => {
    const v = (captured ?? {})[k]
    return typeof v !== 'string' || v.trim().length === 0
  })
  if (missingAnswers.length > 0) {
    console.log(
      `  [qa]      skipped — missing answers: ${missingAnswers.join(', ')}`
    )
    counters.qaSkipped++
    counters.masterSkipped++
    return
  }

  if (DRY_RUN) {
    console.log(`  [qa]      would regenerate`)
  } else {
    const qaResult = await generateQaLensForClient(supabase, {
      workspaceId: ws.id,
      workspaceName: ws.name,
      createdByUserId: BACKFILL_USER_ID as string,
      clientMetadata: {
        publication_name: ws.name,
        editorial_owner_name: ws.editorial_owner_name,
        primary_beats: ws.primary_beats ?? [],
      },
    })
    if (qaResult.status === 'ok') {
      console.log(`  [qa]      ok — v${qaResult.versionNumber}`)
      counters.qaOk++
    } else {
      console.error(
        `  [qa]      failed (${qaResult.status})${
          'message' in qaResult
            ? `: ${qaResult.message}`
            : 'missing' in qaResult
              ? `: missing ${qaResult.missing.join(', ')}`
              : ''
        }`
      )
      counters.qaFailed++
      counters.masterSkipped++
      return
    }
  }

  // ─── Master regen ───
  let amName: string | null = null
  if (ws.am_user_id) {
    const { data: pub } = await supabase
      .from('publishers')
      .select('name, display_name')
      .eq('id', ws.am_user_id)
      .maybeSingle()
    const row = pub as { name: string | null; display_name: string | null } | null
    if (row) amName = row.display_name ?? row.name ?? null
  }
  const sampleCount =
    captured && typeof (captured as Record<string, unknown>).sample_count === 'number'
      ? ((captured as Record<string, unknown>).sample_count as number)
      : samples.length

  if (DRY_RUN) {
    console.log(`  [master]  would regenerate`)
    if (priorMasterIsDefinitive) {
      console.log(`  [master]  would auto-promote new version to Definitive`)
    }
    return
  }

  const masterResult = await generateMasterLensForClient(supabase, {
    workspaceId: ws.id,
    workspaceName: ws.name,
    createdByUserId: BACKFILL_USER_ID as string,
    clientMetadata: {
      publication_name: ws.name,
      editorial_owner_name: ws.editorial_owner_name,
      interview_date: ws.interview_date,
      am_name: amName,
      sample_count: sampleCount,
      primary_beats: ws.primary_beats ?? [],
      next_refresh_due: ws.next_refresh_due,
    },
  })
  if (masterResult.status !== 'ok') {
    console.error(
      `  [master]  failed (${masterResult.status})${
        'message' in masterResult
          ? `: ${masterResult.message}`
          : 'missing' in masterResult
            ? `: missing ${masterResult.missing.join(', ')}`
            : ''
      }`
    )
    counters.masterFailed++
    return
  }
  console.log(`  [master]  ok — v${masterResult.versionNumber}`)
  counters.masterOk++

  // ─── Auto-promote to Definitive if prior was ───
  if (!priorMasterIsDefinitive) return
  if (!ws.am_user_id) {
    console.warn(
      `  [definitive] cannot auto-promote — workspace has no am_user_id`
    )
    counters.definitiveCarryFailed++
    return
  }
  const promoteResult = await markMasterDefinitive(supabase, {
    workspaceId: ws.id,
    lensId: masterResult.lensId,
    targetVersionId: masterResult.versionId,
    changedByUserId: BACKFILL_USER_ID as string,
  })
  if (promoteResult.status === 'ok') {
    console.log(`  [definitive] ok — promoted v${masterResult.versionNumber}`)
    counters.definitiveCarried++
    // U9a: promotion now also takes the workspace live, and that second write never throws — it
    // reports through `unlock`. Logging only the promotion status would print "ok" for a workspace
    // that is still locked, which is the one thing an operator running a backfill would not go and
    // check by hand.
    if (promoteResult.unlock === 'failed') {
      console.error(
        `  [definitive] promoted, but the workspace did NOT go live (unlock=failed) — see ops_alerts`,
      )
      // NOT definitiveCarryFailed: the carry-forward SUCCEEDED. Incrementing that counter would
      // report this workspace under both headings and let the two halves sum past the number of
      // workspaces processed. The other two carry-failed sites mean "no promotion happened".
      counters.unlockFailed++
    }
  } else {
    console.error(`  [definitive] failed (${promoteResult.status})`)
    counters.definitiveCarryFailed++
  }
}

main()
  .then(() => {
    console.log('\n[backfill] done.')
    process.exit(0)
  })
  .catch(err => {
    console.error('[backfill] fatal:', err)
    process.exit(1)
  })
