/**
 * ENG-1449. One-time tidy-up of desk habits that already piled up.
 *
 * Dry run is the default. It prints how many rows each desk would keep.
 * --apply soft-deletes through the same consolidateDeskHabits path the
 * nightly pass uses (removed_at only) and writes one run row per desk
 * that changed, which the Learned panel already shows.
 *
 *   npx tsx scripts/consolidate-desk-habits.ts
 *   npx tsx scripts/consolidate-desk-habits.ts --fixture
 *   npx tsx scripts/consolidate-desk-habits.ts --env=staging --workspace=<uuid>
 *   npx tsx scripts/consolidate-desk-habits.ts --env=staging --all
 *   npx tsx scripts/consolidate-desk-habits.ts --env=staging --all --apply
 *   npx tsx scripts/consolidate-desk-habits.ts --env=production --all --confirm-production
 *   npx tsx scripts/consolidate-desk-habits.ts --env=production --all --confirm-production --apply
 *
 * --env is required for any remote read or write. Production also needs
 * --confirm-production. Staging credentials are SUPABASE_STAGING_URL and
 * SUPABASE_STAGING_SERVICE_ROLE_KEY. Production credentials are
 * NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.
 * The project ref has to match the flag. --semantic is optional and off
 * by default, so this pass does not spend embedding calls.
 */
import { config } from 'dotenv'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

import { projectRefFromServiceKey } from '../src/lib/ops/env-health'
import {
  SEEDREAM_LAYER_PRODUCTION_SUPABASE_REF,
  SEEDREAM_LAYER_STAGING_SUPABASE_REF,
  supabaseProjectRef,
} from '../src/lib/ai/seedream-layer-runtime'
import {
  DESK_HABIT_CONSOLIDATION,
  consolidateDeskHabits,
  planDeskHabitConsolidation,
  type ConsolidationHabit,
  type ConsolidationPlan,
} from '../src/lib/chat-preferences/consolidate'

config({ path: '.env.local' })

const WORKSPACE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const LIST_PAGE = 1000
const LIST_ROW_CAP = 200_000

export type CleanupEnvName = 'staging' | 'production'

export interface CleanupCommand {
  apply: boolean
  env: CleanupEnvName | null
  confirmProduction: boolean
  workspaceId: string | null
  all: boolean
  fixture: boolean
  semantic: boolean
}

export interface CleanupTarget {
  env: CleanupEnvName
  url: string
  key: string
  ref: string
}

export interface DeskCleanupResult {
  workspaceId: string
  rowsBefore: number
  rowsAfter: number
  duplicatesRemoved: number
  dropped: number
  applied: boolean
  runRecorded: boolean
}

export interface DeskCleanupSummary {
  mode: 'dry-run' | 'apply'
  desks: number
  batches: number
  rowsBefore: number
  rowsAfter: number
  duplicatesRemoved: number
  dropped: number
  runsRecorded: number
  results: DeskCleanupResult[]
}

