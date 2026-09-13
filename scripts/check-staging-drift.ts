/**
 * Is the staging branch still a faithful stand-in for production?
 *
 * ── Why a live catalog comparison and not a migration list ──
 * This repo hand-runs DDL routinely (`story_*` tables, the `agent_runtime` schema, several backfills),
 * so `supabase_migrations` is not a reliable record of what is actually in either database. Comparing
 * `information_schema` and `pg_proc` stays true no matter how the DDL arrived — including the DDL
 * that arrived by someone pasting it into the SQL editor at 2am.
 *
 * ── What gates and what merely reports ──
 * A difference inside AGENT_CRITICAL exits non-zero: those are the tables and the schema the durable
 * agent workflow reads and writes on a normal turn, and a mismatch there turns a preview smoke test
 * into a confusing PostgREST 400 rather than a clean signal. Everything else is printed and does not
 * gate — staging carrying a stale extra table, or production carrying a one-off backfill snapshot, is
 * information, not a fault. Both directions are reported separately; collapsing them into "differs"
 * hides which way the drift runs, which is the only part that tells you what to do about it.
 *
 * Usage:
 *   npx tsx scripts/check-staging-drift.ts            # agent-critical set gates; everything reported
 *   npx tsx scripts/check-staging-drift.ts --all      # every difference gates
 *
 * Requires in .env.local:
 *   SUPABASE_DB_URL          production DSN (already present)
 *   SUPABASE_STAGING_DB_URL  staging-branch DSN (Supabase dashboard -> branch -> Connect)
 *
 * Historical plan: preview smoke-test enablement in Linear and git history (U3).
 */

import { config } from 'dotenv'
import { Client } from 'pg'

config({ path: '.env.local' })

const GATE_EVERYTHING = process.argv.includes('--all')

/**
 * The surface a preview smoke test actually exercises.
 *
 * Deliberately a list rather than "every table": the point of the gate is that a red run means
 * "preview will misbehave", and a table nothing in the agent path touches cannot cause that. Widen
 * it when the agent learns to touch something new — an over-broad gate that reds on a snapshot table
 * gets ignored, and an ignored gate is not a gate.
 */
const AGENT_CRITICAL_TABLES = [
  'public.agent_approval_requests',
  'public.agent_conversations',
  'public.agent_messages',
  'public.agent_route_decisions',
  'public.agent_task_events',
  'public.agent_task_inputs',
  'public.agent_tasks',
  'public.agent_workspace_compute_slots',
  'public.ai_avatar_generations',
  'public.ai_image_generations',
  // The agent generates video, so these gate. Learned the hard way on 2026-08-20: the first
  // catch-up ported `ai_video_generations_block_client_billing_writes_trg` but not the five billing
  // columns its function reads, and a plpgsql trigger referencing a missing column raises at
  // EXECUTION time — every write to this table in staging would have failed. The checker reported
  // it as informational because this list was too narrow, which is the same mistake twice.
  'public.ai_video_generations',
  'public.ai_voice_generations',
  'public.brand_kits',
  'public.credit_transactions',
  'public.client_workspaces',
  'public.content_output_posts',
  'public.content_output_feed_signals',
  'public.content_outputs',
  'public.credits',
  // The House Lens: `prepareRun` refuses to generate without a promoted version here.
  'public.lens_versions',
  'public.lenses',
  'public.news',
  'public.publish_refusals',
  'public.publishers',
  'public.runs',
  'public.workspace_chat_preferences',
  'agent_runtime.effects',
  'agent_runtime.effect_operations',
]

const COLUMN_SIGNATURES = `
  select table_schema || '.' || table_name as qualified,
         column_name,
         data_type
  from information_schema.columns
  where table_schema in ('public', 'agent_runtime')
  order by 1, 2
`

/**
 * Extension-owned functions are excluded. pgvector alone contributes ~120 names that differ between
 * branches for reasons that have nothing to do with this application, and a report that always shows
 * 120 differences is a report nobody reads.
 */
