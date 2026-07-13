import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/openrouter', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai/openrouter')>('@/lib/ai/openrouter')
  return { ...actual, callOpenRouter: vi.fn() }
})

import { callOpenRouter } from '@/lib/ai/openrouter'
import { derivePaperCutSheet } from '@/lib/ai/reel/derive-paper-cutsheet'
import { STYLE_PREAMBLES, PAPER_MAX_SEEDANCE_CUTS, type MeasuredBeat } from '@/lib/ai/reel/paper-cutsheet'

const mockCall = vi.mocked(callOpenRouter)

const beats: MeasuredBeat[] = [
  { n: 1, startS: 0, endS: 3, voText: 'Wait.' },
  { n: 2, startS: 3, endS: 10, voText: 'These funds lost 445 million dollars.' },
  { n: 3, startS: 10, endS: 20, voText: 'Money poured out in a single session.' },
  { n: 4, startS: 20, endS: 30, voText: 'The biggest one-day outflow on record.' },
]

const INPUT = { script: 'Wait. These funds lost 445 million dollars...', beats, totalDurationS: 30, title: 'IBIT', slug: 'ibit', voFile: 'vo.wav' }

// A well-formed cutsheet: a text hinge, an ink-static number, a collage-seedance flow, an ink-static chart.
const CANNED = {
  cuts: [
    { id: 'cut-01', beatRefs: [1], startS: 0, endS: 3, voText: 'Wait.', tier: 'text', style: 'text', onScreenText: 'WAIT—', imagePrompt: null, motionPrompt: null, kenburns: null, reuseStill: null, notes: null },
    { id: 'cut-02', beatRefs: [2], startS: 3, endS: 10, voText: 'These funds lost 445 million dollars.', tier: 'static', style: 'A', onScreenText: '−$445M', imagePrompt: 'a bold hand-lettered figure minus 445M in heavy ink, circled', motionPrompt: null, kenburns: 'in', reuseStill: null, notes: null },
    { id: 'cut-03', beatRefs: [3], startS: 10, endS: 20, voText: 'Money poured out in a single session.', tier: 'seedance', style: 'B', onScreenText: null, imagePrompt: 'torn-paper dollars streaming out of a vault cut-out', motionPrompt: 'dollars pour out of the vault and scatter; paper texture stable, no warping.', kenburns: null, reuseStill: null, notes: null },
    { id: 'cut-04', beatRefs: [4], startS: 20, endS: 30, voText: 'The biggest one-day outflow on record.', tier: 'static', style: 'A', onScreenText: '#1', imagePrompt: 'a tall ink bar dwarfing the others on cream paper', motionPrompt: null, kenburns: 'out', reuseStill: null, notes: null },
  ],
}

beforeEach(() => { mockCall.mockReset() })

