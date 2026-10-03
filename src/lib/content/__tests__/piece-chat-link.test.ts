/**
 * ENG-1002 — which chat a piece links back to. The rules that matter:
 *  - a chat turn's piece links to that chat, at the request that made it;
 *  - a routine/automation piece links nowhere (no broken link into a chat nobody had);
 *  - a piece older than the task stamp uses the run's chat and the last request before the run;
 *  - a later chat that made the version on screen is named too — only when it is a DIFFERENT chat;
 *  - nothing outside the piece's workspace is ever linked.
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { loadPieceChatLinks } from '@/lib/content/piece-chat-link'

type Row = Record<string, unknown>

/** A tiny in-memory PostgREST: eq / in / lte / order / limit / maybeSingle over plain rows. */
function fakeClient(tables: Record<string, Row[]>): SupabaseClient {
  const read = (row: Row, path: string): unknown => {
    const [col, key] = path.split('->>')
    const value = row[col]
    return key ? (value as Row | null)?.[key] : value
  }
  function builder(table: string) {
    let rows = [...(tables[table] ?? [])]
    let limit: number | null = null
    const api = {
      select: () => api,
      eq: (path: string, value: unknown) => { rows = rows.filter((r) => read(r, path) === value); return api },
      in: (path: string, values: unknown[]) => { rows = rows.filter((r) => values.includes(read(r, path))); return api },
      lte: (path: string, value: string) => { rows = rows.filter((r) => String(read(r, path)) <= value); return api },
      order: (path: string, opts: { ascending: boolean }) => {
        rows.sort((a, b) => String(read(a, path)).localeCompare(String(read(b, path))) * (opts.ascending ? 1 : -1))
        return api
      },
      limit: (n: number) => { limit = n; return api },
      maybeSingle: async () => ({ data: (limit === null ? rows : rows.slice(0, limit))[0] ?? null, error: null }),
      then: (resolve: (v: { data: Row[]; error: null }) => unknown) =>
        resolve({ data: limit === null ? rows : rows.slice(0, limit), error: null }),
    }
    return api
  }
  return { from: (table: string) => builder(table) } as unknown as SupabaseClient
}

const WS = 'ws-1'
const VIEWER = 'user-1'
const base = { workspaceId: WS, viewerId: VIEWER, viewerVia: 'staff' as const, selectedVariantId: null }

const conversations: Row[] = [
  { id: 'conv-chat', workspace_id: WS, title: 'Rain carousel', archived_at: null, started_by: VIEWER },
  { id: 'conv-auto', workspace_id: WS, title: 'Morning routine', archived_at: null, started_by: null },
  { id: 'conv-later', workspace_id: WS, title: null, archived_at: '2026-10-02T00:00:00Z', started_by: 'someone-else' },
  { id: 'conv-other-ws', workspace_id: 'ws-2', title: 'Another client', archived_at: null, started_by: VIEWER },
]
const tasks: Row[] = [
  { id: 'task-chat', conversation_id: 'conv-chat', trigger_type: 'chat', workspace_id: WS },
  { id: 'task-auto', conversation_id: 'conv-auto', trigger_type: 'automation', workspace_id: WS },
  { id: 'task-later', conversation_id: 'conv-later', trigger_type: 'chat', workspace_id: WS },
  { id: 'task-same', conversation_id: 'conv-chat', trigger_type: 'chat', workspace_id: WS },
  { id: 'task-other-ws', conversation_id: 'conv-other-ws', trigger_type: 'chat', workspace_id: 'ws-2' },
]
const messages: Row[] = [
  { id: 'm-old', conversation_id: 'conv-chat', task_id: null, role: 'user', content: 'An older ask', created_at: '2026-10-01T09:00:00Z' },
  { id: 'm-req', conversation_id: 'conv-chat', task_id: 'task-chat', role: 'user', content: 'Make a rain carousel', created_at: '2026-10-01T10:00:00Z' },
  { id: 'm-reply', conversation_id: 'conv-chat', task_id: 'task-chat', role: 'agent', content: 'Done.', created_at: '2026-10-01T10:05:00Z' },
  { id: 'm-redo', conversation_id: 'conv-later', task_id: 'task-later', role: 'user', content: 'Redo slide 2 of the rain carousel please, with a different photo', created_at: '2026-10-02T10:00:00Z' },
]

function client(events: Row[] = []) {
  return fakeClient({ agent_conversations: conversations, agent_tasks: tasks, agent_messages: messages, agent_task_events: events })
}

