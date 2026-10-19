// @vitest-environment node
/**
 * ENG-1173 — always the cleanest copy: a clean copy of the SAME footage replaces a cluttered one and
 * the earliest poster is credited; otherwise crop a top or bottom band (never a face, never most of
 * the picture), or start after opening clutter; otherwise drop, with the reason.
 */
import { describe, expect, it, vi } from 'vitest'

const frames = vi.hoisted(() => ({ fail: false }))
vi.mock('../compose-seventy-thirty', async (orig) => ({
  ...(await orig<typeof import('../compose-seventy-thirty')>()),
  extractClipFrame: async () => (frames.fail ? null : Buffer.from('png')),
  probeMedia: async () => ({ durationSeconds: 31, width: 1080, height: 1920, hasAudio: true }),
}))
vi.mock('sharp', () => ({ default: () => ({ resize: () => ({ jpeg: () => ({ toBuffer: async () => Buffer.from('jpg') }) }) }) }))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: async () => ({ recorded: true }) }))

import { cleanClipFilter, copySearchQuery, findCleanCopy, planAroundClutter, planPatches, shiftBands, withoutPatched } from '../clean-copy'

const WINDOW = { startSeconds: 2, endSeconds: 30 }
// A wide bar of another outlet's branding across the bottom (ENG-1442: captions no longer count).
const bar = { kind: 'outlet_logo' as const, top: 0.8, bottom: 0.9, left: 0, right: 1, from_seconds: null, to_seconds: null }
const captions = { kind: 'captions' as const, top: 0.8, bottom: 0.9, left: 0, right: 1, from_seconds: null, to_seconds: null }

