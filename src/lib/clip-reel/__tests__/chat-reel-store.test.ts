// @vitest-environment node
/**
 * ENG-1181 — a chat reel is written with no plan, as `origin: 'chat'`, with its conversation and the
 * person who asked; listing reads chat reels only.
 */
import { describe, expect, it, vi } from 'vitest'

import { insertChatReel, listChatReels, tellChatVideoFailed, videoFailedMessage } from '../chat-reel-store'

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

describe('Andre, 15 Oct — a chat video that stops before anything is shown says so in the chat', () => {
  const reason = 'None of the stories could be researched with dated sources. "Highlight reel from the nearly two-hour Garry Tan video": I searched going back 30 days and found nothing.'
  it('one sentence of why, whether a charge stands, what to try', () => {
    expect(videoFailedMessage('No video matching "Garry Tan talk" could be found or used on YouTube, X or TikTok. @GarryTan: Its moment could not be downloaded: YouTube had no 720p copy of that part.', 'refunded')).toBe('I couldn\'t make that video. No video matching "Garry Tan talk" could be found or used on YouTube, X or TikTok. @GarryTan: Its moment could not be downloaded: YouTube had no 720p copy of that part. You were not charged for it. To try again, paste the video\'s link, or tell me the story it should be about.')
    expect(videoFailedMessage('The clip could not be kept', null)).toMatch(/^I couldn't make that video\. The clip could not be kept You were not charged/)
    expect(videoFailedMessage(reason, 'refund_unknown')).toMatch(/If you were charged for it, the team will give it back\./)
    expect(videoFailedMessage(`${'x'.repeat(400)}.`, null)).toMatch(/x… You were not charged/)
  })

  it('written once per video, on the task and conversation that asked; none without them', async () => {
    const inserted: Array<Record<string, unknown>> = []
    const service = {
      from: vi.fn((table: string) => table === 'editorial_reels'
        ? { select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { chat_charge: { status: 'refunded' } } }) }) }) }
        : { insert: (row: Record<string, unknown>) => { inserted.push(row); return { select: () => ({ single: async () => ({ data: row, error: null }) }) } } }),
    }
    const task = '6a4a4574-4a30-4640-bc4f-fdd686ea7164'
    const WS = 'cb2926c0-0006-403f-b9ac-ff6903e46287'
    const CONV = 'dac4ff45-5f1c-4505-8657-eeb4c4dc5ea8'
    await tellChatVideoFailed(service as never, { id: 'reel-1', client_workspace_id: WS, conversation_id: CONV, chat_request: { taskId: task } }, reason)
    expect(inserted).toEqual([expect.objectContaining({ task_id: task, conversation_id: CONV, workspace_id: WS, event_key: 'video-failed:reel-1', role: 'agent', message_type: 'text', content: expect.stringMatching(/^I couldn't make that video\. None of the stories/) })])
    await tellChatVideoFailed(service as never, { id: 'reel-2', client_workspace_id: WS, conversation_id: null, chat_request: { taskId: task } }, reason)
    await tellChatVideoFailed(service as never, { id: 'reel-3', client_workspace_id: WS, conversation_id: CONV, chat_request: {} }, reason)
    expect(inserted).toHaveLength(1)
  })
})
