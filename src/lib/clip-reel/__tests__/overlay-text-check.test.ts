// @vitest-environment node
/**
 * ENG-1201 — a stricter second look for text an editor added (staging, 9 Oct: a creator's caption
 * the watch missed). It only ever ADDS clutter; the crop-or-drop rule then decides.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), extractClipFrame: vi.fn(async () => (await import('sharp')).default({ create: { width: 64, height: 114, channels: 3, background: '#888' } }).png().toBuffer()) }))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: vi.fn(async () => ({ recorded: true, costUsd: 0.01 })) }))

import { planAroundClutter } from '../clean-copy'
import { subtitleSkipReason } from '../reel-subtitles'
import { checkOverlayText, mergeClutter, overlayCheckPrompt, overlayFrameTimes, overlaysAsClutter } from '../overlay-text-check'

const WINDOW = { startSeconds: 10, endSeconds: 30 }

describe('the frames and the reply', () => {
  it('three frames inside the window', () => {
    expect(overlayFrameTimes(WINDOW)).toEqual([13, 20, 27])
  })

  it('an overlay in every frame spans the window; one in a middle frame only, around it', () => {
    const items = overlaysAsClutter({ overlays: [{ kind: 'captions', top: 0.2, bottom: 0.26, frames: [1, 2, 3] }, { kind: 'watermark', top: 0.9, bottom: 0.95, frames: [2] }] }, WINDOW)
    // No left/right given: across the whole width (ENG-1322).
    expect(items[0]).toEqual({ kind: 'captions', top: 0.2, bottom: 0.26, left: 0, right: 1, from_seconds: 10, to_seconds: 30 })
    expect(overlaysAsClutter({ overlays: [{ kind: 'watermark', top: 0.86, bottom: 0.94, left: 0.62, right: 1.02, frames: [1, 2, 3] }] }, WINDOW)[0]).toMatchObject({ left: 0.62, right: 1 })
    // Seen only in the middle frame: possibly on screen from the frame before to the frame after.
    expect(items[1]).toMatchObject({ kind: 'watermark', from_seconds: 13, to_seconds: 27 })
    // Seen in the first frame only: it may last until the next frame (review, 9 Oct).
    expect(overlaysAsClutter({ overlays: [{ kind: 'captions', top: 0.1, bottom: 0.15, frames: [1] }] }, WINDOW)[0]).toMatchObject({ from_seconds: 10, to_seconds: 20 })
    expect(overlaysAsClutter({ overlays: [{ kind: 'sticker', top: 0, bottom: 1, frames: [1] }] }, WINDOW)).toEqual([])
    expect(overlaysAsClutter('nonsense', WINDOW)).toEqual([])
  })

  it('the prompt keeps the scene\'s own text and the poster\'s own handle out, asks for tight bands', () => {
    const prompt = overlayCheckPrompt('@thedubailist')
    expect(prompt).toMatch(/text that is part of the filmed scene/)
    expect(prompt).toMatch(/posted by @thedubailist/)
    // ENG-1502 — the poster's own mark is clutter only when the poster is a news outlet, media page or aggregator.
    expect(prompt).toContain("INCLUDING @thedubailist's own when @thedubailist is one")
    expect(prompt).toContain('Love in Dubai')
    expect(prompt).toMatch(/tight to it/)
    // ENG-1322 (Andre, 15 Oct) — only what someone else put on top; the creator's own text is not listed.
    expect(prompt).toMatch(/ONLY marks someone OTHER than the video's creator/)
    expect(prompt).toMatch(/produced video's own titles, name banners, lower thirds, graphics/)
    // A social-post caption block counts whoever posted it (live check, 15 Oct: a news account's caption over a UAE clip).
    expect(prompt).toMatch(/WHOEVER posted it/)
    expect(prompt).toMatch(/When unsure, do not list it/)
    expect(overlayCheckPrompt(null)).not.toMatch(/NOT @/)
  })
})

describe('merging with the watch', () => {
  it('adds what the watch missed, not what it already had', () => {
    const watched = [{ kind: 'captions' as const, top: 0.8, bottom: 0.9, left: 0, right: 1, from_seconds: 10, to_seconds: 30 }]
    const found = [{ kind: 'captions' as const, top: 0.82, bottom: 0.9, left: 0, right: 1, from_seconds: 10, to_seconds: 30 }, { kind: 'captions' as const, top: 0.2, bottom: 0.26, left: 0, right: 1, from_seconds: 10, to_seconds: 30 }]
    expect(mergeClutter(watched, found)).toEqual([watched[0], found[1]])
  })

  it('what the check finds joins the plan: another outlet\'s logo bar it missed is cropped off', () => {
    const found = overlaysAsClutter({ overlays: [{ kind: 'outlet_logo', top: 0.2, bottom: 0.26, frames: [1, 2, 3] }] }, WINDOW)
    expect(planAroundClutter([], [], WINDOW, 40)).toEqual({ kind: 'clean' })
    expect(planAroundClutter(mergeClutter([], found), [], WINDOW, 40)).toMatchObject({ kind: 'crop', top: 0.28 })
  })

  it('ENG-1442 — a creator caption it finds (the 9 Oct Global Village clip) no longer crops or drops the clip: kept, ours off', () => {
    const found = overlaysAsClutter({ overlays: [{ kind: 'captions', top: 0.2, bottom: 0.26, frames: [1, 2, 3] }] }, WINDOW)
    const clutter = mergeClutter([], found)
    expect(planAroundClutter(clutter, [], WINDOW, 40)).toEqual({ kind: 'clean' })
    expect(subtitleSkipReason({ language: 'English', spoken_words: 'hello there', clutter }, WINDOW)).toBe('already_captioned')
  })
})

describe('checkOverlayText', () => {
  const base = { service: {} as never, workspaceId: 'ws-1', actorUserId: null, videoPath: '/v.mp4', window: WINDOW, workDir: '/tmp' }

  it('one call, its cost recorded; a truncated or failed reply adds nothing', async () => {
    const costRefs: never[] = []
    const call = vi.fn(async () => ({ content: JSON.stringify({ overlays: [{ kind: 'captions', top: 0.2, bottom: 0.26, frames: [1, 2, 3] }] }), finishReason: 'stop', requestId: 'gen-1', costUsd: 0.01 }))
    expect(await checkOverlayText({ ...base, costRefs, call: call as never })).toHaveLength(1)
    expect(costRefs).toEqual([expect.objectContaining({ provider: 'openrouter', externalId: 'gen-1', recorded: true })])
    const truncated = vi.fn(async () => ({ content: '{"overlays": [{"kind": "watermark",', finishReason: 'length', requestId: 'gen-2', costUsd: 0.01 }))
    expect(await checkOverlayText({ ...base, costRefs: [], call: truncated as never })).toEqual([])
    expect(await checkOverlayText({ ...base, costRefs: [], call: vi.fn(async () => { throw new Error('down') }) as never })).toEqual([])
  })
})

describe('ENG-1294 — subtitles of the speech are not clutter (Andre, 14 Oct)', () => {
  it('the overlay check never lists them', () => {
    expect(overlayCheckPrompt('videoclaw')).toMatch(/subtitles of the words being spoken/)
    expect(overlayCheckPrompt(null)).not.toMatch(/captions or subtitles/)
  })
})
