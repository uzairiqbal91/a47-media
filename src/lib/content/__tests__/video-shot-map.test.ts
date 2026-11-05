/**
 * ENG-1936 step 1 — the video's camera shots, from YouTube's storyboard (read by a video-details actor),
 * so a carousel's panels show different shots of its people.
 */
import { describe, expect, it, vi } from 'vitest'

import {
  frameSeconds,
  groupShots,
  isSheetUrl,
  readShotMap,
  shotMoments,
  SHOT_MAP_ACTOR,
  SHOT_MAP_BUILD,
  SHOT_MAP_MAX_CHARGE_USD,
  SHOT_MAP_OPERATION,
  storyboardLevel,
  tileStats,
  type ShotFrame,
  type ShotLabel,
  type ShotMapDeps,
} from '@/lib/content/video-shot-map'

const zeros = '0'.repeat(64)
/** A 64-bit hash `bits` away from all zeros, in its own run of bits (so shots never blur into each other). */
const hashAt = (shot: number) => zeros.slice(0, shot * 16) + '1'.repeat(16) + zeros.slice(shot * 16 + 16)
const frame = (index: number, shot: number | 'flat', step = 10): ShotFrame => ({ index, at: index * step, hash: shot === 'flat' ? zeros : hashAt(shot % 3), flat: shot === 'flat' })

describe('pure parts', () => {
  it('takes the sharpest storyboard level up to 320 wide, all on YouTube\'s image host', () => {
    const item = {
      storyboards: [
        { width: '48', height: '27', thumbsCount: '100', columns: '10', rows: '10', interval: '0', url: ['https://i.ytimg.com/sb/x/storyboard3_L0/default.jpg?sigh=a'] },
        { width: '160', height: '90', thumbsCount: '428', columns: '5', rows: '5', interval: '10000', url: ['https://i.ytimg.com/sb/x/storyboard3_L2/M0.jpg?sigh=b'] },
        { width: '320', height: '180', thumbsCount: '428', columns: '3', rows: '3', interval: '10000', url: ['https://i.ytimg.com/sb/x/storyboard3_L3/M0.jpg?sigh=c'] },
      ],
    }
    expect(storyboardLevel(item)).toMatchObject({ width: 320, count: 428, columns: 3, rows: 3, intervalMs: 10000 })
    // A sheet address off YouTube's image host is never fetched: that level is not taken.
    expect(storyboardLevel({ storyboards: [{ ...item.storyboards[2], url: ['https://evil.example/M0.jpg'] }] })).toBeNull()
    expect(storyboardLevel({})).toBeNull()
    expect(isSheetUrl('http://i.ytimg.com/sb/x/M0.jpg')).toBe(false)
  })

  it('a frame\'s hash and flatness from one decoded sheet (the same 9×8 difference hash as a resize)', () => {
    // A 18×8 sheet of two frames: the left one bright on its left half (hash "1" where a cell beats its
    // right neighbour), the right one flat grey.
    const stride = 18
    const grey = new Uint8Array(stride * 8)
    for (let y = 0; y < 8; y++) for (let x = 0; x < 18; x++) grey[y * stride + x] = x < 4 ? 250 : x < 9 ? 10 : 128
    const left = tileStats(grey, stride, 0, 0, 9, 8)
    const right = tileStats(grey, stride, 9, 0, 9, 8)
    expect(left.hash.slice(0, 8)).toBe('00010000')
    expect(left.stdev).toBeGreaterThan(50)
    expect(right.hash).toBe('0'.repeat(64))
    expect(right.stdev).toBe(0)
  })

  it('a frame\'s second: its index times the interval, or spread over the video when the interval is 0', () => {
    expect(frameSeconds({ intervalMs: 10000, count: 428 }, 7, 4269)).toBe(70)
    expect(frameSeconds({ intervalMs: 0, count: 100 }, 10, 4269)).toBe(427)
  })

  it('groups frames into shots; a camera setup comes back, an ad block does not; flat frames are none', () => {
    // Shot 0 at frames 0–2 and again at 10–12; shot 1 once at 4–6 (an ad); shot 2 at 7 and 15.
    const frames = [frame(0, 0), frame(1, 0), frame(2, 0), frame(3, 'flat'), frame(4, 1), frame(5, 1), frame(6, 1), frame(7, 2), frame(10, 0), frame(11, 0), frame(12, 0), frame(15, 2)]
    const shots = groupShots(frames)
    expect(shots.map((s) => [s.frames, s.appearances, s.representative])).toEqual([
      [[0, 1, 2, 10, 11, 12], 2, 1],
      [[4, 5, 6], 1, 5],
      [[7, 15], 2, 7],
    ])
  })

  it('moments: the quote moments, then the people\'s recurring shots the quotes do not show — never a graphic or an ad block', () => {
    // Shots: 0 guest wide (frames 0–2, 30–32), 1 host (10–12, 40–42), 2 guest close-up (20–21, 50–51), 3 an ad (60–62, once).
    const fr = [0, 1, 2, 30, 31, 32].map((i) => frame(i, 0))
      .concat([10, 11, 12, 40, 41, 42].map((i) => ({ ...frame(i, 1) })))
      .concat([20, 21, 50, 51].map((i) => ({ ...frame(i, 2) })))
    const shots = groupShots(fr)
    const labels = new Map<number, ShotLabel>()
    shots.forEach((shot, s) => {
      const first = shot.frames[0]
      labels.set(s, first === 0 ? { people: ['Kenn Ricci'], graphic: false } : first === 10 ? { people: ['David Senra'], graphic: false } : { people: ['Ricci'], graphic: false })
    })
    // One quote moment at 5 s (the guest's wide shot): the guest's close-up (210 s, the middle of its
    // longest run) comes before the host (110 s), and the wide shot is not taken twice.
    expect(shotMoments({ shots, frames: fr, labels, wanted: ['Kenn Ricci', 'David Senra'], quoteTimes: [5], count: 2 })).toEqual([5, 210])
    expect(shotMoments({ shots, frames: fr, labels, wanted: ['Kenn Ricci', 'David Senra'], quoteTimes: [5], count: 3 })).toEqual([5, 110, 210])
    // A shot the vision call called a graphic is never taken.
    const graphic = new Map(labels)
    const closeUp = shots.findIndex((shot) => shot.frames[0] === 20)
    graphic.set(closeUp, { people: [], graphic: true })
    expect(shotMoments({ shots, frames: fr, labels: graphic, wanted: ['Kenn Ricci'], quoteTimes: [5], count: 3 })).toEqual([5, 110])
  })
})

