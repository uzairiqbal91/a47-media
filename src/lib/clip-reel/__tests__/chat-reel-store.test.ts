// @vitest-environment node
/**
 * ENG-1181 — a chat reel is written with no plan, as `origin: 'chat'`, with its conversation and the
 * person who asked; listing reads chat reels only.
 */
import { describe, expect, it } from 'vitest'

import { insertChatReel, listChatReels } from '../chat-reel-store'

function client() {
  const calls: Array<[string, unknown]> = []
  const chain: Record<string, unknown> = {}
  for (const name of ['select', 'eq', 'order', 'limit']) chain[name] = (...args: unknown[]) => { calls.push([name, args]); return chain }
  chain.insert = (row: unknown) => { calls.push(['insert', row]); return chain }
  chain.single = async () => ({ data: { id: 'reel-9', origin: 'chat' }, error: null })
  chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [{ id: 'reel-9' }], error: null })
  return { svc: { from: (table: string) => { calls.push(['from', table]); return chain } } as never, calls }
}

describe('chat reels', () => {
  it('are written as chat reels, never with a plan', async () => {
    const { svc, calls } = client()
    await insertChatReel(svc, { workspaceId: 'ws-1', requestedBy: 'user-1', conversationId: 'conv-1', sourcePostUrl: 'https://www.instagram.com/reel/x/', platform: 'instagram', account: '@x' })
    const row = calls.find(([name]) => name === 'insert')![1] as Record<string, unknown>
    expect(row).toMatchObject({ origin: 'chat', client_workspace_id: 'ws-1', requested_by: 'user-1', conversation_id: 'conv-1' })
    expect(row).not.toHaveProperty('plan_item_id')
    expect(row).not.toHaveProperty('plan_date')
  })

  it('a listing reads chat reels only (and one conversation\'s when asked)', async () => {
    const { svc, calls } = client()
    await listChatReels(svc, 'ws-1', 'conv-1')
    const eqs = calls.filter(([name]) => name === 'eq').map(([, args]) => args)
    expect(eqs).toEqual([['origin', 'chat'], ['client_workspace_id', 'ws-1'], ['conversation_id', 'conv-1']])
  })
})
