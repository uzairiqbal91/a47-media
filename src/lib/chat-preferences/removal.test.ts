import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import {
  formatChatPreferencesForPrompt,
  habitMayRevive,
  insertDreamedPreference,
  listLearnedHabits,
  loadChatPreferences,
  removeChatPreference,
  restoreChatPreference,
  upsertExplicitPreference,
} from './store'

const MINE = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const ACTOR = '33333333-3333-4333-8333-333333333333'

interface PrefRow {
  id: string
  client_workspace_id: string
  conversation_id: string | null
  rule_text: string
  signature: string
  source: string
  created_by: string | null
  created_at: string
  removed_at: string | null
}

const MISSING = { code: '42703', message: 'column removed_at does not exist' }

class PrefQuery implements PromiseLike<{ data: unknown; error: { code?: string; message: string } | null }> {
  private filters: Array<(row: PrefRow) => boolean> = []
  private columns = '*'
  private limitN: number | null = null
  private mode: 'select' | 'update' | 'upsert' = 'select'
  private patch: Partial<PrefRow> | null = null
  private insertRow: Partial<PrefRow> | null = null
  private ignoreDuplicates = false
  private failed: { code?: string; message: string } | null = null

  constructor(
    private readonly rows: PrefRow[],
    private readonly missingRemovedAt: boolean,
  ) {}

  private rejectRemoved(column: string) {
    if (this.missingRemovedAt && column === 'removed_at') this.failed = MISSING
  }

  select(columns: string) {
    this.columns = columns
    if (this.missingRemovedAt && columns.includes('removed_at')) this.failed = MISSING
    return this
  }

  eq(column: keyof PrefRow, value: string) {
    this.filters.push((row) => String(row[column] ?? '') === value)
    return this
  }

  is(column: keyof PrefRow, value: null) {
    this.rejectRemoved(column)
    this.filters.push((row) => row[column] == null && value == null)
    return this
  }

  not(column: keyof PrefRow, _op: string, value: null) {
    this.rejectRemoved(column)
    this.filters.push((row) => row[column] != null && value == null)
    return this
  }

  order() {
    return this
  }

  limit(count: number) {
    this.limitN = count
    return this
  }

  update(patch: Partial<PrefRow>) {
    this.mode = 'update'
    this.patch = patch
    if (this.missingRemovedAt && Object.prototype.hasOwnProperty.call(patch, 'removed_at')) {
      this.failed = MISSING
    }
    return this
  }

  upsert(row: Partial<PrefRow>, options?: { ignoreDuplicates?: boolean }) {
    this.mode = 'upsert'
    this.insertRow = row
    this.ignoreDuplicates = options?.ignoreDuplicates === true
    return this
  }

  maybeSingle() {
    return this.finish(true)
  }

