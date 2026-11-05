/**
 * ENG-1936 step 2 — stills from a pasted YouTube video for the chat: different shots in the range,
 * stored under the workspace, bounded by the deadline, never thrown.
 */
// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import { findChatVideoStills, isChatStillPath, chatStillsPrefix, linesFromWords, topicRange } from '@/lib/content/chat-video-stills'
import { groupShots, rangeMoments, type ShotFrame } from '@/lib/content/video-shot-map'

const WS = '11111111-2222-4333-8444-555555555555'
const hash = (n: number) => '0'.repeat(n * 16) + '1'.repeat(16) + '0'.repeat(64 - n * 16 - 16)
/** Frames every 10 s: shot 0 at 0–50 s, shot 1 at 60–100 s, shot 2 at 110–170 s, shot 0 again at 180–200 s. */
const frames: ShotFrame[] = Array.from({ length: 21 }, (_, i) => ({ index: i, at: i * 10, hash: hash(i < 6 || i >= 18 ? 0 : i < 11 ? 1 : 2), flat: false }))

describe('rangeMoments', () => {
  it('one moment per shot inside the range, the shots most on screen first, then spread', () => {
    const shots = groupShots(frames)
    // The whole video: three shots → three moments (each the middle of its longest run there), the rest spread.
    const all = rangeMoments({ shots, frames, labels: new Map(), start: 0, end: 200, count: 3 })
    expect(all).toHaveLength(3)
    expect(new Set(all.map((at) => (at < 60 || at >= 180 ? 0 : at < 110 ? 1 : 2))).size).toBe(3)
    // Only 60–100 s: one shot there; the other moments are spread over the range, 15 s apart.
    const part = rangeMoments({ shots, frames, labels: new Map(), start: 60, end: 100, count: 3 })
    expect(part.every((at) => at >= 60 && at <= 100)).toBe(true)
    part.forEach((at, i) => i > 0 && expect(at - part[i - 1]).toBeGreaterThanOrEqual(15))
    // "Stills of <person>": that person's shots come first, whatever their size.
    const host = shots.findIndex((sh) => sh.frames.includes(7))
    const guest = new Map(shots.map((_, i) => [i, { people: i === host ? ['David Senra'] : ['Kenn Ricci'], graphic: false }]))
    const ricci = rangeMoments({ shots, frames, labels: guest, start: 0, end: 200, count: 2, person: 'Ricci' })
    expect(ricci.every((at) => !(at >= 60 && at < 110))).toBe(true)
    // A graphic shot is never taken.
    const graphic = rangeMoments({ shots, frames, labels: new Map([[shots.findIndex((s) => s.frames.includes(12)), { people: [], graphic: true }]]), start: 110, end: 170, count: 1 })
    expect(graphic).toHaveLength(1)
    // No map at all: spread evenly.
    expect(rangeMoments({ shots: [], frames: [], labels: new Map(), start: 0, end: 600, count: 3 })).toEqual([100, 300, 500])
  })
})

