// @vitest-environment node
/**
 * ENG-1183 — a roundup reel: an opening card, then each story's clip with its own headline card,
 * every creator credited; fewer than two usable stories is no roundup (refunded).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({
  claim: vi.fn(),
  refund: vi.fn(async (..._a: unknown[]) => undefined),
  update: vi.fn(async (..._a: unknown[]) => undefined),
  settle: vi.fn(async (..._a: unknown[]) => undefined),
  create: vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ ok: true, contentOutputId: 'co-1', runId: 'run-1' })),
  del: vi.fn(async (..._a: unknown[]) => undefined),
  delStored: vi.fn(async (..._a: unknown[]) => ({ ok: true })),
  alert: vi.fn(async () => ({})),
}))
vi.mock('../chat-reel-store', () => ({ claimChatReelForMake: m.claim, refundChatReel: m.refund, settleChatReelCharge: m.settle, tellChatVideoFailed: vi.fn(async () => undefined) }))
vi.mock('../reel-store', async (orig) => ({ ...(await orig<typeof import('../reel-store')>()), updateReel: m.update }))
vi.mock('../prepare-reel', () => ({ fetchKeptSource: vi.fn(async (_s: unknown, _c: unknown, dest: string) => ({ path: dest, bytes: 10 })), recordComposeCost: vi.fn(async () => ({ provider: 'ffmpeg', externalId: 'x', costUsd: 0.001, recorded: true })) }))
vi.mock('../store-reel', () => ({ storeClipReel: vi.fn(async () => ({ videoUrl: 'https://cdn/r.mp4', thumbnailUrl: 'https://cdn/r.png', storagePath: 'p', thumbnailPath: 't', storageProvider: 'supabase' })), deleteStoredReel: m.delStored }))
vi.mock('../create-reel-output', async (orig) => ({ ...(await orig<typeof import('../create-reel-output')>()), createClipReelContentOutput: m.create }))
vi.mock('../reel-brand', () => ({ loadReelBranding: async () => ({ colors: { groundHex: '#101820', accentHex: '#f00', inkHex: '#fff' }, fontSource: 'template_default', logo: null, logoSource: 'none' }) }))
const styleRecipe = vi.hoisted(() => ({ value: null as Record<string, unknown> | null }))
vi.mock('../reel-style-store', () => ({ resolveReelStyle: async () => ({ ref: 'builtin:headline_top', template: 'headline_top', recipe: styleRecipe.value, styleId: null, name: 'H' }) }))
const subs = vi.hoisted(() => ({
  transcribe: vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ ok: true, words: [{ text: 'Hi', start: 3, end: 3.4 }], costs: [{ provider: 'fal', externalId: 'reel-1:roundup-subtitles', costUsd: 0.003, recorded: true }] })),
  track: vi.fn(async (..._a: unknown[]): Promise<Record<string, unknown>> => ({ listPath: '/tmp/subs.ffconcat', y: 1000, cues: 1, spans: [{ from: 3, to: 3.6 }] })),
}))
vi.mock('../reel-subtitles', async (orig) => {
  const { ownSubtitleSpans, wordsOutside } = await orig<typeof import('../reel-subtitles')>()
  return { transcribeReelWindow: subs.transcribe, buildSubtitleTrack: subs.track, ownSubtitleSpans, wordsOutside }
})
vi.mock('../render-brand-reel-overlay', async (orig) => ({ ...(await orig<typeof import('../render-brand-reel-overlay')>()), opaqueBounds: async () => ({ x: 65, y: 420, width: 950, height: 200 }) }))
vi.mock('../slideshow', () => ({ captionLayer: async () => Buffer.from('png') }))
vi.mock('../reel-cover', () => ({ pickCoverFrame: async () => null }))
vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), ffmpegBinaryPath: () => '/bin/ffmpeg', probeMedia: async () => ({ durationSeconds: 30, width: 1080, height: 1920, hasAudio: true }) }))
vi.mock('@/lib/storage/upload-video', () => ({ deleteVideoFromStorage: m.del }))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: m.alert }))

import { makeChatRoundup, openingTitle, roundupFilter, storyHeadline } from '../roundup'

beforeEach(() => vi.clearAllMocks())

describe('the cards', () => {
  it('a story\'s headline is its first sentence, short enough for the card; the opening says how many', () => {
    expect(storyHeadline('Dubai Miracle Garden reopens for its 15th season. It has new zones.')).toBe('Dubai Miracle Garden reopens for its 15th season')
    expect(storyHeadline('x'.repeat(120)).length).toBeLessThanOrEqual(90)
    expect(openingTitle(3)).toBe('Today: 3 stories')
  })

  it('the graph: the opening card, then each clip with ITS headline layer, joined with sound', () => {
    const graph = roundupFilter([{ width: 720, height: 1280, crop: null }, { width: 1280, height: 720, crop: { top: 0.1, bottom: 0 } }], '#101820')
    expect(graph).toContain('[0:v][1:v]overlay=0:0:shortest=1')
    expect(graph).toContain('[c1][4:v]overlay=0:0:shortest=1')
    expect(graph).toContain('[c2][6:v]overlay=0:0:shortest=1')
    expect(graph).toContain('crop=iw:trunc(ih*0.9000/2)*2:0:trunc(ih*0.1000/2)*2')
    // ENG-1322 — a wide clip sits whole on a blurred copy of itself (was the brand's ground colour).
    expect(graph).toContain('[rg1bg][rg1fg]overlay=(W-w)/2:(H-h)/2[ro1];[ro1]setsar=1')
    expect(graph).not.toContain('pad=')
    expect(graph.endsWith('[v0][a0][v1][a1][v2][a2]concat=n=3:v=1:a=1[v][a]')).toBe(true)
  })
})

describe('makeChatRoundup', () => {
  it('another slot has it: nothing happens', async () => {
    m.claim.mockResolvedValueOnce(null)
    expect(await makeChatRoundup({} as never, 'reel-1')).toEqual({ status: 'not_claimed' })
  })

  const clip = (n: number) => ({ story: `Story ${n}`, postUrl: `https://x.com/a${n}/status/1`, account: `@a${n}`, platform: 'x', source_storage_path: `u/c${n}.mp4`, source_storage_provider: 'supabase', source_video_url: `https://cdn/c${n}.mp4`, width: 1080, height: 1920, window: { startSeconds: 0, endSeconds: 20 }, sentenceEnds: [], crop: null })
  const reel = { id: 'reel-1', client_workspace_id: 'ws-1', requested_by: 'user-1', conversation_id: 'conv-1', chat_request: { roundup_clips: [clip(1), clip(2)] }, chat_charge: { status: 'ok' }, cost_refs: [] }
  const service = { from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { brand_kit_id: null } }) }) }) }) } as never

  it('made: one piece in the conversation, every creator credited, the charge settled, the stories\' clips freed', async () => {
    m.claim.mockResolvedValueOnce(reel)
    const run = vi.fn(async () => undefined)
    expect(await makeChatRoundup(service, 'reel-1', new Date(), { run })).toEqual({ status: 'ready', contentOutputId: 'co-1' })
    expect((m.create.mock.calls[0] as unknown[])[1]).toMatchObject({ conversationId: 'conv-1', headline: 'Today: 2 stories', caption: expect.stringMatching(/@a1 on X[\s\S]*@a2 on X/) })
    expect(m.settle).toHaveBeenCalledWith(expect.anything(), 'reel-1', 'co-1')
    expect(m.del).toHaveBeenCalledTimes(2)
    expect(m.refund).not.toHaveBeenCalled()
  })

  it('ENG-1199 — a style with subtitles: the finished roundup is transcribed once and subtitled in a second pass; its cost on the reel', async () => {
    styleRecipe.value = { ...(await import('../reel-style-recipe')).BUILT_IN_RECIPES.headline_top, subtitles: { show: true, style: 'lines', box: 'none', highlight: 'accent', case: 'as_written' } }
    try {
      m.claim.mockResolvedValueOnce(reel)
      const run = vi.fn(async () => undefined)
      expect(await makeChatRoundup(service, 'reel-1', new Date(), { run })).toEqual({ status: 'ready', contentOutputId: 'co-1' })
      expect(subs.transcribe).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ startSeconds: 0, externalId: 'reel-1:roundup-subtitles' }))
      // Placed clear of the stories' headlines.
      expect((subs.track.mock.calls[0] as unknown[])[0]).toMatchObject({ avoid: { boxes: [{ y: 420 }, { y: 420 }] } })
      expect(run).toHaveBeenCalledTimes(2)
      // ENG-1861: the render says its frame rate; after concat, ffmpeg 7 would otherwise encode at 25 fps.
      expect(((run.mock.calls[0] as unknown as [string[]])[0]).join(' ')).toContain('-r 30 -c:v libx264')
      expect(((run.mock.calls[1] as unknown as [string[]])[0]).join(' ')).toContain('-f concat -safe 0 -i /tmp/subs.ffconcat')
      const ready = (m.update.mock.calls as unknown as Array<[unknown, string, Record<string, unknown>]>).find((c) => c[2].status === 'ready')!
      expect(JSON.stringify(ready[2].cost_refs)).toContain('reel-1:roundup-subtitles')
      // A failed transcription posts the roundup without subtitles.
      vi.clearAllMocks()
      m.claim.mockResolvedValueOnce(reel)
      subs.transcribe.mockResolvedValueOnce({ ok: false, reason: 'HTTP 500' })
      const run2 = vi.fn(async () => undefined)
      expect(await makeChatRoundup(service, 'reel-1', new Date(), { run: run2 })).toMatchObject({ status: 'ready' })
      expect(run2).toHaveBeenCalledTimes(1)
      // No room for the overlay pass and the store after it: the plain roundup (review, 9 Oct).
      vi.clearAllMocks()
      m.claim.mockResolvedValueOnce(reel)
      const run3 = vi.fn(async () => undefined)
      const tight = Date.now() + 90_000 + 40_000 + 76_000
      expect(await makeChatRoundup(service, 'reel-1', new Date(), { run: run3, deadlineMs: tight })).toMatchObject({ status: 'ready' })
      expect(run3.mock.calls.length).toBeLessThanOrEqual(2)
    } finally {
      styleRecipe.value = null
    }
  })

  it('ENG-1294 — ours are left off over a story clip with its own subtitles (review of #1680)', async () => {
    styleRecipe.value = { ...(await import('../reel-style-recipe')).BUILT_IN_RECIPES.headline_top, subtitles: { show: true, style: 'lines', box: 'none', highlight: 'accent', case: 'as_written' } }
    try {
      // The one word heard (3–3.4 s) is in the first story's clip, right after the 2 s opening.
      m.claim.mockResolvedValueOnce({ ...reel, chat_request: { roundup_clips: [{ ...clip(1), ownSubtitles: true }, clip(2)] } })
      const run = vi.fn(async () => undefined)
      expect(await makeChatRoundup(service, 'reel-1', new Date(), { run })).toMatchObject({ status: 'ready' })
      expect(subs.track).not.toHaveBeenCalled()
      expect(run).toHaveBeenCalledTimes(1)
      // Without it, the same word is ours to draw.
      vi.clearAllMocks()
      m.claim.mockResolvedValueOnce(reel)
      await makeChatRoundup(service, 'reel-1', new Date(), { run: vi.fn(async () => undefined) })
      expect((subs.track.mock.calls[0] as unknown[])[0]).toMatchObject({ words: [{ text: 'Hi', start: 3, end: 3.4 }] })
    } finally {
      styleRecipe.value = null
    }
  })

  it('a failure AFTER the piece exists never refunds it (escalated instead)', async () => {
    m.claim.mockResolvedValueOnce(reel)
    m.settle.mockRejectedValueOnce(new Error('write failed'))
    expect(await makeChatRoundup(service, 'reel-1', new Date(), { run: vi.fn(async () => undefined) })).toEqual({ status: 'ready', contentOutputId: 'co-1' })
    expect(m.refund).not.toHaveBeenCalled()
    expect(m.alert).toHaveBeenCalled()
    // The record is tried again, so the stale sweep never finds it 'making' with no piece.
    expect(m.settle).toHaveBeenCalledTimes(2)
    expect(m.update).toHaveBeenCalledWith(expect.anything(), 'reel-1', expect.objectContaining({ status: 'ready' }))
  })

  it('a failure BEFORE the piece: the stored video deleted, the clips freed, refunded', async () => {
    m.claim.mockResolvedValueOnce(reel)
    m.create.mockResolvedValueOnce({ ok: false, reason: 'db' })
    expect(await makeChatRoundup(service, 'reel-1', new Date(), { run: vi.fn(async () => undefined) })).toMatchObject({ status: 'failed' })
    expect(m.delStored).toHaveBeenCalledTimes(1)
    expect(m.del).toHaveBeenCalledTimes(2)
    expect(m.refund).toHaveBeenCalledTimes(1)
  })

  it('no time left to render: not started, refunded', async () => {
    m.claim.mockResolvedValueOnce(reel)
    const run = vi.fn()
    expect(await makeChatRoundup(service, 'reel-1', new Date(), { run, deadlineMs: Date.now() + 30_000 })).toMatchObject({ status: 'failed', reason: expect.stringMatching(/no time/) })
    expect(run).not.toHaveBeenCalled()
  })

  it('fewer than two stories with a clip: failed and refunded', async () => {
    m.claim.mockResolvedValueOnce({ id: 'reel-1', requested_by: 'u', chat_request: { roundup_clips: [{ story: 'one' }] }, chat_charge: { status: 'ok' } })
    expect(await makeChatRoundup({} as never, 'reel-1')).toMatchObject({ status: 'failed' })
    expect(m.refund).toHaveBeenCalledTimes(1)
  })
})