  then<TResult1 = { data: unknown; error: { code?: string; message: string } | null }, TResult2 = never>(
    onfulfilled?: ((value: { data: unknown; error: { code?: string; message: string } | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ): Promise<TResult1 | TResult2> {
    return this.finish(false).then(onfulfilled, onrejected)
  }

  private project(row: PrefRow): Record<string, unknown> {
    if (this.columns === '*') return { ...row }
    const out: Record<string, unknown> = {}
    for (const column of this.columns.split(',').map((part) => part.trim())) {
      out[column] = row[column as keyof PrefRow]
    }
    return out
  }

  private matched(): PrefRow[] {
    return this.rows
      .filter((row) => this.filters.every((filter) => filter(row)))
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, this.limitN ?? this.rows.length)
  }

  private finish(single: boolean): Promise<{ data: unknown; error: { code?: string; message: string } | null }> {
    if (this.failed) return Promise.resolve({ data: null, error: this.failed })

    if (this.mode === 'update' && this.patch) {
      const hits = this.matched()
      for (const row of hits) Object.assign(row, this.patch)
      const projected = hits.map((row) => this.project(row))
      if (single) {
        return Promise.resolve({ data: projected.length === 1 ? projected[0] : null, error: null })
      }
      return Promise.resolve({ data: projected, error: null })
    }

    if (this.mode === 'upsert' && this.insertRow) {
      const signature = String(this.insertRow.signature ?? '')
      const workspaceId = String(this.insertRow.client_workspace_id ?? '')
      const existing = this.rows.find((row) => row.signature === signature && row.client_workspace_id === workspaceId)
      if (existing && this.ignoreDuplicates) {
        return Promise.resolve({ data: [], error: null })
      }
      const created: PrefRow = {
        id: `new-${this.rows.length + 1}`,
        client_workspace_id: workspaceId,
        conversation_id: (this.insertRow.conversation_id as string | null) ?? null,
        rule_text: String(this.insertRow.rule_text ?? ''),
        signature,
        source: String(this.insertRow.source ?? 'explicit'),
        created_by: (this.insertRow.created_by as string | null) ?? null,
        created_at: new Date().toISOString(),
        removed_at: null,
      }
      this.rows.push(created)
      return Promise.resolve({ data: [this.project(created)], error: null })
    }

    const projected = this.matched().map((row) => this.project(row))
    if (single) {
      return Promise.resolve({ data: projected.length === 1 ? projected[0] : null, error: null })
    }
    return Promise.resolve({ data: projected, error: null })
  }
}

function client(rows: PrefRow[], missingRemovedAt = false): SupabaseClient {
  return {
    from() {
      return new PrefQuery(rows, missingRemovedAt)
    },
  } as unknown as SupabaseClient
}

function row(overrides: Partial<PrefRow> = {}): PrefRow {
  return {
    id: 'habit-1',
    client_workspace_id: MINE,
    conversation_id: 'chat-1',
    rule_text: 'Default to LinkedIn carousel.',
    signature: 'default_format_linkedin',
    source: 'explicit',
    created_by: ACTOR,
    created_at: '2026-10-01T00:00:00.000Z',
    removed_at: null,
    ...overrides,
  }
}

describe('habitMayRevive', () => {
  it('stays removed when the chat is older than the removal or missing', () => {
    expect(habitMayRevive('2026-10-20T12:00:00.000Z', '2026-10-19T00:00:00.000Z')).toBe(false)
    expect(habitMayRevive('2026-10-20T12:00:00.000Z', '2026-10-20T12:00:00.000Z')).toBe(false)
    expect(habitMayRevive('2026-10-20T12:00:00.000Z', null)).toBe(false)
  })

  it('returns only when a later chat states it again', () => {
    expect(habitMayRevive('2026-10-20T12:00:00.000Z', '2026-10-20T12:00:01.000Z')).toBe(true)
  })
})

describe('desk habit removal', () => {
  it('drops a removed habit out of the prompt and keeps the ones still active', async () => {
    const rows = [
      row({ id: 'kept', rule_text: 'Keep replies short.', signature: 'replies_short', created_at: '2026-10-02T00:00:00.000Z' }),
      row({ id: 'gone', removed_at: '2026-10-20T12:00:00.000Z' }),
    ]
    const loaded = await loadChatPreferences(client(rows), MINE)
    const block = formatChatPreferencesForPrompt(loaded)
    expect(loaded.map((item) => item.id)).toEqual(['kept'])
    expect(block).toBe('- Keep replies short.')
    expect(block).not.toContain('LinkedIn')
    const listed = await listLearnedHabits(client(rows), MINE)
    expect(listed.map((item) => item.id)).toEqual(['kept'])
  })

  it('does not read or remove another workspace habit', async () => {
    const secret = row({
      id: 'secret',
      client_workspace_id: OTHER,
      rule_text: 'Never mention the other desk.',
      signature: 'other_desk',
    })
    const mine = row({ id: 'mine', rule_text: 'Keep replies short.', signature: 'replies_short' })
    const rows = [secret, mine]
    const listed = await listLearnedHabits(client(rows), MINE)
    expect(listed.map((item) => item.rule_text)).toEqual(['Keep replies short.'])

    const removed = await removeChatPreference(client(rows), { workspaceId: MINE, preferenceId: 'secret' })
    expect(removed).toEqual({ ok: false, error: 'Preference not found' })
    expect(secret.removed_at).toBeNull()

    const restored = await restoreChatPreference(client(rows), { workspaceId: MINE, preferenceId: 'secret' })
    expect(restored).toEqual({ ok: false, error: 'Preference not found' })
    expect(secret.removed_at).toBeNull()
  })

  it('soft-removes only the matching habit in this workspace', async () => {
    const habit = row()
    const result = await removeChatPreference(client([habit]), { workspaceId: MINE, preferenceId: habit.id })
    expect(result).toEqual({ ok: true })
    expect(habit.removed_at).not.toBeNull()
    const loaded = await loadChatPreferences(client([habit]), MINE)
    expect(loaded).toEqual([])
  })

  it('does not let an overnight dream put a removed habit back from older chats', async () => {
    const habit = row({ removed_at: '2026-10-20T12:00:00.000Z', source: 'dreamed' })
    const outcome = await insertDreamedPreference(client([habit]), {
      workspaceId: MINE,
      actorUserId: ACTOR,
      conversationId: 'chat-1',
      ruleText: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
      source: 'dreamed',
      evidenceAt: '2026-10-01T00:00:00.000Z',
    })
    expect(outcome).toBe('duplicate')
    expect(habit.removed_at).toBe('2026-10-20T12:00:00.000Z')
  })

  it('brings a removed habit back when a newer chat states it again', async () => {
    const habit = row({ removed_at: '2026-10-20T12:00:00.000Z', source: 'dreamed' })
    const outcome = await insertDreamedPreference(client([habit]), {
      workspaceId: MINE,
      actorUserId: ACTOR,
      conversationId: 'chat-9',
      ruleText: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
      source: 'dreamed',
      evidenceAt: '2026-10-21T08:00:00.000Z',
    })
    expect(outcome).toBe('recorded')
    expect(habit.removed_at).toBeNull()
    expect(habit.conversation_id).toBe('chat-9')
    const loaded = await loadChatPreferences(client([habit]), MINE)
    expect(loaded.map((item) => item.id)).toEqual(['habit-1'])
  })

  it('lets a new explicit remember restore a habit the person removed', async () => {
    const habit = row({ removed_at: '2020-01-01T00:00:00.000Z' })
    const outcome = await upsertExplicitPreference(client([habit]), {
      workspaceId: MINE,
      actorUserId: ACTOR,
      conversationId: 'chat-2',
      ruleText: 'Default to LinkedIn carousel.',
      signature: 'default_format_linkedin',
    })
    expect(outcome).toBe('recorded')
    expect(habit.removed_at).toBeNull()
  })

  it('still loads habits when removed_at is not on the table yet, and refuses to hard-delete', async () => {
    const habit = row()
    const loaded = await loadChatPreferences(client([habit], true), MINE)
    expect(loaded.map((item) => item.rule_text)).toEqual(['Default to LinkedIn carousel.'])
    const removed = await removeChatPreference(client([habit], true), {
      workspaceId: MINE,
      preferenceId: habit.id,
    })
    expect(removed.ok).toBe(false)
    if (!removed.ok) expect(removed.error).toContain('20261020_02_chat_preference_removed_at.sql')
    expect(habit.removed_at).toBeNull()
  })
})
