/**
 * ENG-1658 — the agent finds a piece made earlier in THIS chat by name. The workspace's newest ten
 * rows can all be other chats' pieces, so `this_chat_only` lists the conversation's own (an inner
 * join on its runs), and a listing with no row from this chat says how to reach them.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/agent/tool-policy', () => ({ assertToolEnabled: vi.fn(async () => {}) }))

import { executeAgentTool } from '../agent-tools'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'

const WS = 'ws-1'
const CHAT = '11111111-2222-4333-8444-555555555555'

type Call = { method: string; args: unknown[] }

function makeScoped(rows: unknown[]) {
  const calls: Call[] = []
  const query = (table: string) => {
    const q: Record<string, unknown> = {}
    for (const m of ['select', 'eq', 'in', 'not', 'order', 'limit', 'single', 'maybeSingle']) {
      q[m] = (...args: unknown[]) => {
        if (table === 'content_outputs') calls.push({ method: m, args })
        return q
      }
    }
    q.then = (resolve: (v: unknown) => unknown) =>
      Promise.resolve({ data: table === 'content_outputs' ? rows : [], error: null }).then(resolve)
    return q
  }
  const client = { from: (table: string) => query(table) }
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    client: client as never,
    actorUserId: 'user-1',
    workspaceId: WS,
    via: 'owner',
  } as never)
  return { client: client as never, calls }
}

function row(id: string, conversationId: string | null, title: string | null, headline?: string) {
  return {
    id,
    review_status: 'draft',
    created_at: '2026-10-22T00:00:00Z',
    content_headline: headline ?? null,
    runs: { publisher_id: null, conversation_id: conversationId, format_specs: { spec_name: 'Carousel' }, news: title ? { title, summary: '' } : null },
  }
}

beforeEach(() => vi.clearAllMocks())

describe('ENG-1658 — list_content_feed and this chat’s own pieces', () => {
  it('this_chat_only filters on this conversation’s runs through an inner join', async () => {
    const { client, calls } = makeScoped([row('co-pm', CHAT, 'Malaysia Aluminium Prices Drop: Press Metal Impact')])

    const res = await executeAgentTool('list_content_feed', { this_chat_only: true }, WS, 'user-1', client, CHAT)

    expect(res.success).toBe(true)
    const select = calls.find((c) => c.method === 'select')?.args[0] as string
    expect(select).toContain('runs!inner(')
    expect(calls).toContainEqual({ method: 'eq', args: ['runs.conversation_id', CHAT] })
    const data = res.data as { items: Array<{ id: string; title: string; fromThisConversation: boolean }>; note?: string }
    expect(data.items).toEqual([expect.objectContaining({ id: 'co-pm', title: 'Malaysia Aluminium Prices Drop: Press Metal Impact', fromThisConversation: true })])
    expect(data.note).toBeUndefined()
  })

  it('the default listing is workspace-wide and never filters on the conversation', async () => {
    const { client, calls } = makeScoped([row('co-other', 'conv-other', 'Other')])

    await executeAgentTool('list_content_feed', {}, WS, 'user-1', client, CHAT)

    const select = calls.find((c) => c.method === 'select')?.args[0] as string
    expect(select).not.toContain('runs!inner(')
    expect(calls.some((c) => c.method === 'eq' && c.args[0] === 'runs.conversation_id')).toBe(false)
  })

  it('a workspace listing with no row from this chat says how to list this chat’s pieces', async () => {
    const { client } = makeScoped([row('co-other', 'conv-other', 'Other')])

    const res = await executeAgentTool('list_content_feed', {}, WS, 'user-1', client, CHAT)

    expect((res.data as { note?: string }).note).toMatch(/this_chat_only: true/)
  })

  it('no note when a row is from this chat, or when there is no conversation at all', async () => {
    const mine = makeScoped([row('co-pm', CHAT, 'Press Metal')])
    const withMine = await executeAgentTool('list_content_feed', {}, WS, 'user-1', mine.client, CHAT)
    expect((withMine.data as { note?: string }).note).toBeUndefined()

    const other = makeScoped([row('co-other', 'conv-other', 'Other')])
    const noChat = await executeAgentTool('list_content_feed', {}, WS, 'user-1', other.client, null)
    expect((noChat.data as { note?: string }).note).toBeUndefined()
  })

  it('this_chat_only without a conversation lists nothing and never queries', async () => {
    const { client, calls } = makeScoped([row('co-other', 'conv-other', 'Other')])

    const res = await executeAgentTool('list_content_feed', { this_chat_only: true }, WS, 'user-1', client, null)

    expect(res.success).toBe(true)
    expect((res.data as { items: unknown[] }).items).toEqual([])
    expect(calls).toHaveLength(0)
  })

  it('marks rows that share a title, so the agent asks which one instead of picking', async () => {
    const { client } = makeScoped([
      row('co-v2', CHAT, 'Press Metal Faces Margin Pressure'),
      row('co-v1', CHAT, 'press metal faces margin pressure '),
      row('co-x', CHAT, 'Another story'),
    ])

    const res = await executeAgentTool('list_content_feed', { this_chat_only: true }, WS, 'user-1', client, CHAT)

    const items = (res.data as { items: Array<{ id: string; sameTitle?: boolean }> }).items
    expect(items.find((i) => i.id === 'co-v2')?.sameTitle).toBe(true)
    expect(items.find((i) => i.id === 'co-v1')?.sameTitle).toBe(true)
    expect(items.find((i) => i.id === 'co-x')?.sameTitle).toBeUndefined()
  })

  it('a piece with no story title is named by its own headline', async () => {
    const { client } = makeScoped([row('co-v', CHAT, null, 'Dubai Mall Is Not a Mall')])

    const res = await executeAgentTool('list_content_feed', { this_chat_only: true }, WS, 'user-1', client, CHAT)

    expect((res.data as { items: Array<{ title: string }> }).items[0].title).toBe('Dubai Mall Is Not a Mall')
  })
})
