// @vitest-environment node
/**
 * ENG-1201 — a stricter second look for text an editor added (staging, 9 Oct: a creator's caption
 * the watch missed). It only ever ADDS clutter; the crop-or-drop rule then decides.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('../compose-seventy-thirty', async (orig) => ({ ...(await orig<typeof import('../compose-seventy-thirty')>()), extractClipFrame: vi.fn(async () => (await import('sharp')).default({ create: { width: 64, height: 114, channels: 3, background: '#888' } }).png().toBuffer()) }))
vi.mock('@/lib/ai/openrouter-cost-ledger', () => ({ recordOpenRouterCost: vi.fn(async () => ({ recorded: true, costUsd: 0.01 })) }))

import { planAroundClutter } from '../clean-copy'
import { checkOverlayText, mergeClutter, overlayCheckPrompt, overlayFrameTimes, overlaysAsClutter } from '../overlay-text-check'

const WINDOW = { startSeconds: 10, endSeconds: 30 }

describe('the frames and the reply', () => {
  it('three frames inside the window', () => {
    expect(overlayFrameTimes(WINDOW)).toEqual([13, 20, 27])
  })

  it('an overlay in every frame spans the window; one in a middle frame only, around it', () => {
    const items = overlaysAsClutter({ overlays: [{ kind: 'captions', top: 0.2, bottom: 0.26, frames: [1, 2, 3] }, { kind: 'watermark', top: 0.9, bottom: 0.95, frames: [2] }] }, WINDOW)
    expect(items[0]).toEqual({ kind: 'captions', top: 0.2, bottom: 0.26, from_seconds: 10, to_seconds: 30 })
    // Seen only in the middle frame: possibly on screen from the frame before to the frame after.
    expect(items[1]).toMatchObject({ kind: 'watermark', from_seconds: 13, to_seconds: 27 })
    // Seen in the first frame only: it may last until the next frame (review, 9 Oct).
    expect(overlaysAsClutter({ overlays: [{ kind: 'captions', top: 0.1, bottom: 0.15, frames: [1] }] }, WINDOW)[0]).toMatchObject({ from_seconds: 10, to_seconds: 20 })
    expect(overlaysAsClutter({ overlays: [{ kind: 'sticker', top: 0, bottom: 1, frames: [1] }] }, WINDOW)).toEqual([])
    expect(overlaysAsClutter('nonsense', WINDOW)).toEqual([])
  })

  it('the prompt keeps the scene\'s own text and the poster\'s own handle out, asks for tight bands', () => {
    const prompt = overlayCheckPrompt('@thedubailist')
    expect(prompt).toMatch(/NOT text that is part of the filmed scene/)
    expect(prompt).toMatch(/NOT the poster's own handle or logo in a corner \(the video was posted by @thedubailist\)/)
    expect(prompt).toMatch(/tight to the text itself/)
    expect(overlayCheckPrompt(null)).not.toMatch(/poster's own handle/)
  })
})

describe('merging with the watch', () => {
  it('adds what the watch missed, not what it already had', () => {
    const watched = [{ kind: 'captions' as const, top: 0.8, bottom: 0.9, from_seconds: 10, to_seconds: 30 }]
    const found = [{ kind: 'captions' as const, top: 0.82, bottom: 0.9, from_seconds: 10, to_seconds: 30 }, { kind: 'captions' as const, top: 0.2, bottom: 0.26, from_seconds: 10, to_seconds: 30 }]
    expect(mergeClutter(watched, found)).toEqual([watched[0], found[1]])
  })

  it('the missed creator caption at the top is now cropped off (the 9 Oct Global Village clip)', () => {
    const found = overlaysAsClutter({ overlays: [{ kind: 'captions', top: 0.2, bottom: 0.26, frames: [1, 2, 3] }] }, WINDOW)
    expect(planAroundClutter([], [], WINDOW, 40)).toEqual({ kind: 'clean' })
    expect(planAroundClutter(mergeClutter([], found), [], WINDOW, 40)).toMatchObject({ kind: 'crop', top: 0.28 })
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
    expect(overlayCheckPrompt('videoclaw')).toMatch(/NOT subtitles: the words being SPOKEN/)
    expect(overlayCheckPrompt(null)).not.toMatch(/captions or subtitles/)
  })
})
