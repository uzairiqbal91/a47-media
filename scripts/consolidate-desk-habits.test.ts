// @vitest-environment node
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { DESK_HABIT_CONSOLIDATION, consolidateDeskHabits } from '../src/lib/chat-preferences/consolidate'
import { restoreChatPreference } from '../src/lib/chat-preferences/store'
import {
  parseCleanupArgs,
  resolveCleanupTarget,
  runDeskHabitCleanup,
  type DeskCleanupSummary,
} from './consolidate-desk-habits'

const DESK = '11111111-1111-4111-8111-111111111111'
const STAGING = 'tizwxetsanhgrwuzldim'
const PRODUCTION = 'cfsktcwxalknmohpuocg'

interface PrefRow {
  id: string
  client_workspace_id: string
  rule_text: string
  signature: string
  source: string
  created_at: string
  reinforced_count: number
  last_reinforced_at: string | null
  removed_at: string | null
  review_status?: 'pending' | 'kept' | 'removed'
}

interface RunRow {
  id: string
  client_workspace_id: string
  kind: string
  added_count: number
  merged_count: number
  dropped_count: number
  created_at: string
}

interface Memory {
  preferences: PrefRow[]
  runs: RunRow[]
  desks: Array<{ id: string }>
  removalWrites: number
}

function serviceKey(ref: string): string {
  const payload = Buffer.from(JSON.stringify({ ref, role: 'service_role' })).toString('base64url')
  return `header.${payload}.signature`
}

class Query implements PromiseLike<{ data: unknown; error: { message: string } | null }> {
  private filters: Array<(row: Record<string, unknown>) => boolean> = []
  private columns = '*'
  private mode: 'select' | 'update' | 'insert' = 'select'
  private patch: Record<string, unknown> | null = null
  private insertRow: Record<string, unknown> | null = null
  private orderColumn: string | null = null
  private rangeFrom = 0
  private rangeTo: number | null = null

  constructor(
    private readonly memory: Memory,
    private readonly table: 'workspace_chat_preferences' | 'workspace_chat_preference_runs' | 'client_workspaces',
  ) {}

  select(columns: string) {
    this.columns = columns
    return this
  }

  eq(column: string, value: string) {
    this.filters.push((row) => String(row[column] ?? '') === value)
    return this
  }

  is(column: string, value: null) {
    this.filters.push((row) => row[column] == null && value == null)
    return this
  }

  not(column: string, _op: string, value: null) {
    this.filters.push((row) => row[column] != null && value == null)
    return this
  }

  in(column: string, values: string[]) {
    const allowed = new Set(values)
    this.filters.push((row) => allowed.has(String(row[column] ?? '')))
    return this
  }

  order(column: string) {
    this.orderColumn = column
    return this
  }

  range(from: number, to: number) {
    this.rangeFrom = from
    this.rangeTo = to
    return this
  }

  update(patch: Record<string, unknown>) {
    this.mode = 'update'
    this.patch = patch
    return this
  }

  insert(row: Record<string, unknown>) {
    this.mode = 'insert'
    this.insertRow = row
    return this
  }

  maybeSingle() {
    const result = this.finish(true)
    return Promise.resolve(result)
  }

  then<TResult1 = { data: unknown; error: { message: string } | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return Promise.resolve(this.finish(false)).then(onfulfilled, onrejected)
  }

  private rows(): Record<string, unknown>[] {
    if (this.table === 'workspace_chat_preferences') return this.memory.preferences
    if (this.table === 'workspace_chat_preference_runs') return this.memory.runs
    return this.memory.desks
  }

  private project(row: Record<string, unknown>): Record<string, unknown> {
    if (this.columns === '*') return { ...row }
    const out: Record<string, unknown> = {}
    for (const column of this.columns.split(',').map((part) => part.trim())) {
      out[column] = row[column]
    }
    return out
  }

  private matched(): Record<string, unknown>[] {
    let rows = this.rows().filter((row) => this.filters.every((filter) => filter(row)))
    if (this.orderColumn) {
      const column = this.orderColumn
      rows = [...rows].sort((left, right) => String(left[column] ?? '').localeCompare(String(right[column] ?? '')))
    }
    if (this.rangeTo != null) rows = rows.slice(this.rangeFrom, this.rangeTo + 1)
    return rows
  }

