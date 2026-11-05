/**
 * ENG-1936 step 2 — `find_video_stills`: only the operator's pasted YouTube link, charged before any
 * vendor call (~90¢ for 6, Andre 5 Nov), the share of missing stills refunded, everything when none
 * arrive, once per message.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
})

const m = vi.hoisted(() => ({
  charge: vi.fn(),
  refund: vi.fn(async () => undefined),
  find: vi.fn(),
  findClip: vi.fn(),
}))
vi.mock('@/lib/usage/workspace-billing', async (orig) => ({ ...(await orig<object>()), chargeAgentTool: m.charge }))
vi.mock('@/lib/ops/report-refund-failure', async (orig) => ({ ...(await orig<object>()), refundCreditsOrReport: m.refund }))
vi.mock('@/lib/content/chat-video-stills', async (orig) => ({ ...(await orig<object>()), findChatVideoStills: m.find, findClipStills: m.findClip }))

const { executeFindVideoStills } = await import('@/lib/agent/agent-tools')
const { FIND_VIDEO_STILLS_CREDIT_COST, FIND_VIDEO_STILLS_TOPIC_CREDIT_COST } = await import('@/lib/agent/tool-costs')
const { TRANSIENT_VIDEO_BUCKET } = await import('@/lib/workspace/workspace-references')

const WS = '11111111-2222-4333-8444-555555555555'
const scoped = { workspaceId: WS, actorUserId: '22222222-2222-4333-8444-555555555555' }
const URL = 'https://www.youtube.com/watch?v=D76BdIPTfGw'
const context = (urls: string[] = [URL]) => ({ agentTaskId: '33333333-2222-4333-8444-555555555555', urls: { urls: urls.map((url) => ({ url, state: 'unresolved' as const })) } })
const still = (at: number) => ({ path: `chat-stills/${WS}/abcdef0123456789/still-${at}.jpg`, at })
const found = (n: number) => ({ stills: Array.from({ length: n }, (_, i) => still(100 * (i + 1))), requested: 6, moments: [], failures: n < 6 ? [{ at: 1, reason: 'refused' }] : [], shotMap: { status: 'mapped', ms: 1 } })

beforeEach(() => {
  vi.clearAllMocks()
  m.charge.mockResolvedValue({ ok: true, charge: { cents: FIND_VIDEO_STILLS_CREDIT_COST, chargedTo: 'payer-1' } })
})

describe('find_video_stills', () => {
  it('charges ~90¢ before any vendor call, returns counts (never paths in the note) and the paths for the gallery', async () => {
    m.find.mockResolvedValue(found(6))
    const result = await executeFindVideoStills({ url: URL, start_seconds: 720, end_seconds: 900 }, scoped, {} as never, 'effect-key-1', context() as never)
    expect(FIND_VIDEO_STILLS_CREDIT_COST).toBe(90)
    expect(m.charge).toHaveBeenCalledWith({}, expect.objectContaining({ workspaceId: WS, kind: 'media', cents: 90 }))
    expect(m.charge.mock.invocationCallOrder[0]).toBeLessThan(m.find.mock.invocationCallOrder[0])
    expect(m.find).toHaveBeenCalledWith(expect.objectContaining({ startSeconds: 720, endSeconds: 900, count: 6, workspaceId: WS }))
    expect(result).toMatchObject({ success: true, data: { stills: 6, requested: 6, refunded: false } })
    expect((result as { data: { paths: unknown[] } }).data.paths).toHaveLength(6)
    expect(m.refund).not.toHaveBeenCalled()
  })

  it('refunds the share of missing stills, and everything when none arrive', async () => {
    m.find.mockResolvedValueOnce(found(3))
    await executeFindVideoStills({ url: URL }, scoped, {} as never, 'effect-key-2', context() as never)
    expect(m.refund).toHaveBeenCalledWith({}, expect.objectContaining({ publisherId: 'payer-1', amount: 45 }))
    m.refund.mockClear()
    m.find.mockResolvedValueOnce(found(0))
    const none = await executeFindVideoStills({ url: URL }, scoped, {} as never, 'effect-key-3', context() as never)
    expect(none.success).toBe(false)
    expect(m.refund).toHaveBeenCalledWith({}, expect.objectContaining({ amount: 90 }))
    m.refund.mockClear()
    m.find.mockRejectedValueOnce(new Error('boom'))
    await executeFindVideoStills({ url: URL }, scoped, {} as never, 'effect-key-4', context() as never)
    expect(m.refund).toHaveBeenCalledWith({}, expect.objectContaining({ amount: 90 }))
  })

  it('never charges a link the operator did not paste, a non-YouTube link, a backwards range, or a second ask in one message', async () => {
    expect((await executeFindVideoStills({ url: URL }, scoped, {} as never, 'k', context(['https://www.youtube.com/watch?v=other123456']) as never)).success).toBe(false)
    expect((await executeFindVideoStills({ url: 'https://vimeo.com/1' }, scoped, {} as never, 'k', context(['https://vimeo.com/1']) as never)).success).toBe(false)
    expect((await executeFindVideoStills({ url: URL, start_seconds: 900, end_seconds: 720 }, scoped, {} as never, 'k', context() as never)).success).toBe(false)
    const ctx = { ...context(), urls: { ...context().urls, videoStillsCalls: 1 } }
    expect((await executeFindVideoStills({ url: URL }, scoped, {} as never, 'k', ctx as never)).success).toBe(false)
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('a smaller ask is charged its share', async () => {
    m.find.mockResolvedValue(found(3))
    await executeFindVideoStills({ url: URL, count: 3 }, scoped, {} as never, 'effect-key-5', context() as never)
    expect(m.charge).toHaveBeenCalledWith({}, expect.objectContaining({ cents: 45 }))
  })

  it('a pasted TikTok, Instagram or X clip takes the clip reader, at the same price; a different clip is never charged', async () => {
    const TIKTOK = 'https://www.tiktok.com/@someone/video/7400000000000000001'
    m.findClip.mockResolvedValue(found(6))
    const result = await executeFindVideoStills({ url: TIKTOK }, scoped, {} as never, 'effect-key-6', context([TIKTOK]) as never)
    expect(result).toMatchObject({ success: true, data: { stills: 6 } })
    expect(m.findClip).toHaveBeenCalledWith(expect.objectContaining({ workspaceId: WS, count: 6 }))
    expect(m.find).not.toHaveBeenCalled()
    expect(m.charge).toHaveBeenCalledWith({}, expect.objectContaining({ cents: 90 }))
    m.charge.mockClear()
    const other = await executeFindVideoStills({ url: TIKTOK }, scoped, {} as never, 'k', context(['https://www.tiktok.com/@someone/video/7400000000000000002']) as never)
    expect(other.success).toBe(false)
    expect(m.charge).not.toHaveBeenCalled()
  })

  it('ENG-1941 — a topic ask costs $1.50 and is passed on; times given win over a topic (90¢)', async () => {
    m.find.mockResolvedValue({ ...found(6), topic: { found: true, start: 1180, end: 1260, quote: 'we meet once a year' } })
    expect(FIND_VIDEO_STILLS_TOPIC_CREDIT_COST).toBe(150)
    const result = await executeFindVideoStills({ url: URL, topic: 'his annual family wealth meetings' }, scoped, {} as never, 'effect-key-7', context() as never)
    expect(m.charge).toHaveBeenCalledWith({}, expect.objectContaining({ cents: 150 }))
    expect(m.find).toHaveBeenCalledWith(expect.objectContaining({ topic: 'his annual family wealth meetings' }))
    expect(result).toMatchObject({ success: true, data: { part: { start: 1180, end: 1260 }, note: expect.stringContaining('19:40–21:00') } })
    m.charge.mockClear(); m.find.mockClear()
    await executeFindVideoStills({ url: URL, topic: 'anything', start_seconds: 720, end_seconds: 900 }, scoped, {} as never, 'effect-key-8', context() as never)
    expect(m.charge).toHaveBeenCalledWith({}, expect.objectContaining({ cents: 90 }))
    expect(m.find.mock.calls[0][0]).not.toHaveProperty('topic')
  })

  it('ENG-1941 — a topic the video never talks about refunds everything and asks for times', async () => {
    m.charge.mockResolvedValueOnce({ ok: true, charge: { cents: FIND_VIDEO_STILLS_TOPIC_CREDIT_COST, chargedTo: 'payer-1' } })
    m.find.mockResolvedValue({ stills: [], requested: 6, moments: [], failures: [{ at: 0, reason: 'x' }], shotMap: { status: 'mapped', ms: 1 }, topic: { found: false, reason: 'the transcript never talks about that' } })
    const result = await executeFindVideoStills({ url: URL, topic: 'space travel' }, scoped, {} as never, 'effect-key-9', context() as never)
    expect(m.refund).toHaveBeenCalledWith({}, expect.objectContaining({ amount: 150 }))
    expect(result).toMatchObject({ success: false, error: expect.stringContaining('could not be found') })
  })

  it('ENG-1941 — a video attached in this workspace\'s chat is cut on our side; another workspace\'s is refused', async () => {
    m.findClip.mockResolvedValue(found(6))
    const own = `${TRANSIENT_VIDEO_BUCKET}/${WS}/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.mp4`
    const result = await executeFindVideoStills({ path: own }, scoped, {} as never, 'effect-key-10', context([]) as never)
    expect(result.success).toBe(true)
    expect(m.findClip).toHaveBeenCalledWith(expect.objectContaining({ upload: { bucket: TRANSIENT_VIDEO_BUCKET, path: `${WS}/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.mp4` } }))
    m.charge.mockClear()
    const other = `${TRANSIENT_VIDEO_BUCKET}/99999999-2222-4333-8444-555555555555/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.mp4`
    expect((await executeFindVideoStills({ path: other }, scoped, {} as never, 'k', context([]) as never)).success).toBe(false)
    expect(m.charge).not.toHaveBeenCalled()
  })
})
