/**
 * ENG-1936 step 2 — stills from a pasted YouTube video for the chat: different shots in the range,
 * stored under the workspace, bounded by the deadline, never thrown.
 */
// @vitest-environment node
import { describe, expect, it, vi } from 'vitest'

import { findChatVideoStills, isChatStillPath, chatStillsPrefix } from '@/lib/content/chat-video-stills'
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

  it('a still path is accepted only under its own workspace', () => {
    expect(isChatStillPath(`chat-stills/${WS}/abcdef0123456789/still-720.jpg`, WS)).toBe(true)
    expect(isChatStillPath(`chat-stills/${WS}/abcdef0123456789/still-720.jpg`, '99999999-2222-4333-8444-555555555555')).toBe(false)
    expect(isChatStillPath(`chat-stills/${WS}/../x/still-720.jpg`, WS)).toBe(false)
    expect(isChatStillPath(`Graphic/run/video-stills/still-720.jpg`, WS)).toBe(false)
  })
})
