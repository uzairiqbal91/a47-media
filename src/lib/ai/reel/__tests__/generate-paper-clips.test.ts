import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/reel/generate-broll', () => ({ submitClipRow: vi.fn() }))
vi.mock('@/lib/story-studio/model-routing', () => ({ routeShot: vi.fn((input) => ({ model: 'seedance-2-0', input })) }))

import { submitClipRow } from '@/lib/ai/reel/generate-broll'
import { routeShot } from '@/lib/story-studio/model-routing'
import { generatePaperClips } from '@/lib/ai/reel/generate-paper-clips'
import { STYLE_PREAMBLES, type PaperCut, type PaperCutSheet } from '@/lib/ai/reel/paper-cutsheet'

const mockSubmit = vi.mocked(submitClipRow)
const mockRoute = vi.mocked(routeShot)

function cut(over: Partial<PaperCut>): PaperCut {
  return {
    id: 'c', beatRefs: [], startS: 0, endS: 8, voText: 'v', tier: 'seedance', style: 'B',
    onScreenText: null, imagePrompt: 'a scene', motionPrompt: 'it moves; paper texture stable, no warping.',
    kenburns: null, reuseStill: null, notes: null, ...over,
  }
}

const SHEET: PaperCutSheet = {
  video: { title: 't', slug: 's', voFile: 'v.wav', totalDurationS: 40, fps: 30, cadenceFps: 10, canvas: { w: 1080, h: 1920 }, archetype: 'paper-explainer' },
  stylePreambles: STYLE_PREAMBLES,
  cuts: [
    cut({ id: 'cut-01', tier: 'static', motionPrompt: null }),                 // not seedance → skip
    cut({ id: 'cut-02', tier: 'seedance', startS: 3, endS: 12 }),              // 9s clip
    cut({ id: 'cut-03', tier: 'seedance', startS: 12, endS: 22, reuseStill: 'cut-02' }), // reuses cut-02's still
    cut({ id: 'cut-04', tier: 'text', motionPrompt: null, imagePrompt: null }),// text → skip
  ],
}

beforeEach(() => { mockSubmit.mockReset(); mockRoute.mockClear() })

describe('generatePaperClips', () => {
  it('animates only seedance cuts, using each cut\'s (or reused) still, generateAudio:false', async () => {
    mockSubmit.mockImplementation(async () => `gen-${mockSubmit.mock.calls.length}`)
    const stills = { 'cut-02': 'https://cdn/cut-02.png' } // cut-03 reuses cut-02
    const { clips, warnings } = await generatePaperClips({ cutSheet: SHEET, stillsByCutId: stills, publisherId: 'u1', serviceClient: {} as never })

    expect(clips.map(c => c.cutId).sort()).toEqual(['cut-02', 'cut-03'])
    expect(warnings).toHaveLength(0)
    // every route request is silent + 9:16
    for (const call of mockRoute.mock.calls) {
      expect(call[0].generateAudio).toBe(false)
      expect(call[0].aspectRatio).toBe('9:16')
      expect(call[1]).toBe('seedance-2-0')
    }
    // cut-03 animated cut-02's still (reuseStill)
    const cut03Route = mockRoute.mock.calls.find(c => c[0].durationSec === 10)
    expect(cut03Route?.[0].keyframeUrl).toBe('https://cdn/cut-02.png')
  })

  it('warns (does not throw) when a seedance cut has no still', async () => {
    mockSubmit.mockResolvedValue('gen-x')
    const { clips, warnings } = await generatePaperClips({ cutSheet: SHEET, stillsByCutId: {}, publisherId: 'u1', serviceClient: {} as never })
    expect(clips).toHaveLength(0)
    expect(warnings).toHaveLength(2)
    expect(warnings[0]).toMatch(/no approved still/)
  })

  it('clamps clip duration into the Seedance 4–15s bounds', async () => {
    mockSubmit.mockResolvedValue('gen-x')
    const longSheet: PaperCutSheet = { ...SHEET, cuts: [cut({ id: 'cut-long', startS: 0, endS: 30 })] } // 30s → 15
    await generatePaperClips({ cutSheet: longSheet, stillsByCutId: { 'cut-long': 'u' }, publisherId: 'u1', serviceClient: {} as never })
    expect(mockRoute.mock.calls[0][0].durationSec).toBe(15)
  })
})