describe('findChatVideoStills', () => {
  const map = { frames, shots: groupShots(frames), labels: new Map(), record: { status: 'mapped' as const, ms: 5 } }
  const deps = (over: Record<string, unknown> = {}) => ({
    readShotMap: vi.fn(async () => map),
    runSection: vi.fn(async () => ({ ok: true as const, fileUrl: 'https://api.apify.com/kv/s.mp4', runId: 'r', costUsd: 0.065 })),
    grabFrames: vi.fn(async () => [Buffer.from('jpg')]),
    frameHash: vi.fn(async () => hash(Math.floor(Math.random() * 3))),
    upload: vi.fn(async () => true),
    ...over,
  })
  const base = { url: 'https://www.youtube.com/watch?v=D76BdIPTfGw', workspaceId: WS, askKey: 'abcdef0123456789', serviceClient: {} as never, deadline: Date.now() + 60_000 }

  it('cuts one section per moment, keeps the whole frame, stores each still under the workspace', async () => {
    let n = 0
    const d = deps({ frameHash: vi.fn(async () => hash(n++ % 4)) })
    const got = await findChatVideoStills({ ...base, count: 3, deps: d as never })
    expect(d.runSection).toHaveBeenCalledTimes(3)
    expect(d.grabFrames).toHaveBeenCalledWith('https://api.apify.com/kv/s.mp4', [expect.any(Number)], { trim: { x: 0, y: 0 } })
    expect(got.stills).toHaveLength(3)
    for (const still of got.stills) {
      expect(still.path.startsWith(`${chatStillsPrefix(WS)}abcdef0123456789/still-`)).toBe(true)
      expect(isChatStillPath(still.path, WS)).toBe(true)
    }
  })

  it('drops a still that is the same picture as another; a failed section loses only itself; never throws', async () => {
    const same = deps({ frameHash: vi.fn(async () => hash(0)), runSection: vi.fn(async (_u: string, w: { startSeconds: number }) => (w.startSeconds > 150 ? { ok: false as const, code: 'vendor_error', reason: 'refused' } : { ok: true as const, fileUrl: 'https://api.apify.com/kv/s.mp4', runId: 'r', costUsd: 0.065 })) })
    const got = await findChatVideoStills({ ...base, count: 3, deps: same as never })
    expect(got.stills).toHaveLength(1)
    expect(got.failures.map((f) => f.reason)).toEqual(expect.arrayContaining(['the same picture as another still']))
    expect((await findChatVideoStills({ ...base, url: 'https://example.com/v', deps: deps() as never })).stills).toEqual([])
    expect((await findChatVideoStills({ ...base, deps: deps({ readShotMap: vi.fn(async () => { throw new Error('down') }) }) as never })).stills).toEqual([])
  })

  it('a frame that cannot be read is read once more a second later before the moment is given up', async () => {
    // The first read of every section fails; the read a second later works.
    const grab = vi.fn(async (_url: string, offsets: number[]) => (offsets[0] === 1.5 ? [null] : [Buffer.from('jpg')]))
    let h = 0
    const got = await findChatVideoStills({ ...base, count: 2, deps: deps({ grabFrames: grab, frameHash: vi.fn(async () => hash(h++ % 4)) }) as never })
    expect(got.stills).toHaveLength(2)
    expect(grab).toHaveBeenCalledTimes(4)
  })

  it('ENG-1941 — by topic: the transcript finds the part, and every section is cut inside it', async () => {
    let n = 0
    const readTranscript = vi.fn(async () => ({ ok: true as const, lines: [{ start: 0, end: 60, text: 'intro' }, { start: 100, end: 130, text: 'my children decide' }, { start: 130, end: 200, text: 'aviation' }] }))
    const pickPart = vi.fn(async () => ({ startSeconds: 100, endSeconds: 120, quote: 'my children decide' }))
    const d = deps({ readTranscript, pickPart, frameHash: vi.fn(async () => hash(n++ % 4)) })
    const got = await findChatVideoStills({ ...base, count: 3, topic: 'his children', deps: d as never })
    expect(got.topic).toEqual({ found: true, start: 80, end: 160, quote: 'my children decide' })
    const asked = d.runSection.mock.calls.map((call) => ((call as unknown[])[1] as { startSeconds: number }).startSeconds)
    expect(asked.length).toBeGreaterThan(0)
    expect(asked.every((at) => at >= 80 && at <= 160)).toBe(true)
  })

  it('ENG-1941 — a topic the transcript never talks about cuts nothing', async () => {
    const d = deps({ readTranscript: vi.fn(async () => ({ ok: true as const, lines: [{ start: 0, end: 10, text: 'hello' }] })), pickPart: vi.fn(async () => null) })
    const got = await findChatVideoStills({ ...base, topic: 'space travel', deps: d as never })
    expect(got.topic).toMatchObject({ found: false })
    expect(got.stills).toEqual([])
    expect(d.runSection).not.toHaveBeenCalled()
  })

  it('a still path is accepted only under its own workspace', () => {
    expect(isChatStillPath(`chat-stills/${WS}/abcdef0123456789/still-720.jpg`, WS)).toBe(true)
    expect(isChatStillPath(`chat-stills/${WS}/abcdef0123456789/still-720.jpg`, '99999999-2222-4333-8444-555555555555')).toBe(false)
    expect(isChatStillPath(`chat-stills/${WS}/../x/still-720.jpg`, WS)).toBe(false)
    expect(isChatStillPath(`Graphic/run/video-stills/still-720.jpg`, WS)).toBe(false)
  })
})

