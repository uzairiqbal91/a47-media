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
  pasted: false,
}))
const alert = vi.hoisted(() => vi.fn(async () => ({ outcome: 'created' })))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: alert }))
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
      for (const name of ['select', 'eq', 'order', 'limit', 'ilike']) chain[name] = self
      chain.maybeSingle = async () => ({ data: m.existing, error: null })
      chain.insert = (row: Record<string, unknown>) => {
        m.inserted.push(row)
        return { select: () => ({ single: async () => (m.insertError ? { data: null, error: m.insertError } : { data: { ...row }, error: null }) }) }
      }
      chain.update = () => ({ eq: () => ({ eq: () => ({ select: () => ({ maybeSingle: async () => ({ data: { id: 'x' }, error: null }) }) }) }) })
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: m.pasted ? [{ content: 'here' }] : [], error: null })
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
  m.pasted = false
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
    // A refund whose outcome is unknown is never retried: the team is told.
    m.refund.mockResolvedValueOnce(false)
    expect((await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null, null, { dispatch: vi.fn() as never })).error).toMatch(/team has been told/)
    expect(alert).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ kind: 'refund_failure' }))
    // A charge an earlier crashed attempt made is never refunded blindly.
    vi.clearAllMocks()
    m.charge.mockResolvedValueOnce({ ok: true, charge: { ...CHARGE, alreadyCharged: true } })
    await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null, null, { dispatch: vi.fn() as never })
    expect(m.refund).not.toHaveBeenCalled()
    expect(alert).toHaveBeenCalledTimes(1)
  })

  it('switched off: refused, nothing charged; a link that is not a reel source, or no ask at all: refused', async () => {
    delete process.env.CHAT_REELS_ENABLED
    expect((await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null)).success).toBe(false)
    process.env.CHAT_REELS_ENABLED = 'true'
    m.pasted = true
    expect((await executeMakeReel({ post_url: 'https://www.youtube.com/watch?v=abc' }, SCOPE, service(), KEY, 'conv-1')).error).toMatch(/not an Instagram, TikTok or X video/)
    m.pasted = false
    expect((await executeMakeReel({}, SCOPE, service(), KEY, null)).error).toMatch(/Say what the reel is about/)
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('out of usage: the charge refusal is the answer, and nothing is recorded', async () => {
    m.charge.mockResolvedValueOnce({ ok: false, reason: 'out_of_usage', error: 'This client is out of usage this week.' })
    expect(await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null)).toEqual({ success: false, error: 'This client is out of usage this week.' })
    expect(m.inserted).toHaveLength(0)
  })
})

