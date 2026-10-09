// @vitest-environment node
/**
 * ENG-1182 — the chat's make_reel: offered only where switched on; charged once (keyed to the tool
 * call, so a replay finds its reel and is never charged twice); records the request and hands it to
 * the background; refunds a reel it could not record; refuses a link that is not a reel source.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  charge: vi.fn(),
  refund: vi.fn(async (..._a: unknown[]) => true),
  existing: null as Record<string, unknown> | null,
  inserted: [] as Array<Record<string, unknown>>,
  insertError: null as { message: string } | null,
}))
vi.mock('@/lib/usage/workspace-billing', () => ({
  chargeAgentTool: m.charge,
  refundWorkspaceCharge: m.refund,
}))

import { chatReelStep, executeMakeReel, executeReelStatus } from '@/lib/agent/make-reel-tool'

function service() {
  return {
    from: () => {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      for (const name of ['select', 'eq', 'order', 'limit']) chain[name] = self
      chain.maybeSingle = async () => ({ data: m.existing, error: null })
      chain.insert = (row: Record<string, unknown>) => {
        m.inserted.push(row)
        return { select: () => ({ single: async () => (m.insertError ? { data: null, error: m.insertError } : { data: { ...row }, error: null }) }) }
      }
      chain.update = () => ({ eq: () => ({ eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: 'x' }, error: null }) }) }) }) })
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return chain
    },
  } as never
}

const SCOPE = { workspaceId: 'ws-1', actorUserId: 'user-1' }
const KEY = 'a47-effect-sha256:abc'
const CHARGE = { status: 'ok', paidBy: 'client', a47Reason: null, chargedTo: 'pub-1', cents: 55, alreadyCharged: false, usageRef: 'dd:1' }

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CHAT_REELS_ENABLED = 'true'
  m.existing = null
  m.inserted = []
  m.insertError = null
  m.charge.mockResolvedValue({ ok: true, charge: CHARGE })
})
afterEach(() => { delete process.env.CHAT_REELS_ENABLED })

describe('make_reel', () => {
  it('charges once, records the request as a chat reel in this conversation, and hands it to the find step', async () => {
    const dispatch = vi.fn(async () => ({ started: ['r'], failed: [] }))
    const result = await executeMakeReel({ story: 'Rain floods a Dubai Mall car park', style: 'breaking news' }, SCOPE, service(), KEY, 'conv-1', 'task-1', { dispatch })
    expect(result.success).toBe(true)
    const reelId = (result.data as { reelId: string }).reelId
    expect(m.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ workspaceId: 'ws-1', kind: 'reel', cents: 55, dedupeId: reelId }))
    expect(m.inserted[0]).toMatchObject({
      id: reelId, origin: 'chat', requested_by: 'user-1', conversation_id: 'conv-1', chat_stage: 'finding',
      chat_request: { story: 'Rain floods a Dubai Mall car park', postUrl: null, style: 'breaking news' },
      chat_charge: CHARGE,
    })
    expect(dispatch).toHaveBeenCalledWith(reelId, 'find')
    expect((result.data as { note: string }).note).toMatch(/only a person can approve a video/)
  })

  it('a replayed call finds its own reel and is never charged again', async () => {
    m.existing = { id: 'r', status: 'making' }
    const result = await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, 'conv-1')
    expect(result).toMatchObject({ success: true, data: { status: 'making' } })
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('a reel that could not be recorded is refunded', async () => {
    m.insertError = { message: 'db down' }
    const result = await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null, null, { dispatch: vi.fn() as never })
    // No row exists to mark, so the charge is given straight back (review: it used to be lost).
    expect(result).toMatchObject({ success: false, error: expect.stringMatching(/charge was given back/) })
    expect(m.refund).toHaveBeenCalledWith(expect.anything(), CHARGE, expect.stringMatching(/not recorded/))
    m.refund.mockResolvedValueOnce(false)
    expect((await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null, null, { dispatch: vi.fn() as never })).error).toMatch(/could not be given back/)
  })

  it('switched off: refused, nothing charged; a link that is not a reel source, or no ask at all: refused', async () => {
    delete process.env.CHAT_REELS_ENABLED
    expect((await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null)).success).toBe(false)
    process.env.CHAT_REELS_ENABLED = 'true'
    expect((await executeMakeReel({ post_url: 'https://www.youtube.com/watch?v=abc' }, SCOPE, service(), KEY, null)).error).toMatch(/not an Instagram, TikTok or X video/)
    expect((await executeMakeReel({}, SCOPE, service(), KEY, null)).error).toMatch(/Say what the reel is about/)
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('out of usage: the charge refusal is the answer, and nothing is recorded', async () => {
    m.charge.mockResolvedValueOnce({ ok: false, reason: 'out_of_usage', error: 'This client is out of usage this week.' })
    expect(await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null)).toEqual({ success: false, error: 'This client is out of usage this week.' })
    expect(m.inserted).toHaveLength(0)
  })
})

describe('reel_status', () => {
  it('the step in plain words', () => {
    expect(chatReelStep({ status: 'queued', chat_stage: 'finding' })).toBe('finding a clip')
    expect(chatReelStep({ status: 'making', chat_stage: 'making' })).toBe('making the video')
    expect(chatReelStep({ status: 'ready', chat_stage: 'making' })).toBe('ready')
    expect(chatReelStep({ status: 'failed', chat_stage: 'finding' })).toBe('failed')
  })

  it('no reel asked for yet', async () => {
    const result = await executeReelStatus({ workspaceId: 'ws-1' }, service(), 'conv-1')
    expect(result).toMatchObject({ success: true, data: { reels: [], note: expect.stringMatching(/No reel/) } })
  })
})