  private finish(single: boolean): { data: unknown; error: { message: string } | null } {
    if (this.mode === 'insert') {
      if (this.table !== 'workspace_chat_preference_runs' || !this.insertRow) {
        return { data: null, error: { message: 'unsupported insert' } }
      }
      this.memory.runs.push({
        id: `run-${this.memory.runs.length + 1}`,
        client_workspace_id: String(this.insertRow.client_workspace_id),
        kind: String(this.insertRow.kind),
        added_count: Number(this.insertRow.added_count ?? 0),
        merged_count: Number(this.insertRow.merged_count ?? 0),
        dropped_count: Number(this.insertRow.dropped_count ?? 0),
        created_at: new Date().toISOString(),
      })
      return { data: null, error: null }
    }

    const matched = this.matched()
    if (this.mode === 'update') {
      if (this.patch && Object.prototype.hasOwnProperty.call(this.patch, 'removed_at') && this.patch.removed_at) {
        this.memory.removalWrites += 1
      }
      for (const row of matched) Object.assign(row, this.patch)
      if (!single) return { data: null, error: null }
    }

    if (single) {
      return { data: matched[0] ? this.project(matched[0]) : null, error: null }
    }
    return { data: matched.map((row) => this.project(row)), error: null }
  }
}

function memoryClient(memory: Memory): SupabaseClient {
  return {
    from(table: string) {
      if (
        table !== 'workspace_chat_preferences' &&
        table !== 'workspace_chat_preference_runs' &&
        table !== 'client_workspaces'
      ) {
        throw new Error(`unexpected table ${table}`)
      }
      return new Query(memory, table)
    },
  } as unknown as SupabaseClient
}

function preference(overrides: Partial<PrefRow> & Pick<PrefRow, 'id' | 'rule_text'>): PrefRow {
  return {
    client_workspace_id: DESK,
    signature: overrides.id,
    source: 'dreamed',
    created_at: '2026-10-01T00:00:00.000Z',
    reinforced_count: 1,
    last_reinforced_at: null,
    removed_at: null,
    ...overrides,
  }
}

function deskMemory(): Memory {
  return {
    desks: [{ id: DESK }],
    runs: [],
    removalWrites: 0,
    preferences: [
      preference({
        id: 'explicit-1',
        rule_text: 'Never use hashtags.',
        source: 'explicit',
        created_at: '2026-09-01T00:00:00.000Z',
      }),
      preference({
        id: 'dup-old',
        rule_text: 'Default to a LinkedIn carousel.',
        created_at: '2026-09-02T00:00:00.000Z',
      }),
      preference({
        id: 'dup-new',
        rule_text: 'Default to a LinkedIn carousel.',
        created_at: '2026-10-20T00:00:00.000Z',
      }),
      preference({
        id: 'spelling',
        rule_text: 'Use British spelling.',
        created_at: '2026-10-18T00:00:00.000Z',
      }),
    ],
  }
}