describe('ENG-1002 — loadPieceChatLinks', () => {
  it('a chat-made piece links to its chat, at the request that made it', async () => {
    const links = await loadPieceChatLinks(client(), {
      ...base,
      run: { conversationId: 'conv-chat', agentTaskId: 'task-chat', createdAt: '2026-10-01T10:01:00Z' },
    })
    expect(links.madeIn).toEqual({ conversationId: 'conv-chat', title: 'Rain carousel', archived: false, canReply: true, messageId: 'm-req' })
    expect(links.latestIn).toBeNull()
  })

  it('a routine/automation piece links nowhere', async () => {
    const links = await loadPieceChatLinks(client(), {
      ...base,
      run: { conversationId: 'conv-auto', agentTaskId: 'task-auto', createdAt: '2026-10-01T10:01:00Z' },
    })
    expect(links).toEqual({ madeIn: null, latestIn: null })
  })

  it('an older piece (no task stamp) uses the run’s chat and the last request before the run', async () => {
    const links = await loadPieceChatLinks(client(), {
      ...base,
      run: { conversationId: 'conv-chat', agentTaskId: null, createdAt: '2026-10-01T09:30:00Z' },
    })
    expect(links.madeIn?.messageId).toBe('m-old')
  })

  it('an older piece in a routine’s conversation links nowhere', async () => {
    const links = await loadPieceChatLinks(client(), {
      ...base,
      run: { conversationId: 'conv-auto', agentTaskId: null, createdAt: '2026-10-01T10:01:00Z' },
    })
    expect(links.madeIn).toBeNull()
  })

  it('a stamped piece whose task row is gone falls back to the run’s chat', async () => {
    const links = await loadPieceChatLinks(client(), {
      ...base,
      run: { conversationId: 'conv-chat', agentTaskId: 'task-deleted', createdAt: '2026-10-01T10:01:00Z' },
    })
    expect(links.madeIn?.conversationId).toBe('conv-chat')
    expect(links.madeIn?.messageId).toBe('m-req')
  })

  it('never links into another workspace', async () => {
    const links = await loadPieceChatLinks(client(), {
      ...base,
      run: { conversationId: 'conv-other-ws', agentTaskId: 'task-other-ws', createdAt: '2026-10-01T10:01:00Z' },
    })
    expect(links.madeIn).toBeNull()
  })

  it('names the later chat that made the version on screen, with the reply gate and archive state', async () => {
    const events = [{ workspace_id: WS, event_type: 'piece_version_made', task_id: 'task-later', metadata: { variantId: 'v-2' }, created_at: '2026-10-02T10:03:00Z' }]
    const links = await loadPieceChatLinks(client(events), {
      ...base,
      viewerVia: 'allowlist',
      selectedVariantId: 'v-2',
      run: { conversationId: 'conv-chat', agentTaskId: 'task-chat', createdAt: '2026-10-01T10:01:00Z' },
    })
    expect(links.madeIn?.conversationId).toBe('conv-chat')
    expect(links.latestIn).toEqual({
      conversationId: 'conv-later',
      // Untitled chat: the request names it, cut like the chat list cuts it.
      title: 'Redo slide 2 of the rain carousel please, with a different p...',
      archived: true,
      canReply: false,
      messageId: 'm-redo',
    })
  })

  it('a version made in the SAME chat adds nothing; an older version on screen adds nothing', async () => {
    const events = [
      { workspace_id: WS, event_type: 'piece_version_made', task_id: 'task-same', metadata: { variantId: 'v-same' }, created_at: '2026-10-02T10:03:00Z' },
      { workspace_id: WS, event_type: 'piece_version_made', task_id: 'task-later', metadata: { variantId: 'v-2' }, created_at: '2026-10-02T10:03:00Z' },
    ]
    const run = { conversationId: 'conv-chat', agentTaskId: 'task-chat', createdAt: '2026-10-01T10:01:00Z' }
    expect((await loadPieceChatLinks(client(events), { ...base, selectedVariantId: 'v-same', run })).latestIn).toBeNull()
    expect((await loadPieceChatLinks(client(events), { ...base, selectedVariantId: 'v-1', run })).latestIn).toBeNull()
  })

  it('a routine piece changed later in chat names that chat', async () => {
    const events = [{ workspace_id: WS, event_type: 'piece_version_made', task_id: 'task-later', metadata: { variantId: 'v-2' }, created_at: '2026-10-02T10:03:00Z' }]
    const links = await loadPieceChatLinks(client(events), {
      ...base,
      selectedVariantId: 'v-2',
      run: { conversationId: 'conv-auto', agentTaskId: 'task-auto', createdAt: '2026-10-01T10:01:00Z' },
    })
    expect(links.madeIn).toBeNull()
    expect(links.latestIn?.conversationId).toBe('conv-later')
  })
})