const FUNCTION_NAMES = `
  select n.nspname || '.' || p.proname as qualified
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname in ('public', 'agent_runtime')
    and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  order by 1
`

/**
 * Triggers are compared because leaving them out cost a real miss.
 *
 * On 2026-08-20 the staging branch was carrying `agent_tasks_block_external_run_id_writes_trg`,
 * a BEFORE INSERT OR UPDATE trigger on `agent_tasks` that production had already dropped. Column
 * and function comparison BOTH saw it — as a spare function name, informational, easy to skip past.
 * What made it matter is that it was ATTACHED and firing, and an attached trigger is behaviour: a
 * preview run passing where production fails (or the reverse) is worse than having no preview.
 * The table a trigger fires on is part of its identity here, so a trigger moved between tables
 * reads as one removed and one added rather than as no change at all.
 */
const TRIGGERS = `
  select c.relname || ':' || t.tgname as qualified
  from pg_trigger t
  join pg_class c on c.oid = t.tgrelid
  join pg_namespace n on n.oid = c.relnamespace
  where not t.tgisinternal
    and n.nspname in ('public', 'agent_runtime')
  order by 1
`

type Columns = Map<string, Map<string, string>>

interface Catalog {
  columns: Columns
  functions: Set<string>
  triggers: Set<string>
}

/**
 * `label` exists because the first real run of this script failed with a bare
 * `password authentication failed for user "postgres"` and no way to tell which of the two
 * connections produced it. An error from a two-sided comparison that does not name its side sends
 * you to check the wrong credential.
 */
async function readCatalog(label: string, dsn: string): Promise<Catalog> {
  const client = new Client({ connectionString: dsn })
  try {
    await client.connect()
  } catch (error) {
    const host = (dsn.match(/@([^:/]+)/) ?? [])[1] ?? 'unknown host'
    throw new Error(
      `${label} connection failed (${host}): ${error instanceof Error ? error.message : error}`,
    )
  }
  try {
    const columns: Columns = new Map()
    const columnRows = await client.query<{ qualified: string; column_name: string; data_type: string }>(
      COLUMN_SIGNATURES,
    )
    for (const row of columnRows.rows) {
      if (!columns.has(row.qualified)) columns.set(row.qualified, new Map())
      columns.get(row.qualified)!.set(row.column_name, row.data_type)
    }
    const functionRows = await client.query<{ qualified: string }>(FUNCTION_NAMES)
    const triggerRows = await client.query<{ qualified: string }>(TRIGGERS)
    return {
      columns,
      functions: new Set(functionRows.rows.map((r) => r.qualified)),
      triggers: new Set(triggerRows.rows.map((r) => r.qualified)),
    }
  } finally {
    await client.end()
  }
}

interface Difference {
  qualified: string
  kind: 'table-missing-in-staging' | 'table-only-in-staging' | 'column-missing-in-staging'
    | 'column-only-in-staging' | 'column-type-differs' | 'function-missing-in-staging'
    | 'function-only-in-staging' | 'trigger-missing-in-staging' | 'trigger-only-in-staging'
  detail: string
}