function fixtureHabits(): ConsolidationHabit[] {
  const dreamed = (
    id: string,
    ruleText: string,
    createdAt: string,
    count = 1,
  ): ConsolidationHabit => ({
    id,
    rule_text: ruleText,
    signature: id,
    source: 'dreamed',
    created_at: createdAt,
    reinforced_count: count,
    last_reinforced_at: null,
  })
  return [
    {
      id: 'explicit-hashtags',
      rule_text: 'Never use hashtags.',
      signature: 'never_hashtags',
      source: 'explicit',
      created_at: '2026-09-01T00:00:00.000Z',
      reinforced_count: 3,
      last_reinforced_at: '2026-10-01T00:00:00.000Z',
    },
    dreamed('linkedin-old', 'Default to a LinkedIn carousel.', '2026-09-02T00:00:00.000Z'),
    dreamed('linkedin-new', 'Default to a LinkedIn carousel.', '2026-10-20T00:00:00.000Z'),
    dreamed('linkedin-case', 'default to a linkedin carousel', '2026-10-10T00:00:00.000Z'),
    dreamed('launch-a', 'Use a LinkedIn carousel for launches.', '2026-10-11T00:00:00.000Z', 2),
    dreamed('launch-b', 'Use LinkedIn carousel for launch.', '2026-10-12T00:00:00.000Z'),
    dreamed('spelling', 'Use British spelling.', '2026-10-18T00:00:00.000Z', 4),
    dreamed('opener', 'Open with the client name.', '2026-10-19T00:00:00.000Z', 5),
    ...Array.from({ length: 8 }, (_, index) =>
      dreamed(
        `section-${index + 1}`,
        `Keep section ${index + 1} short.`,
        `2026-10-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      ),
    ),
  ]
}

function printPlan(title: string, active: number, plan: ConsolidationPlan): void {
  console.log(title)
  console.log(`Active before: ${active}`)
  console.log(`Kept: ${plan.kept.length}`)
  console.log(`Added: ${plan.added.length}`)
  console.log(`Merged: ${plan.merged.length}`)
  console.log(`Dropped: ${plan.dropped.length}`)
  console.log('Kept lines:')
  for (const row of plan.kept) {
    console.log(`  - [${row.source} x${row.reinforced_count}] ${row.rule_text}`)
  }
  if (plan.merged.length > 0) {
    console.log('Merged:')
    for (const row of plan.merged) {
      console.log(`  - ${row.reason}: "${row.dropped.rule_text}" -> "${row.kept.rule_text}"`)
    }
  }
  if (plan.dropped.length > 0) {
    console.log('Dropped:')
    for (const row of plan.dropped) {
      console.log(`  - ${row.reason}: ${row.rule_text}`)
    }
  }
}

function expectedRef(envName: CleanupEnvName): string {
  switch (envName) {
    case 'staging':
      return SEEDREAM_LAYER_STAGING_SUPABASE_REF
    case 'production':
      return SEEDREAM_LAYER_PRODUCTION_SUPABASE_REF
    default: {
      const never: never = envName
      return never
    }
  }
}

function credentialPair(
  envName: CleanupEnvName,
  env: Record<string, string | undefined>,
): { url: string | undefined; key: string | undefined } {
  switch (envName) {
    case 'staging':
      return { url: env.SUPABASE_STAGING_URL, key: env.SUPABASE_STAGING_SERVICE_ROLE_KEY }
    case 'production':
      return { url: env.NEXT_PUBLIC_SUPABASE_URL, key: env.SUPABASE_SERVICE_ROLE_KEY }
    default: {
      const never: never = envName
      return never
    }
  }
}

export function parseCleanupArgs(argv: string[]): CleanupCommand {
  const workspaceValues: string[] = []
  const envValues: string[] = []
  const flags = new Set<string>()
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? ''
    if (arg === '--write') throw new Error('This script writes only with --apply')
    if (arg === '--apply' || arg === '--all' || arg === '--fixture' || arg === '--semantic' || arg === '--confirm-production') {
      flags.add(arg)
      continue
    }
    if (arg.startsWith('--env=')) {
      envValues.push(arg.slice('--env='.length))
      continue
    }
    if (arg === '--env') {
      const next = argv[index + 1]
      if (!next || next.startsWith('--')) throw new Error('--env needs staging or production')
      envValues.push(next)
      index += 1
      continue
    }
    if (arg.startsWith('--workspace=')) {
      workspaceValues.push(arg.slice('--workspace='.length))
      continue
    }
    if (arg === '--workspace') {
      const next = argv[index + 1]
      if (!next || next.startsWith('--')) throw new Error('--workspace needs a workspace uuid')
      workspaceValues.push(next)
      index += 1
      continue
    }
    throw new Error(`Unknown argument: ${arg}`)
  }

  if (envValues.length > 1) throw new Error('--env was passed twice')
  if (workspaceValues.length > 1) throw new Error('--workspace was passed twice')

  let env: CleanupEnvName | null = null
  if (envValues.length === 1) {
    const value = envValues[0]
    if (value !== 'staging' && value !== 'production') {
      throw new Error('--env must be staging or production')
    }
    env = value
  }

  const workspaceId = workspaceValues[0] ?? null
  if (workspaceId && !WORKSPACE.test(workspaceId)) {
    throw new Error('--workspace needs a workspace uuid')
  }

  const apply = flags.has('--apply')
  const all = flags.has('--all')
  const fixture = flags.has('--fixture')
  const confirmProduction = flags.has('--confirm-production')

  if (apply && fixture) throw new Error('--fixture never writes')
  if (fixture && env) throw new Error('--fixture does not use --env')
  if (apply && !env) throw new Error('--apply needs --env=staging or --env=production')
  if (env === 'production' && !confirmProduction) {
    throw new Error('Production needs --confirm-production')
  }
  if (confirmProduction && env !== 'production') {
    throw new Error('--confirm-production is only for --env=production')
  }
  if (env && all && workspaceId) throw new Error('Pass --workspace=<id> or --all, not both')
  if (env && !all && !workspaceId) throw new Error('Pass --workspace=<id> or --all')
  if (!env && all) throw new Error('--all needs --env=staging or --env=production')

  return {
    apply,
    env,
    confirmProduction,
    workspaceId,
    all,
    fixture,
    semantic: flags.has('--semantic'),
  }
}

export function resolveCleanupTarget(
  envName: CleanupEnvName,
  env: Record<string, string | undefined>,
): CleanupTarget {
  const ref = expectedRef(envName)
  const { url, key } = credentialPair(envName, env)
  if (!url || !key) throw new Error(`Missing ${envName} Supabase credentials`)
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    throw new Error(`The ${envName} Supabase URL is not a URL`)
  }
  const hostRef = supabaseProjectRef(parsed.origin)
  if (parsed.protocol !== 'https:' || hostRef !== ref || parsed.username || parsed.password || (parsed.pathname !== '/' && parsed.pathname !== '') || parsed.search || parsed.hash) {
    throw new Error(`Refusing ${envName} cleanup: the URL is not https://${ref}.supabase.co`)
  }
  const keyRef = projectRefFromServiceKey(key)
  if (keyRef && keyRef !== 'opaque' && keyRef !== ref) {
    throw new Error(`The ${envName} service key is for project ${keyRef}, not ${ref}`)
  }
  return { env: envName, url: parsed.origin, key, ref }
}

function databaseHost(): string | null {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || ''
  if (!raw) return null
  try {
    return new URL(raw).hostname
  } catch {
    return null
  }
}

function isLocalHost(hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '0.0.0.0'
}

async function listActiveDeskIds(client: SupabaseClient): Promise<string[]> {
  const ids = new Set<string>()
  let offset = 0
  while (offset < LIST_ROW_CAP) {
    const page = await client
      .from('workspace_chat_preferences')
      .select('id, client_workspace_id')
      .is('removed_at', null)
      .order('id', { ascending: true })
      .range(offset, offset + LIST_PAGE - 1)
    if (page.error) throw page.error
    const rows = page.data ?? []
    for (const row of rows) {
      const id = String((row as { client_workspace_id?: string }).client_workspace_id ?? '')
      if (id) ids.add(id)
    }
    if (rows.length < LIST_PAGE) return [...ids]
    offset += LIST_PAGE
  }
  throw new Error(`More than ${LIST_ROW_CAP} active habit rows. Pass --workspace=<id> and run the rest in another pass.`)
}

async function assertDesk(client: SupabaseClient, workspaceId: string): Promise<void> {
  const read = await client
    .from('client_workspaces')
    .select('id')
    .eq('id', workspaceId)
    .maybeSingle()
  if (read.error) throw read.error
  if (!read.data?.id) throw new Error(`No desk with id ${workspaceId}`)
}

export async function runDeskHabitCleanup(
  client: SupabaseClient,
  options: {
    apply: boolean
    workspaceId: string | null
    all: boolean
    semantic?: boolean
  },
): Promise<DeskCleanupSummary> {
  if (options.all === Boolean(options.workspaceId)) {
    throw new Error('Pass one desk or all desks')
  }
  const workspaceIds = options.workspaceId
    ? [options.workspaceId]
    : await listActiveDeskIds(client)
  if (options.workspaceId) await assertDesk(client, options.workspaceId)

  const batchSize = DESK_HABIT_CONSOLIDATION.deskBatchSize
  const results: DeskCleanupResult[] = []
  const batchCount = workspaceIds.length === 0 ? 0 : Math.ceil(workspaceIds.length / batchSize)
  for (let start = 0; start < workspaceIds.length; start += batchSize) {
    const batch = workspaceIds.slice(start, start + batchSize)
    const batchNumber = Math.floor(start / batchSize) + 1
    console.log(`Batch ${batchNumber}/${batchCount} (${batch.length} desks)`)
    for (const workspaceId of batch) {
      let report: Awaited<ReturnType<typeof consolidateDeskHabits>>
      try {
        report = await consolidateDeskHabits(client, {
          workspaceId,
          kind: 'scan',
          dryRun: !options.apply,
          semantic: options.semantic === true,
        })
      } catch (err) {
        console.log(JSON.stringify(summarize(options.apply, batchCount, results), null, 2))
        throw err
      }
      const result: DeskCleanupResult = {
        workspaceId,
        rowsBefore: report.active,
        rowsAfter: report.kept.length,
        duplicatesRemoved: report.merged.length,
        dropped: report.dropped.length,
        applied: report.applied,
        runRecorded: report.runRecorded,
      }
      results.push(result)
      console.log(
        `Desk ${workspaceId}: before ${result.rowsBefore}, after ${result.rowsAfter}, duplicates ${result.duplicatesRemoved}, dropped ${result.dropped}, run ${result.runRecorded ? 'recorded' : 'unchanged'}`,
      )
    }
  }

  return summarize(options.apply, batchCount, results)
}

function summarize(apply: boolean, batches: number, results: DeskCleanupResult[]): DeskCleanupSummary {
  return {
    mode: apply ? 'apply' : 'dry-run',
    desks: results.length,
    batches,
    rowsBefore: results.reduce((sum, row) => sum + row.rowsBefore, 0),
    rowsAfter: results.reduce((sum, row) => sum + row.rowsAfter, 0),
    duplicatesRemoved: results.reduce((sum, row) => sum + row.duplicatesRemoved, 0),
    dropped: results.reduce((sum, row) => sum + row.dropped, 0),
    runsRecorded: results.filter((row) => row.runRecorded).length,
    results,
  }
}

function createCleanupClient(target: CleanupTarget): SupabaseClient {
  return createClient(target.url, target.key, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

async function main(): Promise<void> {
  const command = parseCleanupArgs(process.argv.slice(2))
  if (!command.env) {
    const host = databaseHost()
    const forceFixture = command.fixture || !host || !isLocalHost(host)
    if (forceFixture && command.workspaceId) {
      console.log('No --env was passed, so that desk was not read.')
    }
    if (!forceFixture && host) {
      console.log('Reading the local database. No rows will be changed.')
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
      const key = process.env.SUPABASE_SERVICE_ROLE_KEY
      if (!url || !key) throw new Error('Missing local Supabase credentials')
      const summary = await runDeskHabitCleanup(createClient(url, key, {
        auth: { persistSession: false, autoRefreshToken: false },
      }), {
        apply: false,
        workspaceId: command.workspaceId,
        all: !command.workspaceId,
        semantic: command.semantic,
      })
      console.log(JSON.stringify({ ...summary, results: summary.results }, null, 2))
      return
    }
    if (!command.fixture && host && !isLocalHost(host)) {
      console.log('The configured database is not local, so it was not read or changed.')
    } else if (!command.fixture) {
      console.log('No local database is configured.')
    }
    console.log('Dry run uses the built-in fixture. No rows will be changed.')
    console.log('Semantic: off (fixture is the deterministic text pass)')
    const habits = fixtureHabits()
    const plan = planDeskHabitConsolidation(habits, {
      added: [{ rule_text: 'Default to a LinkedIn carousel.', signature: 'linkedin-new' }],
    })
    printPlan(
      'Fixture: a learning run just wrote a duplicate LinkedIn line.',
      habits.length,
      plan,
    )
    return
  }

  const target = resolveCleanupTarget(command.env, process.env)
  console.log(
    `${command.apply ? 'Applying' : 'Dry run'} on ${target.env} project ${target.ref}. Soft-delete only (removed_at).`,
  )
  const summary = await runDeskHabitCleanup(createCleanupClient(target), {
    apply: command.apply,
    workspaceId: command.workspaceId,
    all: command.all,
    semantic: command.semantic,
  })
  console.log(JSON.stringify(summary, null, 2))
}

const entry = process.argv[1] ?? ''
if (entry.endsWith('consolidate-desk-habits.ts') || entry.endsWith('consolidate-desk-habits.js')) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