describe('derivePaperCutSheet', () => {
  it('builds a valid cutsheet with a gap-free EDL + injected preambles + defaults', async () => {
    mockCall.mockResolvedValueOnce(JSON.stringify(CANNED))
    const sheet = await derivePaperCutSheet(INPUT)

    expect(sheet.cuts).toHaveLength(4)
    // gap-free 0 → 30
    expect(sheet.cuts[0].startS).toBe(0)
    expect(sheet.cuts.at(-1)!.endS).toBe(30)
    sheet.cuts.reduce((prevEnd, c) => { expect(c.startS).toBe(prevEnd); return c.endS }, 0)
    // preambles are OUR verbatim lock, not from the LLM
    expect(sheet.stylePreambles).toEqual(STYLE_PREAMBLES)
    // video defaults
    expect(sheet.video.archetype).toBe('paper-explainer')
    expect(sheet.video.canvas).toEqual({ w: 1080, h: 1920 })
    expect(sheet.video.cadenceFps).toBe(10)
    // tier/style specifics
    expect(sheet.cuts[0].tier).toBe('text')
    expect(sheet.cuts[0].imagePrompt).toBeNull()
    expect(sheet.cuts[2].tier).toBe('seedance')
    expect(sheet.cuts[2].motionPrompt).toMatch(/no warping/)
  })

  it('forces a gap-free EDL when the LLM times drift', async () => {
    const drifted = { cuts: CANNED.cuts.map((c, i) => (i === 2 ? { ...c, startS: 10.4 } : c)) } // gap after cut-02
    mockCall.mockResolvedValueOnce(JSON.stringify(drifted))
    const sheet = await derivePaperCutSheet(INPUT)
    // cut-03 snapped to start exactly where cut-02 ends
    expect(sheet.cuts[2].startS).toBe(sheet.cuts[1].endS)
    expect(sheet.cuts.at(-1)!.endS).toBe(30)
  })

  it('rejects tier↔style inconsistency (retries then throws)', async () => {
    const bad = { cuts: [{ ...CANNED.cuts[1], style: 'text' }] } // static tier + text style
    mockCall.mockResolvedValue(JSON.stringify(bad))
    await expect(derivePaperCutSheet(INPUT)).rejects.toThrow(/failed to derive a valid cutsheet/)
  })

  it('defensively caps seedance cuts, downgrading the excess to static', async () => {
    const many = { cuts: Array.from({ length: PAPER_MAX_SEEDANCE_CUTS + 3 }, (_u, i) => ({
      id: `cut-${i}`, beatRefs: [i], startS: i, endS: i + 1, voText: `beat ${i}`,
      tier: 'seedance', style: 'B', onScreenText: null,
      imagePrompt: 'a flowing scene', motionPrompt: 'it moves; paper texture stable, no warping.',
      kenburns: null, reuseStill: null, notes: null,
    })) }
    mockCall.mockResolvedValueOnce(JSON.stringify(many))
    const sheet = await derivePaperCutSheet({ ...INPUT, totalDurationS: many.cuts.length })
    const seedance = sheet.cuts.filter(c => c.tier === 'seedance')
    expect(seedance).toHaveLength(PAPER_MAX_SEEDANCE_CUTS)
    // the downgraded ones became static with no motionPrompt
    const downgraded = sheet.cuts.filter(c => c.tier === 'static')
    expect(downgraded.length).toBe(3)
    expect(downgraded.every(c => c.motionPrompt === null)).toBe(true)
  })

  it('absorbs a sub-1.4s standalone text card into its neighbour, carrying the punch word as an overlay', async () => {
    const shortBeats: MeasuredBeat[] = [
      { n: 1, startS: 0, endS: 6, voText: 'The world before.' },
      { n: 2, startS: 6, endS: 6.3, voText: 'Never.' }, // 0.3s — too short to read
      { n: 3, startS: 6.3, endS: 12, voText: 'And then everything changed.' },
    ]
    const cuts = {
      cuts: [
        { id: 'cut-01', beatRefs: [1], startS: 0, endS: 6, voText: 'The world before.', tier: 'static', style: 'A', onScreenText: null, imagePrompt: 'a calm ink scene', motionPrompt: null, kenburns: 'in', reuseStill: null, notes: null },
        { id: 'cut-02', beatRefs: [2], startS: 6, endS: 6.3, voText: 'Never.', tier: 'text', style: 'text', onScreenText: 'NEVER.', imagePrompt: null, motionPrompt: null, kenburns: null, reuseStill: null, notes: null },
        { id: 'cut-03', beatRefs: [3], startS: 6.3, endS: 12, voText: 'And then everything changed.', tier: 'static', style: 'B', onScreenText: null, imagePrompt: 'a collage of change', motionPrompt: null, kenburns: 'out', reuseStill: null, notes: null },
      ],
    }
    mockCall.mockResolvedValueOnce(JSON.stringify(cuts))
    const sheet = await derivePaperCutSheet({ ...INPUT, beats: shortBeats, totalDurationS: 12 })
    // the tiny text card is gone; its span folds into the previous cut, which now shows the word
    expect(sheet.cuts.map((c) => c.id)).toEqual(['cut-01', 'cut-03'])
    expect(sheet.cuts[0].endS).toBeCloseTo(6.3, 5)
    expect(sheet.cuts[0].onScreenText).toBe('NEVER.')
    // still gap-free 0 → 12
    expect(sheet.cuts[0].startS).toBe(0)
    expect(sheet.cuts.at(-1)!.endS).toBe(12)
  })

  it('retries once on a malformed response then succeeds', async () => {
    mockCall.mockResolvedValueOnce('not json').mockResolvedValueOnce(JSON.stringify(CANNED))
    const sheet = await derivePaperCutSheet(INPUT)
    expect(sheet.cuts).toHaveLength(4)
    expect(mockCall).toHaveBeenCalledTimes(2)
  })

  it('requires a script and a positive duration', async () => {
    await expect(derivePaperCutSheet({ ...INPUT, script: '' })).rejects.toThrow(/script is required/)
    await expect(derivePaperCutSheet({ ...INPUT, totalDurationS: 0 })).rejects.toThrow(/totalDurationS/)
  })
})