function compare(prod: Catalog, staging: Catalog): Difference[] {
  const differences: Difference[] = []

  for (const [qualified, prodColumns] of prod.columns) {
    const stagingColumns = staging.columns.get(qualified)
    if (!stagingColumns) {
      differences.push({ qualified, kind: 'table-missing-in-staging', detail: `${prodColumns.size} columns` })
      continue
    }
    for (const [column, type] of prodColumns) {
      const stagingType = stagingColumns.get(column)
      if (stagingType === undefined) {
        differences.push({ qualified, kind: 'column-missing-in-staging', detail: `${column} (${type})` })
      } else if (stagingType !== type) {
        differences.push({
          qualified,
          kind: 'column-type-differs',
          detail: `${column}: prod ${type} vs staging ${stagingType}`,
        })
      }
    }
    for (const column of stagingColumns.keys()) {
      if (!prodColumns.has(column)) {
        differences.push({ qualified, kind: 'column-only-in-staging', detail: column })
      }
    }
  }

  for (const qualified of staging.columns.keys()) {
    if (!prod.columns.has(qualified)) {
      differences.push({ qualified, kind: 'table-only-in-staging', detail: '' })
    }
  }

  for (const fn of prod.functions) {
    if (!staging.functions.has(fn)) {
      differences.push({ qualified: fn, kind: 'function-missing-in-staging', detail: '' })
    }
  }
  for (const fn of staging.functions) {
    if (!prod.functions.has(fn)) {
      differences.push({ qualified: fn, kind: 'function-only-in-staging', detail: '' })
    }
  }

  for (const trigger of prod.triggers) {
    if (!staging.triggers.has(trigger)) {
      differences.push({ qualified: trigger, kind: 'trigger-missing-in-staging', detail: '' })
    }
  }
  for (const trigger of staging.triggers) {
    if (!prod.triggers.has(trigger)) {
      differences.push({ qualified: trigger, kind: 'trigger-only-in-staging', detail: '' })
    }
  }

  return differences
}

function isGating(difference: Difference): boolean {
  if (GATE_EVERYTHING) return true
  // A trigger difference gates in EITHER direction, on any table. Unlike a spare column, an attached
  // trigger is live behaviour — the staging-only one found on 2026-08-20 fired on every agent_tasks
  // insert — so "staging has one production does not" is exactly as disqualifying as the reverse.
  if (difference.kind.startsWith('trigger-')) return true
  if (difference.kind.startsWith('function-')) return false
  // Only production-side absences in the critical set break a smoke test. A staging-only extra
  // column or table is inert: nothing in the app selects it.
  if (difference.kind === 'table-only-in-staging' || difference.kind === 'column-only-in-staging') return false
  return AGENT_CRITICAL_TABLES.includes(difference.qualified)
}

async function main(): Promise<void> {
  const prodDsn = process.env.SUPABASE_DB_URL
  const stagingDsn = process.env.SUPABASE_STAGING_DB_URL
  const missing = [
    !prodDsn && 'SUPABASE_DB_URL',
    !stagingDsn && 'SUPABASE_STAGING_DB_URL',
  ].filter(Boolean)
  if (missing.length > 0) {
    console.error(
      `Missing ${missing.join(' and ')} in .env.local.\n` +
        'The staging DSN is on the Supabase dashboard under the `staging` branch -> Connect -> ' +
        'Session pooler. Never point this script at production for both.',
    )
    process.exit(2)
  }
  if (prodDsn === stagingDsn) {
    console.error('SUPABASE_DB_URL and SUPABASE_STAGING_DB_URL are the same database; nothing to compare.')
    process.exit(2)
  }

  const [prod, staging] = await Promise.all([
    readCatalog('production (SUPABASE_DB_URL)', prodDsn!),
    readCatalog('staging (SUPABASE_STAGING_DB_URL)', stagingDsn!),
  ])
  const differences = compare(prod, staging)
  const gating = differences.filter(isGating)
  const informational = differences.filter((d) => !isGating(d))

  if (differences.length === 0) {
    console.log('No differences between production and staging.')
    return
  }

  if (gating.length > 0) {
    console.log(`\nGATING — the agent path will misbehave on preview (${gating.length}):`)
    for (const d of gating) console.log(`  ${d.kind.padEnd(28)} ${d.qualified} ${d.detail}`)
  }
  if (informational.length > 0) {
    console.log(`\nInformational (${informational.length}):`)
    for (const d of informational) console.log(`  ${d.kind.padEnd(28)} ${d.qualified} ${d.detail}`)
  }

  console.log(
    `\n${gating.length} gating, ${informational.length} informational. ` +
      (gating.length > 0 ? 'Apply the gating items to staging before smoke-testing.' : 'Staging is usable.'),
  )
  if (gating.length > 0) process.exit(1)
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exit(2)
})