describe('planAroundClutter', () => {
  it('nothing in the window is clean', () => {
    expect(planAroundClutter([], [], WINDOW, 40)).toEqual({ kind: 'clean' })
    expect(planAroundClutter([{ ...bar, from_seconds: 35, to_seconds: 40 }], [], WINDOW, 40)).toEqual({ kind: 'clean' })
  })

  it('a bar at the bottom is cropped off when no face is in it', () => {
    const plan = planAroundClutter([bar], [{ top: 0.2, bottom: 0.6, kind: 'face' }], WINDOW, 40)
    expect(plan).toMatchObject({ kind: 'crop', top: 0, bottom: 0.22, note: "Cropped to remove another outlet's logo on it." })
  })

  it('a logo at the top and a bar at the bottom: both cropped', () => {
    expect(planAroundClutter([bar, { kind: 'outlet_logo', top: 0.02, bottom: 0.1, left: 0, right: 1, from_seconds: null, to_seconds: null }], [], WINDOW, 40))
      .toMatchObject({ kind: 'crop', top: 0.12, bottom: 0.22 })
  })

  it('a face inside the band to crop, clutter mid-frame, or too much lost: dropped with the reason', () => {
    expect(planAroundClutter([bar], [{ top: 0.6, bottom: 0.85, kind: 'face' }], WINDOW, 40)).toEqual({ kind: 'drop', reason: "Dropped: another outlet's logo on it, and no clean copy was found." })
    expect(planAroundClutter([{ ...bar, top: 0.4, bottom: 0.55 }], [], WINDOW, 40)).toMatchObject({ kind: 'drop', reason: expect.stringMatching(/another outlet's logo/) })
    expect(planAroundClutter([{ ...bar, top: 0.72 }, { kind: 'watermark', top: 0, bottom: 0.25, left: 0, right: 1, from_seconds: null, to_seconds: null }], [], WINDOW, 40)).toMatchObject({ kind: 'drop' })
  })

  it('review: clutter that appears MID-way is not "opening" clutter (never a 30-second cut)', () => {
    expect(planAroundClutter([{ ...bar, top: 0.4, bottom: 0.6, from_seconds: 20, to_seconds: 25 }], [], { startSeconds: 0, endSeconds: 60 }, 60)).toMatchObject({ kind: 'drop' })
  })

  it('review: a band reaching the crop limit is not cut flush; the drop names what blocked it', () => {
    expect(planAroundClutter([{ ...bar, top: 0.71, bottom: 0.9 }], [], WINDOW, 40)).toEqual({ kind: 'drop', reason: "Dropped: another outlet's logo on it, and no clean copy was found." })
    expect(planAroundClutter([bar, { kind: 'outlet_logo', top: 0.45, bottom: 0.5, left: 0, right: 1, from_seconds: null, to_seconds: null }], [], WINDOW, 40)).toMatchObject({ reason: expect.stringMatching(/another outlet's logo/) })
  })

  it('clutter only in the opening seconds: the reel starts after it', () => {
    expect(planAroundClutter([{ ...bar, top: 0.4, bottom: 0.6, from_seconds: 0, to_seconds: 5 }], [], WINDOW, 40)).toEqual({ kind: 'trim', startSeconds: 5.3, note: 'Starts after the clutter in the opening seconds.' })
  })

  it('opening clutter that leaves too little after it is not trimmed away', () => {
    expect(planAroundClutter([{ ...bar, top: 0.4, bottom: 0.6, from_seconds: 0, to_seconds: 20 }], [], WINDOW, 40)).toMatchObject({ kind: 'drop' })
  })

  it('ENG-1442 — captions burned in never crop, trim, blur or drop a clip (Andre, 19 Oct: used as they are, ours off)', () => {
    // Production, 10–19 Oct: A47 social posts' @lovindubai / @khaleejtimes / @timeoutdubai clips were
    // dropped "captions burned in, and no clean copy was found" — 16 in ten days.
    expect(planAroundClutter([captions], [{ top: 0.6, bottom: 0.85, kind: 'face' }], WINDOW, 40)).toEqual({ kind: 'clean' })
    expect(planAroundClutter([{ ...captions, top: 0.4, bottom: 0.55 }], [], WINDOW, 40)).toEqual({ kind: 'clean' })
    expect(planAroundClutter([{ ...captions, top: 0.05, bottom: 0.3, left: 0.1, right: 0.6 }], [], WINDOW, 40)).toEqual({ kind: 'clean' })
    expect(planAroundClutter([{ ...captions, top: 0.4, bottom: 0.6, from_seconds: 0, to_seconds: 5 }], [], WINDOW, 40)).toEqual({ kind: 'clean' })
    // Another outlet's logo beside them is still handled as before (blurred here); the captions stay.
    const logo = { kind: 'outlet_logo' as const, top: 0.03, bottom: 0.11, left: 0.04, right: 0.2, from_seconds: null, to_seconds: null }
    expect(planAroundClutter([{ ...captions, top: 0.4, bottom: 0.55 }, logo], [], WINDOW, 40)).toEqual({ kind: 'blur', patches: [{ left: 0.04, top: 0.03, right: 0.2, bottom: 0.11, from_seconds: null, to_seconds: null }], note: "Blurred another outlet's logo on it where it sits." })
    // ...and a watermark bar across the middle still drops it.
    expect(planAroundClutter([captions, { kind: 'watermark', top: 0.4, bottom: 0.55, left: 0, right: 1, from_seconds: null, to_seconds: null }], [], WINDOW, 40)).toEqual({ kind: 'drop', reason: 'Dropped: a watermark on it, and no clean copy was found.' })
  })

  it('ENG-1322 — the creator\'s own graphics are never clutter (Andre, 15 Oct)', () => {
    expect(planAroundClutter([{ kind: 'graphic', top: 0.4, bottom: 0.6, left: 0, right: 1, from_seconds: null, to_seconds: null }], [], WINDOW, 40)).toEqual({ kind: 'clean' })
  })

  it('ENG-1322 — a corner logo or watermark is blurred where it sits, the frame kept whole', () => {
    const tiktok = { kind: 'watermark' as const, top: 0.86, bottom: 0.94, left: 0.62, right: 0.95, from_seconds: 4, to_seconds: 30 }
    expect(planAroundClutter([tiktok], [{ top: 0.3, bottom: 0.9, kind: 'face' }], WINDOW, 40)).toEqual({ kind: 'blur', patches: [{ left: 0.62, top: 0.86, right: 0.95, bottom: 0.94, from_seconds: 4, to_seconds: 30 }], note: 'Blurred a watermark on it where it sits.' })
    // With a bar cropped off the bottom, a mark in the kept picture is still blurred.
    const logo = { kind: 'outlet_logo' as const, top: 0.03, bottom: 0.11, left: 0.04, right: 0.2, from_seconds: null, to_seconds: null }
    expect(planAroundClutter([bar, logo], [], WINDOW, 40)).toMatchObject({ kind: 'crop', bottom: 0.22, patches: [{ left: 0.04, top: 0.03 }] })
    // A mark too big to be a logo is not blurred: the clip is not used.
    expect(planAroundClutter([{ ...logo, top: 0.2, bottom: 0.7, left: 0.1, right: 0.5 }], [], WINDOW, 40)).toMatchObject({ kind: 'drop', reason: expect.stringMatching(/another outlet's logo/) })
  })
})

describe('the bands the layout avoids follow the crop', () => {
  it('are re-expressed in the cropped frame, and dropped when cropped away', () => {
    expect(shiftBands([{ top: 0.2, bottom: 0.6, kind: 'face' }, { top: 0.8, bottom: 0.9, kind: 'text' }], { top: 0, bottom: 0.22 }))
      .toEqual([{ top: 0.2 / 0.78, bottom: 0.6 / 0.78, kind: 'face' }, { top: 0.8 / 0.78, bottom: 1, kind: 'text' }].filter((b) => b.bottom > b.top))
  })
})

describe('copySearchQuery', () => {
  it('distinctive words from the story and the caption, no links, handles or filler', () => {
    expect(copySearchQuery('WATCH: rain floods #Dubai Mall car park https://t.co/x @gulfnews', 'Rain floods a Dubai Mall car park')).toBe('rain floods dubai mall car park')
  })
})

describe('findCleanCopy', () => {
  const original = { postUrl: 'https://www.instagram.com/reel/orig/', account: '@cluttered', platform: 'instagram' as const, postedAt: '2026-10-09T03:00:00.000Z', path: '/tmp/o.mp4', durationSeconds: 30, caption: 'Rain floods Dubai Mall car park', storyPoint: 'Rain floods a car park' }
  const copy = (id: string, extra: Record<string, unknown> = {}) => ({
    platform: 'x', postUrl: `https://x.com/acct${id}/status/${id.padStart(19, '1')}`, account: `@acct${id}`, caption: 'c', postedAt: '2026-10-09T01:00:00.000Z',
    views: 50_000, likes: 1, comments: 1, followers: 1, verified: false, durationSeconds: 31, width: 1080, height: 1920, ...extra,
  })
  const base = () => ({
    service: {} as never, workspaceId: 'ws-1', actorUserId: 'owner-1', original, workDir: '/tmp/clean-copy-test', timeLeft: () => 280_000, costRefs: [] as never[],
    acquire: vi.fn(async () => ({ ok: true, path: '/tmp/c.mp4', bytes: 10, caption: 'copy caption' })) as never,
  })
  const verdict = (same: boolean, clutter: boolean) => ({ content: JSON.stringify({ same_footage: same, copy_has_clutter: clutter, clutter: '' }), finishReason: 'stop', requestId: 'gen-c', costUsd: 0.001 })

  it('a clean copy of the same footage is returned, credited to the EARLIEST poster', async () => {
    const params = { ...base(), search: vi.fn(async () => ({ videos: [copy('1')], searches: [] })) as never, compare: vi.fn(async () => verdict(true, false)) as never }
    const found = await findCleanCopy(params)
    expect(found).toMatchObject({ postUrl: copy('1').postUrl, account: '@acct1', creditAccount: '@acct1', creditPlatform: 'x' })
    expect(params.costRefs).toEqual([{ provider: 'openrouter', externalId: 'gen-c', costUsd: 0.001, recorded: true }])
  })

  it('review: an UNDATED original keeps the credit (a dated re-upload is no proof it came first)', async () => {
    const params = { ...base(), original: { ...original, postedAt: null }, search: vi.fn(async () => ({ videos: [copy('1')], searches: [] })) as never, compare: vi.fn(async () => verdict(true, false)) as never }
    expect(await findCleanCopy(params)).toMatchObject({ account: '@acct1', creditAccount: '@cluttered' })
  })

  it('review: the same post under another link spelling is not a copy of itself', async () => {
    const compare = vi.fn(async () => verdict(true, false))
    const params = { ...base(), original: { ...original, postUrl: 'https://twitter.com/acct1/status/1111111111111111111?s=20' }, search: vi.fn(async () => ({ videos: [copy('1')], searches: [] })) as never, compare: compare as never }
    expect(await findCleanCopy(params)).toBeNull()
    expect(compare).not.toHaveBeenCalled()
  })

  it('the original is credited when it was posted first', async () => {
    const params = { ...base(), search: vi.fn(async () => ({ videos: [copy('1', { postedAt: '2026-10-09T05:00:00.000Z' })], searches: [] })) as never, compare: vi.fn(async () => verdict(true, false)) as never }
    expect(await findCleanCopy(params)).toMatchObject({ creditAccount: '@cluttered', creditPostUrl: original.postUrl })
  })

  it('a different clip, a cluttered copy, a different length or no time: no copy', async () => {
    expect(await findCleanCopy({ ...base(), search: vi.fn(async () => ({ videos: [copy('1')], searches: [] })) as never, compare: vi.fn(async () => verdict(false, false)) as never })).toBeNull()
    expect(await findCleanCopy({ ...base(), search: vi.fn(async () => ({ videos: [copy('1')], searches: [] })) as never, compare: vi.fn(async () => verdict(true, true)) as never })).toBeNull()
    const compare = vi.fn()
    expect(await findCleanCopy({ ...base(), search: vi.fn(async () => ({ videos: [copy('1', { durationSeconds: 90 })], searches: [] })) as never, compare: compare as never })).toBeNull()
    expect(compare).not.toHaveBeenCalled()
    const search = vi.fn()
    expect(await findCleanCopy({ ...base(), timeLeft: () => 60_000, search: search as never })).toBeNull()
    expect(search).not.toHaveBeenCalled()
  })
})

describe('ENG-1322 — blurring marks where they sit', () => {
  const mark = { left: 0.62, top: 0.86, right: 0.95, bottom: 0.94, from_seconds: 12, to_seconds: 30 }
  it('blurs each patch on the span\'s own clock, then crops the bands', () => {
    const filter = cleanClipFilter({ top: 0, bottom: 0.22 }, [mark], 10)
    expect(filter).toMatch(/^\[0:v\]split\[k0a\]\[k0b\];\[k0b\]crop=max\(2\\,trunc\(iw\*0\.3300\/2\)\*2\)/)
    expect(filter).toMatch(/gblur=sigma=18\[k0c\]/)
    expect(filter).toMatch(/overlay=trunc\(W\*0\.6200\/2\)\*2:trunc\(H\*0\.8600\/2\)\*2:enable='between\(t,1\.50,20\.50\)'\[k0\]/)
    expect(filter).toMatch(/\[k0\]crop=iw:trunc\(ih\*0\.7800\/2\)\*2:0:trunc\(ih\*0\.0000\/2\)\*2\[v\]$/)
    expect(cleanClipFilter({ top: 0.1, bottom: 0 })).toBe('[0:v]crop=iw:trunc(ih*0.9000/2)*2:0:trunc(ih*0.1000/2)*2[v]')
  })
  it('a plan\'s patches, and the clutter left once they are blurred', () => {
    expect(planPatches({ kind: 'blur', patches: [mark] })).toEqual([mark])
    expect(planPatches({ kind: 'trim' })).toEqual([])
    expect(planPatches(undefined)).toEqual([])
    const item = { kind: 'watermark' as const, top: 0.86, bottom: 0.94, left: 0.62, right: 0.95, from_seconds: 12, to_seconds: 30 }
    expect(withoutPatched([item, { ...item, top: 0.1, bottom: 0.2 }], [mark])).toEqual([{ ...item, top: 0.1, bottom: 0.2 }])
  })
})