describe('a link the operator did not paste (staging, 9 Oct: the model supplied one)', () => {
  it('is ignored and the story is searched; a pasted one is used', async () => {
    await executeMakeReel({ story: 'Miracle Garden', post_url: 'https://www.instagram.com/reel/DQOS_ZQEa1h/' }, SCOPE, service(), KEY, 'conv-1', null, { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) })
    expect(m.inserted[0]).toMatchObject({ chat_request: { postUrl: null, story: 'Miracle Garden' }, source_post_url: '' })
    m.inserted = []
    m.pasted = true
    await executeMakeReel({ story: 'Miracle Garden', post_url: 'https://www.instagram.com/reel/DQOS_ZQEa1h/' }, SCOPE, service(), 'other-key', 'conv-1', null, { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) })
    expect(m.inserted[0]).toMatchObject({ chat_request: { postUrl: 'https://www.instagram.com/reel/DQOS_ZQEa1h/' }, platform: 'instagram' })
  })

  it('a pasted link with an underscore in it is still the operator\'s (staging, 9 Oct)', async () => {
    const patterns: string[] = []
    const svc = {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        for (const name of ['select', 'eq', 'limit']) chain[name] = () => chain
        chain.ilike = (_c: string, pattern: string) => { patterns.push(pattern); return chain }
        chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: table === 'agent_messages' ? [{ content: 'x' }] : [], error: null })
        return chain
      },
    } as never
    const { operatorPasted } = await import('@/lib/agent/make-reel-tool')
    expect(await operatorPasted(svc, 'conv-1', 'https://x.com/L_ThinkTank/status/1806592432856871312')).toBe(true)
    expect(patterns[0]).toBe('%/l_thinktank/status/1806592432856871312%')
  })

  it('a made-up placeholder link with a story is ignored and the story is searched (production, 10 Oct)', async () => {
    const dispatch = vi.fn(async () => ({ started: ['r'], failed: [] }))
    const result = await executeMakeReel({ story: 'Wizz Air cancels winter flights to the UAE', post_url: 'https://x.com/none/status/0', style: 'breaking-news' }, SCOPE, service(), KEY, 'conv-1', null, { dispatch })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ chat_request: { postUrl: null, story: 'Wizz Air cancels winter flights to the UAE' }, source_post_url: '' })
    expect(m.charge).toHaveBeenCalledTimes(1)
  })

  it('a made-up link that is not a reel source, with a story, is ignored too', async () => {
    const result = await executeMakeReel({ story: 'Global Village opens', post_url: 'https://www.youtube.com/watch?v=made-up' }, SCOPE, service(), KEY, 'conv-1', null, { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ chat_request: { postUrl: null } })
  })

  it('only a link with no story and not pasted: asks for one the operator pasted', async () => {
    expect((await executeMakeReel({ post_url: 'https://www.instagram.com/reel/abc/' }, SCOPE, service(), KEY, 'conv-1')).error).toMatch(/operator pasted/)
  })
})

describe('ENG-1183 — a roundup', () => {
  it('2 to 4 stories are one roundup request (charged once); more than 4 is refused before any charge', async () => {
    const dispatch = vi.fn(async () => ({ started: ['r'], failed: [] }))
    await executeMakeReel({ stories: ['Garden reopens', 'Metro line opens', 'Rain alert'] }, SCOPE, service(), KEY, 'conv-1', null, { dispatch })
    expect(m.charge).toHaveBeenCalledTimes(1)
    // ENG-1195 — 55¢ per story (Andre, 9 Oct): 3 stories, $1.65, in one charge.
    expect(m.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cents: 165 }))
    expect(m.inserted[0]).toMatchObject({ chat_request: { stories: ['Garden reopens', 'Metro line opens', 'Rain alert'], postUrl: null } })
    vi.clearAllMocks()
    expect((await executeMakeReel({ stories: ['a', 'b', 'c', 'd', 'e'] }, SCOPE, service(), 'k2', 'conv-1')).error).toMatch(/at most 4 stories/)
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('a single entry in stories is one story; stories with a link is refused before any charge', async () => {
    await executeMakeReel({ stories: ['Garden reopens'] }, SCOPE, service(), KEY, 'conv-1', null, { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) })
    expect(m.inserted[0]).toMatchObject({ chat_request: { story: 'Garden reopens' } })
    expect(m.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cents: 55 }))
    expect((m.inserted[0].chat_request as Record<string, unknown>).stories).toBeUndefined()
    vi.clearAllMocks()
    m.pasted = true
    expect((await executeMakeReel({ stories: ['a', 'b'], post_url: 'https://www.instagram.com/reel/abc/' }, SCOPE, service(), 'k3', 'conv-1')).success).toBe(false)
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('a link the model added to a roundup (not pasted) is ignored and the roundup made (staging, 9 Oct)', async () => {
    const dispatch = vi.fn(async () => ({ started: ['r'], failed: [] }))
    const result = await executeMakeReel({ stories: ['Miracle Garden reopens', 'Global Village opens'], post_url: 'https://www.youtube.com/watch?v=made-up' }, SCOPE, service(), 'k4', 'conv-1', null, { dispatch })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ chat_request: { stories: ['Miracle Garden reopens', 'Global Village opens'], postUrl: null } })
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
