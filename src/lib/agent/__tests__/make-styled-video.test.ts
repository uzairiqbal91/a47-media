// @vitest-environment node
/**
 * ENG-1269 — make_reel with style-matched videos on: holds 55¢ per possible video page once (keyed
 * to the tool call), records the request and hands it to the plan step; refuses what it cannot make
 * before charging; the legacy path runs when the switch is off.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  charge: vi.fn(),
  refund: vi.fn(async (..._a: unknown[]) => true),
  existing: null as Record<string, unknown> | null,
  inserted: [] as Array<Record<string, unknown>>,
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn(async () => ({ outcome: 'created' })) }))
vi.mock('@/lib/usage/workspace-billing', () => ({ chargeAgentTool: m.charge, refundWorkspaceCharge: m.refund }))

import { executeMakeReel } from '@/lib/agent/make-reel-tool'
import { countInAsk, executeMakeStyledVideo } from '@/lib/agent/make-styled-video'

function service() {
  return {
    from: () => {
      const chain: Record<string, unknown> = {}
      const self = () => chain
      for (const name of ['select', 'eq', 'order', 'limit', 'ilike']) chain[name] = self
      chain.maybeSingle = async () => ({ data: m.existing, error: null })
      chain.insert = (row: Record<string, unknown>) => {
        m.inserted.push(row)
        return { select: () => ({ single: async () => ({ data: { ...row }, error: null }) }) }
      }
      chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
      return chain
    },
  } as never
}

const SCOPE = { workspaceId: 'ws-1', actorUserId: 'user-1' }
const KEY = 'a47-effect-sha256:styled'
const charge = (cents: number) => ({ status: 'ok', paidBy: 'client', a47Reason: null, chargedTo: 'pub-1', cents, alreadyCharged: false, usageRef: 'dd:1' })

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CHAT_REELS_ENABLED = 'true'
  process.env.STYLED_VIDEO_ENABLED = 'true'
  m.existing = null
  m.inserted = []
  m.charge.mockImplementation(async (_s: unknown, input: { cents: number }) => ({ ok: true, charge: charge(input.cents) }))
})
afterEach(() => { delete process.env.CHAT_REELS_ENABLED; delete process.env.STYLED_VIDEO_ENABLED })

describe('make_reel, style-matched', () => {
  it('holds one video page for a reel and hands the request to the plan step', async () => {
    const dispatch = vi.fn(async () => ({ started: ['r'], failed: [] }))
    const result = await executeMakeStyledVideo({ story: 'Meta\'s AI chief built Muse with under 200 people' }, SCOPE, service(), KEY, 'conv-1', null, { dispatch })
    expect(result.success).toBe(true)
    const reelId = (result.data as { reelId: string }).reelId
    expect(m.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cents: 55, dedupeId: reelId, kind: 'reel' }))
    expect(m.inserted[0]).toMatchObject({ id: reelId, origin: 'chat', chat_stage: 'planning', styled: { version: 1, format: 'reel', stories: ['Meta\'s AI chief built Muse with under 200 people'], subtitles: true, hold: { videoPages: 1, cents: 55 } } })
    expect(dispatch).toHaveBeenCalledWith(reelId, 'plan')
    expect((result.data as { note: string }).note).toMatch(/PLAN appears in this chat/)
  })

  it('holds a page per story plus the cover for a carousel, and keeps subtitles off when asked', async () => {
    const stories = ['A', 'B', 'C', 'D', 'E']
    await executeMakeStyledVideo({ format: 'carousel', stories, subtitles: false }, SCOPE, service(), KEY, null, null, { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(m.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cents: 6 * 55 }))
    expect(m.inserted[0]).toMatchObject({ styled: { format: 'carousel', stories, subtitles: false, hold: { videoPages: 6 } } })
  })

  it('records a vague brief with its story count for the planner to pick', async () => {
    await executeMakeStyledVideo({ format: 'carousel', brief: 'the top 5 tech stories this week', story_count: 5 }, SCOPE, service(), KEY, null, null, { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(m.inserted[0]).toMatchObject({ styled: { stories: [], brief: 'the top 5 tech stories this week', storyCount: 5 } })
  })

  it('a carousel given one sentence picks its stories from it, counting what was asked', async () => {
    await executeMakeStyledVideo({ format: 'carousel', stories: ['The top five tech stories this week'] }, SCOPE, service(), KEY, null, null, { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(m.inserted[0]).toMatchObject({ styled: { stories: [], brief: 'The top five tech stories this week', storyCount: 5, hold: { videoPages: 6 } } })
    await executeMakeStyledVideo({ format: 'carousel', story: 'Top five tech stories this week', brief: 'the top 5 tech stories this week' }, SCOPE, service(), 'key-2', null, null, { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(m.inserted[1]).toMatchObject({ styled: { stories: [], brief: 'the top 5 tech stories this week', storyCount: 5 } })
    expect(countInAsk('top 3 AI stories')).toBe(3)
    expect(countInAsk('tech news of 2026')).toBeUndefined()
  })

  it('refuses before charging: several stories as a reel, too many stories, or nothing to make', async () => {
    for (const args of [{ stories: ['A', 'B'] }, { format: 'carousel', stories: Array.from({ length: 9 }, (_, i) => `S${i}`) }, {}]) {
      const result = await executeMakeStyledVideo(args, SCOPE, service(), KEY, null)
      expect(result.success).toBe(false)
    }
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('a reel from a brief researches one story, whatever count was asked', async () => {
    await executeMakeStyledVideo({ brief: 'the top tech story this week', story_count: 5 }, SCOPE, service(), KEY, null, null, { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(m.inserted[0]).toMatchObject({ styled: { format: 'reel', storyCount: 1, hold: { videoPages: 1 } } })
  })

  it('a reel takes no link nobody pasted', async () => {
    await executeMakeStyledVideo({ story: 'x', post_url: 'https://x.com/someone/status/123' }, SCOPE, service(), KEY, 'conv-1', null, { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(m.inserted[0]).toMatchObject({ styled: { pastedUrls: [] }, chat_request: { postUrl: null } })
  })

  it('a replayed call finds its own request and is never charged again', async () => {
    m.existing = { id: 'r', status: 'queued' }
    const result = await executeMakeStyledVideo({ story: 'x' }, SCOPE, service(), KEY, null)
    expect(result).toMatchObject({ success: true, data: { status: 'queued' } })
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('make_reel routes here only while the switch is on', async () => {
    await executeMakeReel({ story: 'x' }, SCOPE, service(), KEY, null)
    expect(m.inserted[0]).toMatchObject({ chat_stage: 'planning' })
    delete process.env.STYLED_VIDEO_ENABLED
    m.inserted = []
    await executeMakeReel({ story: 'x' }, SCOPE, service(), `${KEY}:2`, null, null, { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(m.inserted[0]).toMatchObject({ chat_stage: 'finding' })
  })
})

describe('V11 — a reference link in the operator\'s message', () => {
  function withMessage(message: string) {
    return {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        const self = () => chain
        for (const name of ['select', 'eq', 'gte', 'order', 'limit', 'like', 'lt']) chain[name] = self
        chain.maybeSingle = async () => ({ data: table === 'agent_tasks' ? { message, created_at: '2026-10-13T08:00:00Z' } : null, error: null })
        chain.insert = (row: Record<string, unknown>) => {
          m.inserted.push(row)
          return { select: () => ({ single: async () => ({ data: { ...row }, error: null }) }) }
        }
        chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
        return chain
      },
    } as never
  }
  const REF = 'https://www.instagram.com/p/DeQN9ovlX1L/'
  const CLIP = 'https://www.tiktok.com/@nasa/video/7412345678901234567'

  it('keeps the look link out of the footage, and tells the agent the card offers to save it', async () => {
    const msg = `Make a reel about the Artemis launch using ${CLIP}, following this reference ${REF}`
    const result = await executeMakeStyledVideo({ story: 'Artemis launch' }, SCOPE, withMessage(msg), KEY, 'conv-1', 'task-1', { dispatch: vi.fn(async () => ({ started: ['r'], failed: [] })) })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ styled: { referenceUrl: REF, pastedUrls: [CLIP] }, chat_request: { postUrl: CLIP, reference: REF } })
    expect((result.data as { note: string }).note).toMatch(/copies the LOOK/)
  })

  it('takes the link the model named as the reference, and searches for footage when no other link is given', async () => {
    const result = await executeMakeStyledVideo({ story: 'Artemis launch', reference_url: REF, post_url: REF }, SCOPE, withMessage(`A reel on Artemis ${REF}`), KEY, 'conv-1', 'task-1', { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ styled: { referenceUrl: REF, pastedUrls: [] } })
  })

  it('a style the model named wins over words that look like a reference', async () => {
    await executeMakeStyledVideo({ story: 'Artemis launch', style: 'Evolving' }, SCOPE, withMessage(`Artemis, in the style of ${REF}`), KEY, 'conv-1', 'task-1', { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(m.inserted[0]).toMatchObject({ styled: { styleName: 'Evolving' } })
    expect((m.inserted[0].styled as { referenceUrl?: string }).referenceUrl).toBeUndefined()
  })

  it('names the real reason when the reference is a profile, not a post', async () => {
    const profile = 'https://www.instagram.com/evolving.ai/'
    const result = await executeMakeStyledVideo({ story: 'Artemis launch', reference_url: profile }, SCOPE, withMessage(`Artemis, make it look like ${profile}`), KEY, 'conv-1', 'task-1')
    expect(result).toMatchObject({ success: false, error: expect.stringMatching(/ONE Instagram, TikTok or X post/) })
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('ignores a reference nobody pasted (never refuses it: the model retried that 15 times), and never uses it', async () => {
    const result = await executeMakeStyledVideo({ story: 'Artemis launch', reference_url: REF, style: 'A47 News' }, SCOPE, withMessage('A reel on Artemis, in the A47 News style'), KEY, 'conv-1', 'task-1', { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ styled: { styleName: 'A47 News', pastedUrls: [] } })
    expect((m.inserted[0].styled as { referenceUrl?: string }).referenceUrl).toBeUndefined()
  })
})

describe('referenceLink (PURE)', () => {
  it('finds the one link the words introduce as a look, never footage', async () => {
    const { referenceLink } = await import('@/lib/agent/make-styled-video')
    const a = 'https://www.instagram.com/p/AAA/'
    const b = 'https://www.instagram.com/reel/BBB/'
    expect(referenceLink(`make a carousel in the style of ${a}`, [a], null)).toBe(a)
    expect(referenceLink(`make it look like ${a} using the clip ${b}`, [a, b], null)).toBe(a)
    expect(referenceLink(`make a reel from ${b}`, [b], null)).toBeNull()
    expect(referenceLink(`a reel from ${b}`, [b], 'https://www.instagram.com/p/ZZZ/')).toBeNull()
    expect(referenceLink(`following this reference: ${a}`, [a], null)).toBe(a)
    // Footage, whatever the words: a named style, "like this", a format, or the link the model named as footage.
    expect(referenceLink(`make a reel in our Evolving style from this clip ${b}`, [b], null)).toBeNull()
    expect(referenceLink(`I like this video, make a reel about it ${b}`, [b], null)).toBeNull()
    expect(referenceLink(`Make a reel in reel format from ${b}`, [b], null)).toBeNull()
    expect(referenceLink(`in the style of ${a}`, [a], null, a)).toBeNull()
  })
})
