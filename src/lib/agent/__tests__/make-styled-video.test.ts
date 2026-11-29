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
  /** ENG-2473 — make_reel's notes that it asked about an earlier link (`agent_task_events`). */
  events: [] as Array<Record<string, unknown>>,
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
  m.events = []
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

  it('ENG-1500 — a made-up post_url is ignored AND the note says so, so the chat never warns about it', async () => {
    const dispatch = vi.fn(async () => ({ started: ['r'], failed: [] }))
    const result = await executeMakeStyledVideo({ story: 'Paris riots', post_url: 'https://www.youtube.com/shorts/madeUp1234' }, SCOPE, service(), KEY, 'conv-1', null, { dispatch })
    expect(result.success).toBe(true)
    expect((result.data as { note: string }).note).toMatch(/link you passed \(https:\/\/www\.youtube\.com\/shorts\/madeUp1234\) was not pasted by the operator, so it was ignored/)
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

  it('takes the link the model named as the reference only when the words make it a look; otherwise it is footage (production, 14 Oct)', async () => {
    const result = await executeMakeStyledVideo({ story: 'Artemis launch', reference_url: REF, post_url: REF }, SCOPE, withMessage(`A reel on Artemis in the style of ${REF}`), KEY, 'conv-1', 'task-1', { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ styled: { referenceUrl: REF, pastedUrls: [] } })
    m.inserted.length = 0
    const footage = await executeMakeStyledVideo({ story: 'Artemis launch', reference_url: REF }, SCOPE, withMessage(`A reel on Artemis ${REF}`), 'key-footage', 'conv-1', 'task-1', { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(footage.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ styled: { pastedUrls: [REF] } })
    expect((m.inserted[0].styled as { referenceUrl?: string }).referenceUrl).toBeUndefined()
  })

  it('production 14 Oct: "a video carousel about this <link>" makes the link the story, never a search for the model\'s paraphrase', async () => {
    const x = 'https://x.com/videoclaw/status/2100262282878202360'
    const result = await executeMakeStyledVideo({ format: 'carousel', brief: "A video carousel about the operator's linked X post", reference_url: x }, SCOPE, withMessage(`create a video carousel about this ${x}`), KEY, 'conv-1', 'task-1', { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(result.success).toBe(true)
    const styled = m.inserted[0].styled as { stories: string[]; brief?: string; pastedUrls: string[]; referenceUrl?: string; storyLink?: string }
    expect(styled).toMatchObject({ stories: [], pastedUrls: [x], storyLink: x })
    expect(styled.brief).toBeUndefined()
    expect(styled.referenceUrl).toBeUndefined()
    // One story's pages are held, never five stories' (the review of #1672).
    expect((m.inserted[0].styled as { hold: { cents: number } }).hold.cents).toBeLessThanOrEqual(110)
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

  function retryChat(message: string, opts: { reels?: Array<Record<string, unknown>>; pastedEarlier?: boolean }) {
    return {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        const self = () => chain
        for (const name of ['select', 'eq', 'gte', 'order', 'limit', 'like', 'lt', 'ilike']) chain[name] = self
        chain.maybeSingle = async () => ({ data: table === 'agent_tasks' ? { message, created_at: '2026-11-04T10:27:19Z' } : null, error: null })
        chain.insert = (row: Record<string, unknown>) => {
          m.inserted.push(row)
          return { select: () => ({ single: async () => ({ data: { ...row }, error: null }) }) }
        }
        chain.then = (resolve: (v: unknown) => unknown) => resolve({
          data: table === 'editorial_reels' ? (opts.reels ?? [])
            : table === 'agent_messages' && opts.pastedEarlier ? [{ content: `Make a reel in the style of ${REF}`, created_at: '2026-11-04T09:43:48Z' }]
              : [],
          error: null,
        })
        return chain
      },
    } as never
  }

  it('ENG-1890 — "try again, same style as before": the look an earlier video of this chat copied carries over', async () => {
    const reels = [{ styled: { referenceUrl: REF } }]
    const result = await executeMakeStyledVideo({ story: 'Kenn Ricci interview', reference_url: REF }, SCOPE, retryChat('Please try again. Same style reel as before.', { reels, pastedEarlier: true }), KEY, 'conv-1', 'task-1', { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(result.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ styled: { referenceUrl: REF } })
    expect((result.data as { note: string }).note).toMatch(/copies the LOOK/)
  })

  it('ENG-1890 — a look link pasted earlier that no video of this chat copied is not used, and the agent is told so', async () => {
    const result = await executeMakeStyledVideo({ story: 'Kenn Ricci interview', reference_url: REF }, SCOPE, retryChat('Please try again. Same style reel as before.', { reels: [], pastedEarlier: true }), KEY, 'conv-1', 'task-1', { dispatch: vi.fn(async () => ({ started: [], failed: [] })) })
    expect(result.success).toBe(true)
    expect((m.inserted[0].styled as { referenceUrl?: string }).referenceUrl).toBeUndefined()
    const note = (result.data as { note: string }).note
    expect(note).toMatch(/was NOT used/)
    expect(note).not.toMatch(/copies the LOOK/)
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

  it('production 14 Oct: the model naming a link as the reference does not make it one unless the words do', async () => {
    const { referenceLink } = await import('@/lib/agent/make-styled-video')
    const x = 'https://x.com/videoclaw/status/2100262282878202360'
    expect(referenceLink(`create a video carousel about this ${x}`, [x], x)).toBeNull()
    expect(referenceLink(`make a carousel in the style of ${x}`, [x], x)).toBe(x)
  })
})

describe('linkIsTheSubject (PURE)', () => {
  it('a video "about this <one X post>" has the post as its story; anything else keeps the model\'s story', async () => {
    const { linkIsTheSubject } = await import('@/lib/agent/make-styled-video')
    const x = 'https://x.com/videoclaw/status/2100262282878202360'
    const ig = 'https://www.instagram.com/reel/BBB/'
    expect(linkIsTheSubject(`create a video carousel about this ${x}`, [x])).toBe(true)
    expect(linkIsTheSubject(`make a video about this post ${x} please`, [x])).toBe(true)
    // A topic of their own, in any language, or another link (an article), or footage words: not the subject.
    expect(linkIsTheSubject(`make a carousel about the F1 title race using ${x}`, [x])).toBe(false)
    expect(linkIsTheSubject(`اصنع فيديو عن انتخابات الكويت ${x}`, [x])).toBe(false)
    expect(linkIsTheSubject(`make a carousel about this https://www.thenationalnews.com/a/b with ${x}`, [x])).toBe(false)
    // Editing words name no topic: the post is the story (staging, 15 Oct).
    expect(linkIsTheSubject(`make a reel from this clip ${x}`, [x])).toBe(true)
    expect(linkIsTheSubject(`Make a reel from this video, cut to the part that tells the story: ${x}`, [x])).toBe(true)
    expect(linkIsTheSubject(`make a reel from this clip about the F1 title race ${x}`, [x])).toBe(false)
    // Several links, or an Instagram/TikTok post (its words cannot be read): the old way.
    expect(linkIsTheSubject(`a carousel about these ${x} ${x.replace('2100', '2101')}`, [x, x.replace('2100', '2101')])).toBe(false)
    expect(linkIsTheSubject(`a video about this ${ig}`, [ig])).toBe(false)
    expect(linkIsTheSubject('make a carousel about this', [])).toBe(false)
  })
})

describe('referenceLink — a misnamed reference', () => {
  it('the model naming the subject as the reference still lets the words pick the real one', async () => {
    const { referenceLink } = await import('@/lib/agent/make-styled-video')
    const a = 'https://x.com/a/status/1'
    const b = 'https://www.instagram.com/p/BBB/'
    expect(referenceLink(`make a reel about ${a} in the style of ${b}`, [a, b], a)).toBe(b)
  })
})

describe('ENG-1297 — slides cut from ONE video (Andre, 14 Oct)', () => {
  const x = 'https://x.com/videoclaw/status/2100262282878202360'
  function chat(message: string, earlier: Array<Record<string, unknown>> = []) {
    return {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        const self = () => chain
        for (const name of ['select', 'eq', 'gte', 'order', 'limit', 'like', 'lt', 'ilike']) chain[name] = self
        chain.maybeSingle = async () => ({ data: table === 'agent_tasks' ? { message, created_at: '2026-10-14T05:00:00Z' } : null, error: null })
        chain.insert = (row: Record<string, unknown>) => {
          m.inserted.push(row)
          return { select: () => ({ single: async () => ({ data: { ...row }, error: null }) }) }
        }
        chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: table === 'editorial_reels' ? earlier : [], error: null })
        return chain
      },
    } as never
  }
  const dispatch = () => vi.fn(async () => ({ started: ['r'], failed: [] }))

  it('the video in the message: every slide a clip of it, so a 7-slide carousel holds 7 pages (no end card)', async () => {
    const result = await executeMakeStyledVideo({ format: 'carousel', slides_from_video: 7, post_url: x }, SCOPE, chat(`make a 7 slide video carousel from ${x}, each slide a different clip`), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(result.success).toBe(true)
    expect(m.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cents: 7 * 55 }))
    const styled = m.inserted[0].styled as Record<string, unknown>
    expect(styled).toMatchObject({ format: 'carousel', stories: [], pastedUrls: [x], moments: { url: x, slides: 7 }, hold: { videoPages: 7 } })
    expect(styled.storyLink).toBeUndefined()
    expect(styled.brief).toBeUndefined()
  })

  it('"make it longer" with no link: the link an earlier video of this chat was made from; never one nobody pasted', async () => {
    const earlier = [{ source_post_url: x, styled: { pastedUrls: [x], storyLink: x } }]
    const longer = await executeMakeStyledVideo({ format: 'carousel', slides_from_video: 7, post_url: x }, SCOPE, chat('make it longer', earlier), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(longer.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ styled: { moments: { url: x, slides: 7 }, pastedUrls: [x] } })
    vi.clearAllMocks()
    m.inserted = []
    const guessed = await executeMakeStyledVideo({ format: 'carousel', slides_from_video: 7, post_url: 'https://x.com/someone/status/1' }, SCOPE, chat('make it longer', earlier), 'key-2', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(guessed).toMatchObject({ success: false, error: expect.stringMatching(/say which video/) })
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('refused before charging: a slide count out of range', async () => {
    expect(await executeMakeStyledVideo({ format: 'carousel', slides_from_video: 9, post_url: x }, SCOPE, chat(x), 'key-3', 'conv-1', 'task-1', { dispatch: dispatch() })).toMatchObject({ success: false, error: expect.stringMatching(/2 to 8 slides/) })
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('ENG-1326 — a carousel of a video to FIND (no link): the slides wait for the search; never a story to research', async () => {
    vi.stubEnv('YOUTUBE_LONG_VIDEOS_ENABLED', 'true')
    try {
      const out = await executeMakeStyledVideo({ format: 'carousel', slides_from_video: 7, find_video: 'Garry Tan talk at Y Combinator, about 2 hours' }, SCOPE, chat("find Garry Tan's 2-hour YC talk and make a carousel of it"), 'key-find-slides', 'conv-1', 'task-1', { dispatch: dispatch() })
      expect(out).toMatchObject({ success: true })
      const styled = (m.inserted.at(-1) as { styled: Record<string, unknown> }).styled
      expect(styled).toMatchObject({ format: 'carousel', stories: [], pastedUrls: [], moments: { url: '', slides: 7, find: 'Garry Tan talk at Y Combinator, about 2 hours' }, hold: { videoPages: 7 } })
      expect(styled.findVideo).toBeUndefined()
    } finally {
      vi.unstubAllEnvs()
    }
    // Long videos off: a long talk is asked for as a shorter cut's link, before any charge.
    m.charge.mockClear()
    const off = await executeMakeStyledVideo({ format: 'carousel', slides_from_video: 7, find_video: 'Garry Tan talk at Y Combinator, about 2 hours' }, SCOPE, chat("find Garry Tan's 2-hour YC talk and make a carousel of it"), 'key-find-slides-off', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(off).toMatchObject({ success: false, error: expect.stringMatching(/long talk/) })
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('Andre, 15 Oct — a video to FIND (no link): searched for, never researched as news', async () => {
    const found = await executeMakeStyledVideo({ find_video: 'Garry Tan explaining how to beat Google like Amazon' }, SCOPE, chat('find that Garry Tan clip about beating Google like Amazon and make a reel'), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(found).toMatchObject({ success: true })
    const styled = (m.inserted.at(-1) as { styled: Record<string, unknown> }).styled
    expect(styled).toMatchObject({ format: 'reel', stories: [], pastedUrls: [], findVideo: 'Garry Tan explaining how to beat Google like Amazon', hold: { videoPages: 1 } })
    expect(styled.brief).toBeUndefined()
    expect((m.inserted.at(-1) as { chat_request?: { story?: string } }).chat_request?.story).toBe('Garry Tan explaining how to beat Google like Amazon')
    // A pasted link wins: the link is the video, nothing is searched for.
    vi.clearAllMocks()
    m.inserted = []
    await executeMakeStyledVideo({ find_video: 'Garry Tan talk', post_url: x }, SCOPE, chat(`make a reel from ${x}`), 'key-find-2', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect((m.inserted.at(-1) as { styled: Record<string, unknown> }).styled.findVideo).toBeUndefined()
  })

  it('Andre, 15 Oct — a LONG talk to find: ask for a shorter cut\'s link, never searched or charged (long videos are off)', async () => {
    const ask = 'And find that almost 2-hour-long video of garry tan at Y Combinator and make a highlight reel.'
    const long = await executeMakeStyledVideo({ find_video: 'Garry Tan at Y Combinator, almost 2-hour-long talk' }, SCOPE, chat(ask), 'key-long', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(long).toMatchObject({ success: false, error: expect.stringMatching(/long talk.*paste a link to a shorter cut of it \(a clip on X, TikTok or Instagram, or a YouTube Short\)/) })
    expect(m.charge).not.toHaveBeenCalled()
    expect(m.inserted).toHaveLength(0)
  })

  it('staging, 15 Oct — a pasted YouTube link: said plainly before any charge, never taken as a style', async () => {
    const yt = 'https://youtu.be/eRrc1pUY5oU'
    for (const args of [{ reference_url: yt }, { post_url: yt }, { story: 'Garry Tan highlights' }]) {
      const out = await executeMakeStyledVideo(args, SCOPE, chat(`Make a highlight reel from this Garry Tan video: ${yt}`), `key-yt-${Object.keys(args)[0]}`, 'conv-1', 'task-1', { dispatch: dispatch() })
      expect(out).toMatchObject({ success: false, error: expect.stringMatching(/YouTube video link cannot be used as footage yet.*only YouTube Shorts links can.*never treat the link as a style/) })
    }
    expect(m.charge).not.toHaveBeenCalled()
    expect(m.inserted).toHaveLength(0)
    // An X link beside it is footage as before.
    const both = await executeMakeStyledVideo({ post_url: x }, SCOPE, chat(`make a reel from ${x} (also on ${yt})`), 'key-yt-both', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(both).toMatchObject({ success: true })
  })

  it('Andre, 15 Oct — a pasted YouTube SHORT is footage, like an X, Instagram or TikTok link', async () => {
    const short = 'https://www.youtube.com/shorts/yD4hVSRanuY'
    const out = await executeMakeStyledVideo({ post_url: short }, SCOPE, chat(`make a reel from this short ${short}`), 'key-short', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: true })
    expect((m.inserted.at(-1) as { styled: Record<string, unknown> }).styled).toMatchObject({ pastedUrls: [short] })
    for (const [i, link] of ['https://www.instagram.com/reel/DeeYd64MWi2/', 'https://x.com/a16z/status/2108287764303372392', 'https://www.tiktok.com/@user/video/7300000000000000000'].entries()) {
      const pasted = await executeMakeStyledVideo({ post_url: link }, SCOPE, chat(`make a reel from ${link}`), `key-pasted-${i}`, 'conv-1', 'task-1', { dispatch: dispatch() })
      expect(pasted).toMatchObject({ success: true })
      expect((m.inserted.at(-1) as { styled: Record<string, unknown> }).styled).toMatchObject({ pastedUrls: [link] })
    }
  })

  it('Andre, 15 Oct — with long videos on, a pasted YouTube video is footage (its moment is cut); ENG-1326: its slides come from its transcript', async () => {
    vi.stubEnv('YOUTUBE_LONG_VIDEOS_ENABLED', 'true')
    try {
      const yt = 'https://youtu.be/eRrc1pUY5oU'
      const out = await executeMakeStyledVideo({ post_url: yt }, SCOPE, chat(`Make a highlight reel from this Garry Tan video: ${yt}`), 'key-yt-on', 'conv-1', 'task-1', { dispatch: dispatch() })
      expect(out).toMatchObject({ success: true })
      // Its own source: the words name the moment to cut, never a story to research (staging, 15 Oct).
      expect((m.inserted.at(-1) as { styled: Record<string, unknown> }).styled).toMatchObject({ pastedUrls: [yt], stories: [], findVideo: expect.any(String) })
      expect((m.inserted.at(-1) as { styled: Record<string, unknown> }).styled.storyLink).toBeUndefined()
      const asked = await executeMakeStyledVideo({ post_url: yt, story: "Garry Tan's best advice for founders" }, SCOPE, chat(`Make a highlight reel of Garry Tan's best advice for founders from this video: ${yt}`), 'key-yt-on-2', 'conv-2', 'task-2', { dispatch: dispatch() })
      expect(asked).toMatchObject({ success: true })
      expect((m.inserted.at(-1) as { styled: Record<string, unknown> }).styled).toMatchObject({ pastedUrls: [yt], stories: [], findVideo: "Garry Tan's best advice for founders" })
      const slides = await executeMakeStyledVideo({ format: 'carousel', slides_from_video: 6, post_url: yt }, SCOPE, chat(`make a 6 slide carousel from ${yt}`), 'key-yt-slides', 'conv-1', 'task-1', { dispatch: dispatch() })
      expect(slides).toMatchObject({ success: true })
      expect((m.inserted.at(-1) as { styled: Record<string, unknown> }).styled).toMatchObject({ pastedUrls: [yt], stories: [], moments: { url: yt, slides: 6, focus: 'make a 6 slide carousel from' } })
      // ENG-2467 — the operator's own message (links out) is kept for the slides' language; the agent's
      // English story is the focus, never the language.
      const malay = await executeMakeStyledVideo({ format: 'carousel', slides_from_video: 6, post_url: yt, story: 'A carousel reel from the operator\'s YouTube video' }, SCOPE, chat(`buat karusel 6 slaid daripada video ini ${yt}`), 'key-yt-malay', 'conv-3', 'task-3', { dispatch: dispatch() })
      expect(malay).toMatchObject({ success: true })
      expect((m.inserted.at(-1) as { styled: { moments: Record<string, unknown> } }).styled.moments).toMatchObject({ askedIn: 'buat karusel 6 slaid daripada video ini' })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('ENG-1326 — with long videos off, slides from a YouTube video are refused plainly, before any charge', async () => {
    const yt = 'https://youtu.be/eRrc1pUY5oU'
    const out = await executeMakeStyledVideo({ format: 'carousel', slides_from_video: 6, post_url: yt }, SCOPE, chat(`make a 6 slide carousel from ${yt}`), 'key-yt-off-slides', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: false, error: expect.stringMatching(/Nothing was started or charged/) })
  })

  it('ENG-1333 — "a reel about X" is a news story; only an ask to find a particular video searches for one', async () => {
    const { asksToFindVideo } = await import('@/lib/agent/make-styled-video')
    expect(asksToFindVideo('create a video reel about opus 5.5')).toBe(false)
    expect(asksToFindVideo('make a reel about the Dubai Metro blue line')).toBe(false)
    expect(asksToFindVideo('find that 2-hour Garry Tan talk at Y Combinator and make a highlight reel')).toBe(true)
    expect(asksToFindVideo("make a carousel of Karpathy's YC keynote")).toBe(true)
    expect(asksToFindVideo('a reel from the interview Anwar gave Al Jazeera')).toBe(true)
    // The model's find_video for a topic ask is researched as the story.
    const out = await executeMakeStyledVideo({ find_video: 'Opus 5.5 launch video' }, SCOPE, chat('create a video reel about opus 5.5'), 'key-opus', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: true })
    const styled = (m.inserted.at(-1) as { styled: Record<string, unknown> }).styled
    expect(styled.findVideo).toBeUndefined()
    expect(styled.stories).toEqual(['Opus 5.5 launch video'])
  })

  it('ENG-1330 — two YouTube videos are never the same post; one video\'s link forms are', async () => {
    const { postKey } = await import('@/lib/agent/make-reel-tool')
    expect(postKey('https://www.youtube.com/watch?v=z6gH_v0buUc')).not.toBe(postKey('https://www.youtube.com/watch?v=LCEmiRjPEtQ'))
    expect(postKey('https://youtu.be/LCEmiRjPEtQ')).toBe(postKey('https://www.youtube.com/watch?v=LCEmiRjPEtQ&t=30'))
    expect(postKey('https://x.com/a/status/1')).toBe('x.com/a/status/1')
  })

  it('youtubeLinkIn (PURE)', async () => {
    const { youtubeLinkIn } = await import('@/lib/agent/make-styled-video')
    expect(youtubeLinkIn('see https://youtu.be/eRrc1pUY5oU')).toBe(true)
    expect(youtubeLinkIn('https://www.youtube.com/watch?v=abc')).toBe(true)
    // A Short is footage (Andre, 15 Oct): not the link refused.
    expect(youtubeLinkIn('https://youtube.com/shorts/abc')).toBe(false)
    expect(youtubeLinkIn('https://x.com/a/status/1 and youtube is great')).toBe(false)
  })

  it('isLongTalk: hours, minutes over three, "the full talk" (PURE)', async () => {
    const { isLongTalk } = await import('@/lib/agent/make-styled-video')
    expect(isLongTalk('that almost 2-hour-long video of garry tan')).toBe(true)
    expect(isLongTalk('the one-hour keynote')).toBe(true)
    expect(isLongTalk('a 45 minute interview')).toBe(true)
    expect(isLongTalk('the full podcast episode')).toBe(true)
    expect(isLongTalk('his 2 min clip about Amazon')).toBe(false)
    expect(isLongTalk('Garry Tan clip about beating Google')).toBe(false)
  })

  it('a slide count sent with a REEL is ignored, never refused (staging, 15 Oct: carried over, refused 15 times)', async () => {
    const reel = await executeMakeStyledVideo({ format: 'reel', slides_from_video: 7, post_url: x }, SCOPE, chat(`make a reel from ${x}`), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(reel).toMatchObject({ success: true })
    const row = m.inserted.at(-1) as { styled?: { format?: string; moments?: unknown } }
    expect(row.styled?.format).toBe('reel')
    expect(row.styled?.moments).toBeUndefined()
  })

  // ENG-1336 (production, 16 Oct, task e65cb226): "make a video reel about <story>" came with a slide
  // count and no format. It was refused 14 times in a row and the turn ended with no reply.
  it.each([
    ['no format', {}],
    ['format reel', { format: 'reel' }],
  ])('a plain "video reel about <story>" with a stray slide count starts a reel on the first call (%s)', async (_label, extra) => {
    const ask = 'make a video reel about the latest Formula 1 race result this month'
    const out = await executeMakeStyledVideo({ story: 'Verstappen wins the United States Grand Prix', slides_from_video: 2, subtitles: true, ...extra }, SCOPE, chat(ask), `key-f1-${_label}`, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: true, data: { format: 'reel' } })
    const row = m.inserted.at(-1) as { styled?: { format?: string; stories?: string[]; moments?: unknown } }
    expect(row.styled).toMatchObject({ format: 'reel', stories: ['Verstappen wins the United States Grand Prix'] })
    expect(row.styled?.moments).toBeUndefined()
  })

  it('a slide count with no format and no video to cut from is a stray count, not a carousel', async () => {
    const out = await executeMakeStyledVideo({ story: 'Apple ships the M6 MacBook', slides_from_video: 3 }, SCOPE, chat('make a video about the new M6 MacBook'), 'key-stray', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: true, data: { format: 'reel' } })
  })

  it('an Instagram reel link with a slide count and no format is the one-video carousel (review of #1778)', async () => {
    const ig = 'https://www.instagram.com/reel/DVBOpRPgc9Q/'
    const out = await executeMakeStyledVideo({ slides_from_video: 5, post_url: ig }, SCOPE, chat(`5 slides from ${ig}`), 'key-ig-slides', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: true, data: { format: 'carousel' } })
    expect(m.inserted.at(-1)).toMatchObject({ styled: { format: 'carousel', moments: { slides: 5 } } })
  })

  it('"now make 6 slides of it" with no link stays a carousel and asks for the video, never charging a reel (review of #1778)', async () => {
    const out = await executeMakeStyledVideo({ slides_from_video: 6, story: 'Karpathy on agents' }, SCOPE, chat('now make 6 slides of it'), 'key-follow-up', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: false, error: expect.stringMatching(/say which video to cut the slides from/) })
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('a slide count with no format still makes the one-video carousel when the operator gives the video', async () => {
    const out = await executeMakeStyledVideo({ slides_from_video: 5, post_url: x }, SCOPE, chat(`5 slides from ${x}`), 'key-implicit', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: true, data: { format: 'carousel' } })
    expect(m.inserted.at(-1)).toMatchObject({ styled: { format: 'carousel', moments: { url: x, slides: 5 } } })
  })
})

describe('asksForReel (PURE)', () => {
  it('reads a reel ask, never a carousel or slides one, and never a link', async () => {
    const { asksForReel } = await import('@/lib/agent/make-styled-video')
    expect(asksForReel('make a video reel about the latest Formula 1 race result this month')).toBe(true)
    expect(asksForReel('Make a reel from this clip: https://x.com/a/status/1')).toBe(true)
    expect(asksForReel('turn this into reels')).toBe(true)
    expect(asksForReel('make a 6 slide carousel from this video')).toBe(false)
    expect(asksForReel('a reel or a carousel, whichever fits')).toBe(false)
    expect(asksForReel('make a video about the M6 MacBook')).toBe(false)
    // Review of #1778: an Instagram link's /reel/ is the source, and "reel" can name the source video.
    expect(asksForReel('5 slides from https://www.instagram.com/reel/DVBOpRPgc9Q/')).toBe(false)
    expect(asksForReel('make 6 slides from that reel')).toBe(false)
    expect(asksForReel('not a reel, cut 5 slides from it')).toBe(false)
  })
})

describe('ENG-1380 — a highlight reel of a pasted X, Instagram or TikTok video (production, 16 and 18 Oct)', () => {
  const x = 'https://x.com/cb_doge/status/2110915288296575280'
  function chat(message: string) {
    return {
      from: (table: string) => {
        const chain: Record<string, unknown> = {}
        const self = () => chain
        for (const name of ['select', 'eq', 'gte', 'order', 'limit', 'like', 'lt']) chain[name] = self
        chain.maybeSingle = async () => ({ data: table === 'agent_tasks' ? { message, created_at: '2026-10-18T09:26:00Z' } : null, error: null })
        chain.insert = (row: Record<string, unknown>) => {
          m.inserted.push(row)
          return { select: () => ({ single: async () => ({ data: { ...row }, error: null }) }) }
        }
        chain.then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null })
        return chain
      },
    } as never
  }
  const dispatch = () => vi.fn(async () => ({ started: ['r'], failed: [] }))
  const lastStyled = () => (m.inserted.at(-1) as { styled: Record<string, unknown> }).styled

  it('a pasted-video highlight request is made from the video alone: no story to research as news', async () => {
    const out = await executeMakeStyledVideo({ story: "A highlight reel from the operator's linked X video", post_url: x, style: 'My Evolving style' }, SCOPE, chat(`create a highlight reel from this video: ${x}`), 'key-1380-x', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: true })
    // The planner's find-a-video branch: the pasted clip is the footage and its own source, never researched.
    expect(lastStyled()).toMatchObject({ format: 'reel', stories: [], pastedUrls: [x], findVideo: "A highlight reel from the operator's linked X video" })
    expect(lastStyled().storyLink).toBeUndefined()
    expect(lastStyled().brief).toBeUndefined()
    expect(m.charge).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ cents: 55 }))
  })

  it('ENG-1835 — a pasted video plus "teaser … quick cuts" is a trailer: 8 cuts asked, 30 s with its end card, one reel\'s 55¢', async () => {
    const out = await executeMakeStyledVideo({ story: 'Teaser of the clip', post_url: x }, SCOPE, chat(`make a teaser of this ${x}, fast paced, quick cuts of short clips that build hype`), 'key-1835-x', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: true, data: { format: 'reel', heldCents: 55, note: expect.stringContaining('It is a trailer: 6–8 quick cuts of 2–5 seconds') } })
    // ENG-1872 (Andre, 4 Nov) — the end card plays after the 30 s of cuts.
    expect((out as unknown as { data: { note: string } }).data.note).toContain('30 seconds of cuts, then a "Watch the full episode" card')
    expect(lastStyled()).toMatchObject({ format: 'reel', pastedUrls: [x], moments: { url: x, slides: 8, highlight: { maxSeconds: 30, trailer: true } } })
    // Their own length is the trailer's.
    await executeMakeStyledVideo({ post_url: x }, SCOPE, chat(`a 45-second trailer of ${x}`), 'key-1835-x45', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(lastStyled()).toMatchObject({ moments: { highlight: { maxSeconds: 45, trailer: true } } })
  })

  it('ENG-1341 — a highlight reel is cut from the video\'s 3–5 strongest moments, inside the limit asked, for one reel\'s 55¢', async () => {
    const out = await executeMakeStyledVideo({ story: 'Highlights of the clip', post_url: x }, SCOPE, chat(`create a 30 secs max highlight reel of this video ${x}`), 'key-1341-x', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: true, data: { format: 'reel', heldCents: 55, note: expect.stringContaining('highlight reel: 3–5 of the video\'s strongest moments, joined in the order they happen, 30 seconds at most') } })
    expect(lastStyled()).toMatchObject({ format: 'reel', pastedUrls: [x], findVideo: 'Highlights of the clip', hold: { videoPages: 1, cents: 55 }, moments: { url: x, slides: 5, highlight: { maxSeconds: 30 }, focus: 'create a 30 secs max highlight reel of this video' } })
    // With no length named it is 60 s.
    const ig = 'https://www.instagram.com/reel/DeeYd64MWi2/'
    await executeMakeStyledVideo({ post_url: ig }, SCOPE, chat(`make the highlights of ${ig}`), 'key-1341-ig', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(lastStyled()).toMatchObject({ pastedUrls: [ig], moments: { url: ig, highlight: { maxSeconds: 60 } } })
    // A reel of their clip with no highlight words is one clip, as before.
    await executeMakeStyledVideo({ story: 'A reel from the Instagram video the operator provided', post_url: ig }, SCOPE, chat(`make a reel with ${ig}`), 'key-1341-plain', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(lastStyled().moments).toBeUndefined()
  })

  it('ENG-1341 — "find that video and make a highlight reel": its highlights wait for the search; never a story to research', async () => {
    vi.stubEnv('YOUTUBE_LONG_VIDEOS_ENABLED', 'true')
    try {
      const ask = 'find the Tesla Roadster unveiling video and make a highlight reel of it'
      const out = await executeMakeStyledVideo({ find_video: 'Tesla Roadster unveiling event' }, SCOPE, chat(ask), 'key-1341-find', 'conv-1', 'task-1', { dispatch: dispatch() })
      expect(out).toMatchObject({ success: true })
      expect(lastStyled()).toMatchObject({ format: 'reel', stories: [], pastedUrls: [], findVideo: 'Tesla Roadster unveiling event', moments: { url: '', find: 'Tesla Roadster unveiling event', highlight: { maxSeconds: 60 } } })
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('the same for Instagram and TikTok, and whatever the model calls the story', async () => {
    for (const [i, link] of ['https://www.instagram.com/reel/DeeYd64MWi2/', 'https://www.tiktok.com/@user/video/7300000000000000000'].entries()) {
      const out = await executeMakeStyledVideo({ story: 'Highlights of the clip', post_url: link }, SCOPE, chat(`make me the highlights of this ${link}`), `key-1380-${i}`, 'conv-1', 'task-1', { dispatch: dispatch() })
      expect(out).toMatchObject({ success: true })
      expect(lastStyled()).toMatchObject({ stories: [], pastedUrls: [link], findVideo: 'Highlights of the clip' })
    }
    // No highlight words, but the model's "story" only describes the pasted video.
    const ig = 'https://www.instagram.com/reel/AAA111/'
    await executeMakeStyledVideo({ story: 'A reel from the Instagram video the operator provided', post_url: ig }, SCOPE, chat(`make a reel with ${ig}`), 'key-1380-ig', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(lastStyled()).toMatchObject({ stories: [], pastedUrls: [ig], findVideo: 'A reel from the Instagram video the operator provided' })
  })

  it('unchanged: a reel ABOUT a news story with a supporting clip is researched, and "a video about this <X post>" reads the post', async () => {
    const tt = 'https://www.tiktok.com/@f1/video/7300000000000000001'
    await executeMakeStyledVideo({ story: 'Verstappen wins the Singapore Grand Prix', post_url: tt }, SCOPE, chat(`make a reel about the Singapore Grand Prix result using this clip ${tt}`), 'key-1380-news', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(lastStyled()).toMatchObject({ stories: ['Verstappen wins the Singapore Grand Prix'], pastedUrls: [tt] })
    expect(lastStyled().findVideo).toBeUndefined()
    await executeMakeStyledVideo({ story: "A reel from the operator's X clip", post_url: x }, SCOPE, chat(`make a reel from this clip ${x}`), 'key-1380-about', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(lastStyled()).toMatchObject({ stories: [], pastedUrls: [x], storyLink: x })
    expect(lastStyled().findVideo).toBeUndefined()
  })

  it('16 Oct "try again" with no link: a story that only describes their video is refused before any charge, never researched', async () => {
    const out = await executeMakeStyledVideo({ story: 'A highlight reel from the YouTube video the operator linked earlier' }, SCOPE, chat('try again'), 'key-1380-again', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: false, error: expect.stringMatching(/Nothing was started or charged.*post_url/) })
    expect(m.charge).not.toHaveBeenCalled()
    expect(m.inserted).toHaveLength(0)
  })

  it('asksForHighlightReel and storyOnlyDescribesTheirVideo (PURE)', async () => {
    const { asksForHighlightReel, storyOnlyDescribesTheirVideo } = await import('@/lib/agent/make-styled-video')
    expect(asksForHighlightReel(`create a highlight reel from this video: ${x}`)).toBe(true)
    expect(asksForHighlightReel('the highlights of this clip please')).toBe(true)
    // "The best bits" stays a news reel with their clip (review of ENG-1341: a story was dropped unresearched).
    expect(asksForHighlightReel('a reel about the Fed rate cut using the best bits of this clip')).toBe(false)
    expect(asksForHighlightReel('make a reel about the budget and highlight the tax changes')).toBe(false)
    expect(asksForHighlightReel('make a reel from https://x.com/highlights/status/1')).toBe(false)
    expect(storyOnlyDescribesTheirVideo("A highlight reel from the operator's linked X video")).toBe(true)
    expect(storyOnlyDescribesTheirVideo('A highlight reel of the video the operator provided')).toBe(true)
    expect(storyOnlyDescribesTheirVideo('A highlight reel from the operator’s X video')).toBe(true)
    // A topic of its own, or no word pointing at their video: a real story.
    expect(storyOnlyDescribesTheirVideo("Highlights of Musk's xAI demo the operator linked")).toBe(false)
    expect(storyOnlyDescribesTheirVideo('Verstappen wins the Singapore Grand Prix')).toBe(false)
    expect(storyOnlyDescribesTheirVideo('A reel about this video')).toBe(false)
    expect(storyOnlyDescribesTheirVideo('')).toBe(false)
  })
})

describe('ENG-1348 — "make a video carousel about that": the link was pasted in an EARLIER message', () => {
  const x = 'https://x.com/videoclaw/status/2100262282878202360'
  /** The operator's earlier message carried `x`; `answered` = they answered our question about it in this turn. */
  function chat(message: string, opts: { pasted: boolean; answered: boolean }) {
    return {
      from: (table: string) => {
        const filters: Record<string, unknown> = {}
        const chain: Record<string, unknown> = {}
        for (const name of ['select', 'gte', 'order', 'limit', 'like', 'lt', 'ilike']) chain[name] = () => chain
        chain.eq = (column: string, value: unknown) => { filters[column] = value; return chain }
        chain.maybeSingle = async () => ({ data: table === 'agent_tasks' ? { message, created_at: '2026-10-20T05:00:00Z' } : null, error: null })
        chain.insert = (row: Record<string, unknown>) => {
          if (table === 'agent_task_events') { m.events.push(row); return Promise.resolve({ error: null }) }
          m.inserted.push(row)
          return { select: () => ({ single: async () => ({ data: { ...row }, error: null }) }) }
        }
        chain.then = (resolve: (v: unknown) => unknown) => {
          const rows = table !== 'agent_messages' ? []
            : filters.role === 'user' ? (opts.pasted ? [{ content: `look at this ${x}` }] : [])
              : filters.message_type === 'structured_choice' && opts.answered
                ? [{ content: `Asked and answered: Should I make the video carousel from the video you pasted earlier (${x}), or search for a clip of the story? → The video I pasted earlier` }]
                : []
          return resolve({ data: rows, error: null })
        }
        return chain
      },
    } as never
  }
  const dispatch = () => vi.fn(async () => ({ started: ['r'], failed: [] }))

  it('not asked yet: asks which video, before anything is started or charged', async () => {
    const out = await executeMakeStyledVideo({ format: 'carousel', brief: "A video carousel about the operator's linked X post", post_url: x }, SCOPE, chat('make a video carousel about that', { pasted: true, answered: false }), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: false, data: { needsOperatorChoice: true }, error: expect.stringContaining('make the video carousel from the video you pasted earlier') })
    expect(m.charge).not.toHaveBeenCalled()
    expect(m.inserted).toHaveLength(0)
  // ENG-2473 — the question is noted on this task, so a "yes" in any language is known to answer it.
    expect(m.events).toEqual([expect.objectContaining({ task_id: 'task-1', workspace_id: 'ws-1', event_type: 'make_reel_earlier_link_asked', event_key: 'make_reel_earlier_link:x.com/videoclaw/status/2100262282878202360' })])
  })

  it('answered: the earlier post is the story (never a style, never a search for the paraphrase)', async () => {
    const out = await executeMakeStyledVideo({ format: 'carousel', brief: "A video carousel about the operator's linked X post", post_url: x }, SCOPE, chat('make a video carousel about that', { pasted: true, answered: true }), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out.success).toBe(true)
    const styled = m.inserted[0].styled as { stories: string[]; brief?: string; pastedUrls: string[]; referenceUrl?: string; storyLink?: string }
    expect(styled).toMatchObject({ stories: [], pastedUrls: [x], storyLink: x })
    expect(styled.brief).toBeUndefined()
    expect(styled.referenceUrl).toBeUndefined()
  })

  it('answered in a new message ("yes, that one"): still the story, never researched', async () => {
    const out = await executeMakeStyledVideo({ format: 'carousel', brief: "A video carousel about the operator's linked X post", post_url: x }, SCOPE, chat('yes, the one I pasted earlier', { pasted: true, answered: true }), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ styled: { stories: [], pastedUrls: [x], storyLink: x } })
    expect((m.inserted[0].styled as { brief?: string }).brief).toBeUndefined()
  })

  it('a story of its own keeps the earlier post as its clip, and is researched', async () => {
    const out = await executeMakeStyledVideo({ format: 'carousel', brief: 'VideoClaw raises a seed round', post_url: x }, SCOPE, chat('yes, the one I pasted earlier', { pasted: true, answered: true }), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ styled: { pastedUrls: [x], brief: 'VideoClaw raises a seed round' } })
    expect((m.inserted[0].styled as { storyLink?: string }).storyLink).toBeUndefined()
  })

  it('a link nobody pasted is ignored, as before: the story is searched', async () => {
    const out = await executeMakeStyledVideo({ format: 'carousel', brief: 'the top 3 AI stories this week', post_url: x }, SCOPE, chat('make a video carousel of the top 3 AI stories this week', { pasted: false, answered: false }), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out.success).toBe(true)
    expect(m.inserted[0]).toMatchObject({ styled: { pastedUrls: [], brief: 'the top 3 AI stories this week' } })
    expect((m.inserted[0].styled as { storyLink?: string }).storyLink).toBeUndefined()
  })
})

describe('ENG-1348 — slides cut from a post pasted in an EARLIER message (staging, 20 Oct)', () => {
  const x = 'https://x.com/videoclaw/status/2100262282878202360'
  function chat(message: string, opts: { pasted: boolean; answered: boolean }) {
    return {
      from: (table: string) => {
        const filters: Record<string, unknown> = {}
        const chain: Record<string, unknown> = {}
        for (const name of ['select', 'gte', 'order', 'limit', 'like', 'lt', 'ilike']) chain[name] = () => chain
        chain.eq = (column: string, value: unknown) => { filters[column] = value; return chain }
        chain.maybeSingle = async () => ({ data: table === 'agent_tasks' ? { message, created_at: '2026-10-20T07:30:00Z' } : null, error: null })
        chain.insert = (row: Record<string, unknown>) => {
          m.inserted.push(row)
          return { select: () => ({ single: async () => ({ data: { ...row }, error: null }) }) }
        }
        chain.then = (resolve: (v: unknown) => unknown) => {
          const rows = table !== 'agent_messages' ? []
            : filters.role === 'user' ? (opts.pasted ? [{ content: `Saving this post for later, don't make anything yet: ${x}` }] : [])
              : filters.message_type === 'structured_choice' && opts.answered
                ? [{ content: `Asked and answered: Should I make the video carousel from the video you pasted earlier (${x}), or search for a clip of the story? → The video I pasted earlier` }]
                : []
          return resolve({ data: rows, error: null })
        }
        return chain
      },
    } as never
  }
  // The call the model really sent on staging, 20 Oct.
  const call = { story: 'A video carousel about the X post the operator saved earlier', post_url: x, stories: [], format: 'carousel', brief: 'A video carousel about the saved X post', story_count: 1, slides_from_video: 7, subtitles: true, find_video: '', reference_url: x }
  const dispatch = () => vi.fn(async () => ({ started: ['r'], failed: [] }))

  it('not asked yet: asks which video, before anything is started or charged', async () => {
    const out = await executeMakeStyledVideo(call, SCOPE, chat('make a video carousel about that', { pasted: true, answered: false }), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: false, data: { needsOperatorChoice: true }, error: expect.stringContaining('make the video carousel from the video you pasted earlier') })
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('answered: the slides are cut from that post, with no made-up focus', async () => {
    const out = await executeMakeStyledVideo(call, SCOPE, chat('make a video carousel about that', { pasted: true, answered: true }), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out.success).toBe(true)
    const styled = m.inserted[0].styled as Record<string, unknown>
    expect(styled).toMatchObject({ format: 'carousel', stories: [], pastedUrls: [x], moments: { url: x, slides: 7 } })
    expect(styled.referenceUrl).toBeUndefined()
    expect((styled.moments as { focus?: string }).focus ?? '').not.toMatch(/saved X post/)
  })

  it('a link nobody pasted is still refused', async () => {
    const out = await executeMakeStyledVideo(call, SCOPE, chat('make a video carousel about that', { pasted: false, answered: false }), KEY, 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: false, error: expect.stringMatching(/say which video/) })
    expect(m.charge).not.toHaveBeenCalled()
  })
})

describe('ENG-1834 — a podcast pasted earlier is never dropped into news research; a named window is the cut', () => {
  const YT = 'https://www.youtube.com/watch?v=EqhHiUJE8d0'
  function convo(message: string, opts: { userEarlier?: string[]; agentEarlier?: string[]; reels?: Array<Record<string, unknown>>; questions?: unknown[]; questionsAt?: string; agentWordsAt?: string; events?: Array<Record<string, unknown>> } = {}) {
    return {
      from: (table: string) => {
        const filters: Record<string, unknown> = {}
        const chain: Record<string, unknown> = {}
        const self = () => chain
        for (const name of ['select', 'gte', 'order', 'limit', 'like', 'lt', 'ilike', 'in']) chain[name] = self
        chain.eq = (col: string, val: unknown) => { filters[col] = val; return chain }
        chain.maybeSingle = async () => ({ data: table === 'agent_tasks' ? { message, created_at: '2026-11-02T12:23:38Z' } : null, error: null })
        chain.insert = (row: Record<string, unknown>) => {
          if (table === 'agent_task_events') { m.events.push(row); return Promise.resolve({ error: null }) }
          m.inserted.push(row)
          return { select: () => ({ single: async () => ({ data: { ...row }, error: null }) }) }
        }
        chain.then = (resolve: (v: unknown) => unknown) => {
          if (table === 'agent_messages' && filters.role === 'user') return resolve({ data: (opts.userEarlier ?? []).map((content) => ({ content, created_at: '2026-11-02T12:17:55Z' })), error: null })
          if (table === 'agent_messages' && filters.role === 'agent') return resolve({ data: (opts.agentEarlier ?? []).map((content) => ({ content, message_type: 'text', created_at: opts.agentWordsAt ?? '2026-11-02T12:18:00Z' })), error: null })
          if (table === 'agent_task_events') return resolve({ data: opts.events ?? [], error: null })
          if (table === 'editorial_reels') return resolve({ data: opts.reels ?? [], error: null })
          if (table === 'agent_tasks') return resolve({ data: [{ id: 'task-0' }], error: null })
          if (table === 'agent_task_questions') return resolve({ data: (opts.questions ?? []).map((questions) => ({ questions, requested_at: opts.questionsAt ?? '2026-11-02T12:18:00Z' })), error: null })
          return resolve({ data: [], error: null })
        }
        return chain
      },
    } as never
  }
  const dispatch = () => vi.fn(async () => ({ started: ['r'], failed: [] }))
  const withLong = async (fn: () => Promise<void>) => { vi.stubEnv('YOUTUBE_LONG_VIDEOS_ENABLED', 'true'); try { await fn() } finally { vi.unstubAllEnvs() } }
  const ting = { story: 'Gary Ting on why founders cannot treat a listed company as their ATM machine; use the 45:22–45:42 section' }

  it('Amna, 2 Nov — "go with the cut you propose" with no link: asked which video, nothing charged, no research', () => withLong(async () => {
    const out = await executeMakeStyledVideo(ting, SCOPE, convo('go with the cut you propose - 45.22 to 45.42', { userEarlier: [`${YT} Watch this YouTube video and pick a 20 second section`] }), 'key-1834-a', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: false, data: { needsOperatorChoice: true }, error: expect.stringContaining(YT) })
    expect(m.charge).not.toHaveBeenCalled()
    expect(m.inserted).toHaveLength(0)
  }))

  it('asked ONCE: after a question about it (in words naming it, or ask_operator without the link), no link is their choice of a search', () => withLong(async () => {
    const named = await executeMakeStyledVideo({ story: 'Bursa IPO pipeline grows' }, SCOPE, convo('search for a clip instead', { userEarlier: [`${YT} watch this`], agentEarlier: [`Should I make the reel from the video you pasted earlier (${YT}), or search?`] }), 'key-1834-b', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(named).toMatchObject({ success: true })
    const asked = await executeMakeStyledVideo({ story: 'Bursa IPO pipeline grows' }, SCOPE, convo('search', { userEarlier: [`${YT} watch this`], questions: [[{ question: 'Use the podcast you pasted earlier, or search for a clip?' }]] }), 'key-1834-b2', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(asked).toMatchObject({ success: true })
  }))

  it('ENG-2473: make_reel\'s own note is not the question; a question after it, in any language, is', () => withLong(async () => {
    const note = { event_key: `make_reel_earlier_link:youtube.com/video/eqhhiuje8d0`, created_at: '2026-11-02T12:20:00Z' }
    // Refused and noted, but the agent called again without asking anyone: asked again, never a silent search.
    const unasked = await executeMakeStyledVideo({ story: 'Bursa IPO pipeline grows' }, SCOPE, convo('go with the cut you propose', { userEarlier: [`${YT} watch this`], events: [note] }), 'key-2473-a', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(unasked).toMatchObject({ success: false, data: { needsOperatorChoice: true } })
    // A Malay question asked after the note settles it: no link now is their choice of a search.
    const asked = await executeMakeStyledVideo({ story: 'Bursa IPO pipeline grows' }, SCOPE, convo('cari klip lain', { userEarlier: [`${YT} watch this`], events: [note], questions: [[{ question: 'Gunakan podcast yang anda pautkan tadi?' }]], questionsAt: '2026-11-02T12:20:05Z' }), 'key-2473-b', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(asked).toMatchObject({ success: true })
  }))

  it('a link a video of this chat already used is not asked about again: a new story reel is researched', () => withLong(async () => {
    const out = await executeMakeStyledVideo({ story: 'Bursa IPO pipeline grows' }, SCOPE, convo('now a reel about the Bursa pipeline', { userEarlier: [`${YT} watch this`], reels: [{ chat_request: { postUrl: YT }, styled: { pastedUrls: [YT] } }] }), 'key-1834-e', 'conv-1', 'task-1', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: true })
  }))

  it('no video pasted earlier: a story reel is researched as before', async () => {
    const out = await executeMakeStyledVideo({ story: 'Bursa Malaysia IPO pipeline grows in 2026' }, SCOPE, convo('make a reel about the Bursa IPO pipeline'), 'key-1834-c', 'conv-2', 'task-2', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: true })
  })

  it('a pasted talk with a window in the OPERATOR\'s words carries it as a cut marker; a clock time in the model\'s story does not', () => withLong(async () => {
    const out = await executeMakeStyledVideo({ post_url: YT, story: 'Gary Ting on founders treating the company like an ATM' }, SCOPE, convo(`${YT} Make a 20 second reel using exactly the part from 45:21 to 45:41`), 'key-1834-d', 'conv-3', 'task-3', { dispatch: dispatch() })
    expect(out).toMatchObject({ success: true })
    expect((m.inserted.at(-1) as { styled: { findVideo?: string } }).styled.findVideo).toMatch(/\[cut 45:21–45:41\]$/)
    const clock = await executeMakeStyledVideo({ post_url: YT, story: 'trading halted from 9:30 to 9:45' }, SCOPE, convo(`${YT} make a reel of the best moment`), 'key-1834-f', 'conv-4', 'task-4', { dispatch: dispatch() })
    expect(clock).toMatchObject({ success: true })
    expect((m.inserted.at(-1) as { styled: { findVideo?: string } }).styled.findVideo).not.toMatch(/\[cut/)
  }))
})