describe('findClipStills (a TikTok, Instagram, Facebook or X clip)', () => {
  const WS2 = '11111111-2222-4333-8444-555555555555'
  // 30 one-second samples: three shots of ten frames, each its own picture (hashes far apart).
  const shotHash = (s: number) => '0'.repeat(s * 20) + '1'.repeat(20) + '0'.repeat(64 - s * 20 - 20)
  const sample = (i: number) => Buffer.from(`f${i}`)
  const deps = (over: Record<string, unknown> = {}) => ({
    acquire: vi.fn(async () => ({ ok: true as const, path: '/tmp/clip.mp4', durationSeconds: 30 })),
    sample: vi.fn(async () => Array.from({ length: 30 }, (_, i) => sample(i))),
    grab: vi.fn(async (_p: string, at: number) => Buffer.from(`full-${at}`)),
    stats: vi.fn(async (jpeg: Buffer) => ({ hash: shotHash(Math.floor(Number(jpeg.toString().slice(1)) / 10)), stdev: 40 })),
    frameHash: vi.fn(async (jpeg: Buffer) => shotHash(Math.min(2, Math.floor(Number(jpeg.toString().split('-')[1]) / 10)))),
    labelShots: vi.fn(async () => null),
    upload: vi.fn(async () => true),
    ...over,
  })

  it('downloads once, finds the shots on our side and cuts one full-size still per shot', async () => {
    const { findClipStills } = await import('@/lib/content/chat-video-stills')
    const d = deps()
    const result = await findClipStills({ url: 'https://www.tiktok.com/@a/video/1', count: 3, workspaceId: WS2, askKey: 'abcdef0123456789', serviceClient: {} as never, deadline: Date.now() + 120_000, deps: d })
    expect(d.acquire).toHaveBeenCalledTimes(1)
    expect(result.shotMap).toMatchObject({ status: 'mapped', frames: 30, shots: 3 })
    expect(result.stills).toHaveLength(3)
    expect(new Set(result.stills.map((s) => Math.floor(s.at / 10))).size).toBe(3)
    expect(result.stills.every((s) => s.path.startsWith(`chat-stills/${WS2}/abcdef0123456789/still-`))).toBe(true)
  })

  it('a clip that will not download gives no stills and says why', async () => {
    const { findClipStills } = await import('@/lib/content/chat-video-stills')
    const result = await findClipStills({ url: 'https://x.com/a/status/1', workspaceId: WS2, askKey: 'abcdef0123456789', serviceClient: {} as never, deadline: Date.now() + 120_000, deps: deps({ acquire: vi.fn(async () => ({ ok: false as const, reason: 'private post' })) }) })
    expect(result.stills).toEqual([])
    expect(result.failures[0].reason).toBe('private post')
  })

  it('a handheld single take (every sample its own picture) is spread over the whole clip, with no label call', async () => {
    const { findClipStills } = await import('@/lib/content/chat-video-stills')
    const d = deps({
      sample: vi.fn(async () => Array.from({ length: 60 }, (_, i) => sample(i))),
      stats: vi.fn(async (jpeg: Buffer) => { const i = Number(jpeg.toString().slice(1)); let x = i * 2654435761 + 1; return { hash: Array.from({ length: 64 }, () => { x = (x * 1103515245 + 12345) % 2147483648; return x > 1073741824 ? '1' : '0' }).join(''), stdev: 40 } }),
      frameHash: vi.fn(async (jpeg: Buffer) => { const at = Number(jpeg.toString().split('-')[1]); return '0'.repeat(at) + '1'.repeat(64 - at) }),
    })
    const result = await findClipStills({ url: 'https://www.tiktok.com/@a/video/1', workspaceId: WS2, askKey: 'abcdef0123456789', serviceClient: {} as never, deadline: Date.now() + 120_000, deps: d })
    expect(d.labelShots).not.toHaveBeenCalled()
    expect(result.moments).toHaveLength(6)
    expect(Math.max(...result.moments)).toBeGreaterThan(45)
  })

  it('ENG-1941 — by topic: the clip is heard on our side and its stills come from the part found', async () => {
    const { findClipStills } = await import('@/lib/content/chat-video-stills')
    const words = Array.from({ length: 30 }, (_, i) => ({ text: i < 20 ? 'intro' : 'children', start: i, end: i + 0.5 }))
    const pickPart = vi.fn(async () => ({ startSeconds: 20, endSeconds: 24, quote: 'children children' }))
    const d = deps({ transcribe: vi.fn(async () => ({ ok: true as const, words })), pickPart })
    const result = await findClipStills({ url: 'upload:agent-chat-video/x.mp4', upload: { bucket: 'agent-chat-video', path: 'x.mp4' }, topic: 'his children', count: 2, workspaceId: WS2, askKey: 'abcdef0123456789', serviceClient: {} as never, deadline: Date.now() + 120_000, deps: d })
    expect(pickPart).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ text: expect.stringContaining('children') })]), 'his children', expect.anything())
    expect(result.topic).toMatchObject({ found: true, start: 0, end: 30 })
    expect(result.stills.length).toBeGreaterThan(0)
  })

  it('ENG-1941 — a topic the clip never talks about takes no still at all', async () => {
    const { findClipStills } = await import('@/lib/content/chat-video-stills')
    const d = deps({ transcribe: vi.fn(async () => ({ ok: true as const, words: [{ text: 'hello', start: 1, end: 1.5 }] })), pickPart: vi.fn(async () => null) })
    const result = await findClipStills({ url: 'https://www.tiktok.com/@a/video/1', topic: 'space travel', workspaceId: WS2, askKey: 'abcdef0123456789', serviceClient: {} as never, deadline: Date.now() + 120_000, deps: d })
    expect(result.stills).toEqual([])
    expect(result.topic).toMatchObject({ found: false })
    expect(d.grab).not.toHaveBeenCalled()
  })
})

describe('ENG-1941 — the part a topic names', () => {
  it('words become timed lines; a found moment becomes a padded range inside the video', () => {
    const words = [{ text: 'we', start: 0, end: 0.2 }, { text: 'meet', start: 0.3, end: 0.5 }, { text: 'yearly', start: 3, end: 3.4 }]
    expect(linesFromWords(words)).toEqual([{ start: 0, end: 0.5, text: 'we meet' }, { start: 3, end: 3.4, text: 'yearly' }])
    expect(topicRange({ startSeconds: 1200, endSeconds: 1230 }, 4000)).toEqual({ start: 1180, end: 1270 })
    expect(topicRange({ startSeconds: 5, endSeconds: 30 }, 50)).toEqual({ start: 0, end: 50 })
  })
})
