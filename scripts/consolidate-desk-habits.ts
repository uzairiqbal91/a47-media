/**
 * ENG-1449. Dry run of the desk-habit tidy-up.
 *
 * Prints what the pass would merge and drop. It never writes.
 * It refuses a remote database. With no local database, it runs the
 * built-in fixture instead.
 *
 *   npx tsx scripts/consolidate-desk-habits.ts
 *   npx tsx scripts/consolidate-desk-habits.ts --fixture
 *   npx tsx scripts/consolidate-desk-habits.ts --workspace <uuid>
 *   npx tsx scripts/consolidate-desk-habits.ts --semantic
 *
 * --semantic asks the embedding API for a closer paraphrase check.
 * It still does not write. Omit it for the deterministic text pass.
 */
import { config } from 'dotenv'

import {
  planDeskHabitConsolidation,
  type ConsolidationHabit,
  type ConsolidationPlan,
} from '../src/lib/chat-preferences/consolidate'

config({ path: '.env.local' })

const WORKSPACE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

function flag(name: string): boolean {
  return process.argv.includes(name)
}

function option(name: string): string | null {
  const index = process.argv.indexOf(name)
  if (index === -1) return null
  return process.argv[index + 1] ?? null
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
  console.log(JSON.stringify({ active, ...plan }, null, 2))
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

async function dryRunLocal(workspaceId: string | null, semantic: boolean): Promise<void> {
  const { consolidateDeskHabits } = await import('../src/lib/chat-preferences/consolidate')
  const { createServiceClient } = await import('../src/lib/supabase/service')
  const client = await createServiceClient()
  let workspaceIds: string[] = []
  if (workspaceId) {
    workspaceIds = [workspaceId]
  } else {
    const listed = await client
      .from('workspace_chat_preferences')
      .select('client_workspace_id')
      .is('removed_at', null)
      .limit(5000)
    if (listed.error) throw listed.error
    workspaceIds = [
      ...new Set(
        (listed.data ?? []).map((row) => String((row as { client_workspace_id?: string }).client_workspace_id ?? '')),
      ),
    ].filter(Boolean)
  }
  if (workspaceIds.length === 0) {
    console.log('Local database has no desk habits.')
    return
  }
  for (const id of workspaceIds) {
    const report = await consolidateDeskHabits(client, {
      workspaceId: id,
      kind: 'scan',
      dryRun: true,
      semantic,
    })
    console.log(`\nWorkspace ${id}`)
    console.log(`Semantic: ${report.semantic}`)
    console.log('Applied: false')
    printPlan('Dry run', report.active, report)
  }
}

async function main(): Promise<void> {
  if (flag('--apply') || flag('--write')) {
    console.error('This script does not write. Remove --apply.')
    process.exit(1)
  }
  const workspaceId = option('--workspace')
  if (workspaceId && !WORKSPACE.test(workspaceId)) {
    console.error('--workspace needs a workspace uuid')
    process.exit(1)
  }
  const semantic = flag('--semantic')
  const host = databaseHost()
  const forceFixture = flag('--fixture') || !host || !isLocalHost(host)
  if (!forceFixture && host) {
    console.log('Reading the local database. No rows will be changed.')
    await dryRunLocal(workspaceId, semantic)
    return
  }
  if (host && !isLocalHost(host)) {
    console.log('The configured database is not local, so it was not read or changed.')
  } else {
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
}

const entry = process.argv[1] ?? ''
if (entry.endsWith('consolidate-desk-habits.ts') || entry.endsWith('consolidate-desk-habits.js')) {
  main().catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : err)
    process.exit(1)
  })
}