describe('readShotMap', () => {
  const level = { width: '320', height: '180', thumbsCount: '18', columns: '3', rows: '3', interval: '10000', url: ['https://i.ytimg.com/sb/v/storyboard3_L3/M0.jpg?sigh=s', 'https://i.ytimg.com/sb/v/storyboard3_L3/M1.jpg?sigh=s'] }
  const ok = { status: 'SUCCEEDED', datasetId: 'd', costUsd: 0.0007, runId: 'run-map', indeterminate: false }
  const deps = (over: Partial<ShotMapDeps> = {}): ShotMapDeps => ({
    runActor: vi.fn(async () => ok) as never,
    readDataset: vi.fn(async () => [{ lengthSeconds: '180', storyboards: [level] }]),
    recordCost: vi.fn(async () => {}),
    escalate: vi.fn(async () => {}),
    fetchSheet: vi.fn(async () => Buffer.from('sheet')),
    // Sheet 0: shot 0 ×3, shot 1 ×3, shot 2 ×3; sheet 1: shot 0 ×3, shot 1 ×3, shot 2 ×3 — every shot recurs.
    sliceSheet: vi.fn(async (_s: Buffer, _l: unknown, n: number) => Array.from({ length: n }, (_, k) => ({ hash: hashAt(Math.floor(k / 3)), stdev: 40 }))),
    cropFrame: vi.fn(async (_s: Buffer, _l: unknown, k: number) => Buffer.from(`f${k}`)),
    labelShots: vi.fn(async (shots: Array<{ jpeg: Buffer }>) => shots.map(() => ({ people: ['Kenn Ricci'], graphic: false }))),
    ...over,
  })
  const base = { videoId: 'v', names: ['Kenn Ricci'], deadline: Date.now() + 60_000, sink: { service: {} as never, workspaceId: 'ws', runId: 'run-1' } }

  it('one pinned, capped actor run, its cost recorded; every sheet read; recurring shots named', async () => {
    const d = deps()
    const map = await readShotMap({ ...base, deps: d })
    expect(d.runActor).toHaveBeenCalledWith(SHOT_MAP_ACTOR, { videoIds: ['v'] }, expect.objectContaining({ maxChargeUsd: SHOT_MAP_MAX_CHARGE_USD, build: SHOT_MAP_BUILD }))
    expect(d.recordCost).toHaveBeenCalledWith(base.sink, ok, SHOT_MAP_OPERATION)
    expect(d.fetchSheet).toHaveBeenCalledTimes(2)
    expect('shots' in map && map.shots.length).toBe(3)
    expect('shots' in map && map.labels.size).toBe(3)
    expect(map.record).toMatchObject({ status: 'mapped', frames: 18, shots: 3, recurring: 3, labelled: 3, actor_run_id: 'run-map' })
  })

  it('a run in an unknown state: its cost recorded, escalated, never retried, no map', async () => {
    const d = deps({ runActor: vi.fn(async () => ({ ...ok, status: 'RUNNING', indeterminate: true })) as never })
    const map = await readShotMap({ ...base, deps: d })
    expect(d.runActor).toHaveBeenCalledTimes(1)
    expect(d.recordCost).toHaveBeenCalledTimes(1)
    expect(d.escalate).toHaveBeenCalledTimes(1)
    expect('shots' in map).toBe(false)
    expect(map.record).toMatchObject({ status: 'failed', reason: expect.stringMatching(/unknown state/) })
  })

  it('no storyboard, an actor that cannot start, or no time: no map, never a throw', async () => {
    expect((await readShotMap({ ...base, deps: deps({ readDataset: vi.fn(async () => [{ lengthSeconds: '180' }]) }) })).record.reason).toMatch(/no storyboard/)
    expect((await readShotMap({ ...base, deps: deps({ runActor: vi.fn(async () => { throw new Error('down') }) as never }) })).record.status).toBe('failed')
    const late = deps()
    expect((await readShotMap({ ...base, deadline: Date.now() + 5_000, deps: late })).record.reason).toBe('no time left')
    expect(late.runActor).not.toHaveBeenCalled()
  })

  it('the vision call failing leaves the shots unnamed, not the map gone', async () => {
    const map = await readShotMap({ ...base, deps: deps({ labelShots: vi.fn(async () => null) }) })
    expect('shots' in map && map.shots.length).toBe(3)
    expect(map.record).toMatchObject({ status: 'mapped', labelled: 0 })
  })
})
