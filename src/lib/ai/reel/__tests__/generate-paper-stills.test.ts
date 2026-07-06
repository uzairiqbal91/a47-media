import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/story-studio/generate-image', () => ({ generateStoryImage: vi.fn() }))

import { generateStoryImage } from '@/lib/story-studio/generate-image'
import { generatePaperStills, buildStillPrompt, stillCuts } from '@/lib/ai/reel/generate-paper-stills'
import { STYLE_PREAMBLES, type PaperCut, type PaperCutSheet } from '@/lib/ai/reel/paper-cutsheet'

const mockGen = vi.mocked(generateStoryImage)

function cut(over: Partial<PaperCut>): PaperCut {
  return {
    id: 'cut-x', beatRefs: [], startS: 0, endS: 1, voText: 'v', tier: 'static', style: 'A',
    onScreenText: null, imagePrompt: 'a subject', motionPrompt: null, kenburns: 'in', reuseStill: null, notes: null,
    ...over,
  }
}

const SHEET: PaperCutSheet = {
  video: { title: 't', slug: 's', voFile: 'v.wav', totalDurationS: 20, fps: 30, cadenceFps: 10, canvas: { w: 1080, h: 1920 }, archetype: 'paper-explainer' },
  stylePreambles: STYLE_PREAMBLES,
  cuts: [
    cut({ id: 'cut-01', tier: 'text', style: 'text', imagePrompt: null }),          // no still
    cut({ id: 'cut-02', tier: 'static', style: 'A', imagePrompt: 'a −$445M figure' }), // still
    cut({ id: 'cut-03', tier: 'seedance', style: 'B', imagePrompt: 'dollars pouring', motionPrompt: 'pour; paper texture stable, no warping.' }), // still
    cut({ id: 'cut-04', tier: 'static', style: 'A', imagePrompt: 'reuse', reuseStill: 'cut-02' }), // reuses → no still
  ],
}

beforeEach(() => { mockGen.mockReset() })

describe('stillCuts', () => {
  it('selects only non-text cuts with an imagePrompt and no reuseStill', () => {
    expect(stillCuts(SHEET).map(c => c.id)).toEqual(['cut-02', 'cut-03'])
  })
})

describe('buildStillPrompt', () => {
  it('prepends the style preamble for A/B cuts', () => {
    expect(buildStillPrompt(cut({ style: 'A', imagePrompt: 'a chart' }))).toBe(`${STYLE_PREAMBLES.A} a chart`)
    expect(buildStillPrompt(cut({ style: 'B', imagePrompt: 'a scene' }))).toBe(`${STYLE_PREAMBLES.B} a scene`)
  })

  it('caps the prompt at 1000 chars (generateStoryImage limit)', () => {
    const p = buildStillPrompt(cut({ style: 'A', imagePrompt: 'x'.repeat(2000) }))
    expect(p.length).toBe(1000)
  })
})

describe('generatePaperStills', () => {
  it('renders one still per unique non-text cut, style-locked', async () => {
    mockGen.mockImplementation(async ({ prompt }) => ({ imageUrl: `https://cdn/${prompt.slice(0, 4)}.png` }) as never)
    const { stills, warnings } = await generatePaperStills({ cutSheet: SHEET, publisherId: 'u1', serviceClient: {} as never })
    expect(stills.map(s => s.cutId)).toEqual(['cut-02', 'cut-03'])
    expect(warnings).toHaveLength(0)
    // the style preamble was prepended
    expect(mockGen.mock.calls[0][0].prompt.startsWith('[A47 PAPER STYLE]')).toBe(true)
  })

  it('records a warning for a failed still and keeps the rest', async () => {
    mockGen
      .mockResolvedValueOnce({ imageUrl: 'https://cdn/ok.png' } as never)
      .mockRejectedValueOnce(new Error('image 429'))
    const { stills, warnings } = await generatePaperStills({ cutSheet: SHEET, publisherId: 'u1', serviceClient: {} as never })
    expect(stills).toHaveLength(1)
    expect(warnings).toHaveLength(1)
    expect(warnings[0]).toMatch(/429/)
  })
})