describe('cleanup command guards', () => {
  it('stays a dry run until apply and a named environment are both present', () => {
    expect(parseCleanupArgs([])).toMatchObject({ apply: false, env: null, all: false })
    expect(parseCleanupArgs(['--env=staging', '--workspace', DESK])).toMatchObject({
      apply: false,
      env: 'staging',
      workspaceId: DESK,
    })
    expect(parseCleanupArgs(['--env=staging', '--all', '--apply'])).toMatchObject({
      apply: true,
      env: 'staging',
      all: true,
    })
    expect(() => parseCleanupArgs(['--apply', '--all'])).toThrow('--env')
    expect(() => parseCleanupArgs(['--env=production', '--all'])).toThrow('--confirm-production')
    expect(() => parseCleanupArgs(['--env=production', '--all', '--confirm-production', '--apply'])).not.toThrow()
    expect(() => parseCleanupArgs(['--env=staging', '--confirm-production', '--all'])).toThrow('only for --env=production')
    expect(() => parseCleanupArgs(['--env=staging'])).toThrow('--workspace')
    expect(() => parseCleanupArgs(['--env=staging', '--all', `--workspace=${DESK}`])).toThrow('not both')
    expect(() => parseCleanupArgs(['--fixture', '--apply'])).toThrow('never writes')
    expect(() => parseCleanupArgs(['--write'])).toThrow('--apply')
  })

  it('refuses a URL or key whose project does not match the flag', () => {
    expect(resolveCleanupTarget('staging', {
      SUPABASE_STAGING_URL: `https://${STAGING}.supabase.co`,
      SUPABASE_STAGING_SERVICE_ROLE_KEY: serviceKey(STAGING),
    }).ref).toBe(STAGING)
    expect(() => resolveCleanupTarget('staging', {
      SUPABASE_STAGING_URL: `https://${PRODUCTION}.supabase.co`,
      SUPABASE_STAGING_SERVICE_ROLE_KEY: serviceKey(PRODUCTION),
    })).toThrow(STAGING)
    expect(() => resolveCleanupTarget('production', {
      NEXT_PUBLIC_SUPABASE_URL: `https://${STAGING}.supabase.co`,
      SUPABASE_SERVICE_ROLE_KEY: serviceKey(STAGING),
    })).toThrow(PRODUCTION)
    expect(() => resolveCleanupTarget('staging', {
      SUPABASE_STAGING_URL: `https://${STAGING}.supabase.co`,
      SUPABASE_STAGING_SERVICE_ROLE_KEY: serviceKey(PRODUCTION),
    })).toThrow('service key')
    expect(() => resolveCleanupTarget('production', {})).toThrow('Missing production')
  })
})

describe('desk habit cleanup', () => {
  it('dry run plans the duplicate and writes nothing', async () => {
    const memory = deskMemory()
    const summary = await runDeskHabitCleanup(memoryClient(memory), {
      apply: false,
      workspaceId: DESK,
      all: false,
    })
    expect(summary).toMatchObject({
      mode: 'dry-run',
      desks: 1,
      rowsBefore: 4,
      rowsAfter: 3,
      duplicatesRemoved: 1,
      dropped: 0,
      runsRecorded: 0,
    } satisfies Partial<DeskCleanupSummary>)
    expect(memory.preferences.every((row) => row.removed_at == null)).toBe(true)
    expect(memory.runs).toEqual([])
    expect(memory.removalWrites).toBe(0)
  })

  it('apply soft-deletes once, and a second apply changes nothing', async () => {
    const memory = deskMemory()
    const client = memoryClient(memory)
    const first = await runDeskHabitCleanup(client, { apply: true, workspaceId: DESK, all: false })
    expect(first).toMatchObject({
      mode: 'apply',
      rowsBefore: 4,
      rowsAfter: 3,
      duplicatesRemoved: 1,
      dropped: 0,
      runsRecorded: 1,
    })
    expect(first.rowsBefore - first.duplicatesRemoved - first.dropped).toBe(first.rowsAfter)
    const removed = memory.preferences.filter((row) => row.removed_at)
    expect(removed.map((row) => row.id)).toEqual(['dup-old'])
    expect(memory.preferences.find((row) => row.id === 'explicit-1')?.removed_at).toBeNull()
    expect(memory.runs).toEqual([
      expect.objectContaining({ client_workspace_id: DESK, kind: 'scan', merged_count: 1, dropped_count: 0 }),
    ])
    const beforeSecond = memory.preferences.map((row) => ({ ...row }))

    const second = await runDeskHabitCleanup(client, { apply: true, workspaceId: DESK, all: false })
    expect(second).toMatchObject({
      rowsBefore: 3,
      rowsAfter: 3,
      duplicatesRemoved: 0,
      dropped: 0,
      runsRecorded: 0,
    })
    expect(memory.runs).toHaveLength(1)
    expect(memory.preferences).toEqual(beforeSecond)
    expect(memory.removalWrites).toBe(1)
  })

  it('undo clears removed_at and the duplicate is planned again', async () => {
    const memory = deskMemory()
    const client = memoryClient(memory)
    await runDeskHabitCleanup(client, { apply: true, workspaceId: DESK, all: false })
    const removed = memory.preferences.find((row) => row.removed_at)
    expect(removed?.id).toBe('dup-old')
    const restored = await restoreChatPreference(client, { workspaceId: DESK, preferenceId: 'dup-old' })
    expect(restored).toEqual({ ok: true })
    expect(memory.preferences.every((row) => row.removed_at == null)).toBe(true)

    const again = await runDeskHabitCleanup(client, { apply: false, workspaceId: DESK, all: false })
    expect(again.duplicatesRemoved).toBe(1)
    expect(again.rowsBefore).toBe(4)
    expect(memory.preferences.every((row) => row.removed_at == null)).toBe(true)
  })

  it('walks desks in batches taken from the shared limit', async () => {
    const memory: Memory = { preferences: [], runs: [], desks: [], removalWrites: 0 }
    const desks = DESK_HABIT_CONSOLIDATION.deskBatchSize + 1
    for (let index = 0; index < desks; index += 1) {
      const id = `22222222-2222-4222-8222-${String(index).padStart(12, '0')}`
      memory.desks.push({ id })
      memory.preferences.push(preference({
        id: `habit-${index}`,
        client_workspace_id: id,
        rule_text: `Keep section ${index} short.`,
      }))
    }
    const summary = await runDeskHabitCleanup(memoryClient(memory), {
      apply: false,
      workspaceId: null,
      all: true,
    })
    expect(summary.desks).toBe(desks)
    expect(summary.batches).toBe(2)
    expect(summary.rowsBefore).toBe(desks)
    expect(summary.rowsAfter).toBe(desks)
    expect(summary.duplicatesRemoved).toBe(0)
    expect(memory.removalWrites).toBe(0)
  })

  it('soft-deletes in chunks of the shared batch size', async () => {
    const memory: Memory = {
      preferences: [],
      runs: [],
      desks: [{ id: DESK }],
      removalWrites: 0,
    }
    const copies = DESK_HABIT_CONSOLIDATION.removeBatchSize + 2
    for (let index = 0; index < copies; index += 1) {
      memory.preferences.push(preference({
        id: `copy-${String(index).padStart(3, '0')}`,
        rule_text: 'Default to a LinkedIn carousel.',
        created_at: `2026-10-${String((index % 28) + 1).padStart(2, '0')}T00:00:${String(index % 60).padStart(2, '0')}.000Z`,
      }))
    }
    const report = await consolidateDeskHabits(memoryClient(memory), {
      workspaceId: DESK,
      kind: 'scan',
      dryRun: false,
    })
    expect(report.merged.length).toBe(copies - 1)
    expect(memory.preferences.filter((row) => row.removed_at == null)).toHaveLength(1)
    expect(memory.removalWrites).toBe(2)
  })

  it('keeps a pending habit and an already kept habit when explicit habits fill the cap', async () => {
    const memory: Memory = {
      preferences: [],
      runs: [],
      desks: [{ id: DESK }],
      removalWrites: 0,
    }
    for (let index = 0; index < 9; index += 1) {
      memory.preferences.push(preference({
        id: `explicit-${index}`,
        rule_text: `Explicit rule ${index}.`,
        source: 'explicit',
        review_status: 'kept',
      }))
    }
    memory.preferences.push(preference({
      id: 'learned',
      rule_text: 'Open with the client name.',
      signature: 'client_name',
      review_status: 'pending',
    }))
    memory.preferences.push(preference({
      id: 'saved',
      rule_text: 'Keep captions short.',
      review_status: 'kept',
      reinforced_count: 3,
    }))
    memory.preferences.push(preference({
      id: 'legacy',
      rule_text: 'Mention the office dog.',
    }))
    const report = await consolidateDeskHabits(memoryClient(memory), {
      workspaceId: DESK,
      kind: 'dream',
      dryRun: false,
      added: [{ rule_text: 'Open with the client name.', signature: 'client_name' }],
    })
    expect(report.added.map((row) => row.id)).toEqual(['learned'])
    expect(report.dropped.map((row) => row.id)).toEqual(['legacy'])
    const learned = memory.preferences.find((row) => row.id === 'learned')
    expect(learned?.removed_at).toBeNull()
    expect(learned?.review_status).toBe('pending')
    expect(memory.preferences.find((row) => row.id === 'saved')?.removed_at).toBeNull()
    expect(memory.preferences.find((row) => row.id === 'legacy')?.review_status).toBe('removed')
    expect(memory.preferences.filter((row) => row.source === 'explicit').every((row) => row.removed_at == null)).toBe(true)
  })
})
