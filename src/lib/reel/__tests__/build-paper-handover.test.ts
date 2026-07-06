import { describe, expect, it } from 'vitest'

import { buildPaperHandover } from '@/lib/reel/build-paper-handover'
import { STYLE_PREAMBLES, type PaperCut, type PaperCutSheet } from '@/lib/ai/reel/paper-cutsheet'

function cut(over: Partial<PaperCut>): PaperCut {
  return {
    id: 'c', beatRefs: [], startS: 0, endS: 4, voText: 'v', tier: 'static', style: 'A',
    onScreenText: null, imagePrompt: 'x', motionPrompt: null, kenburns: 'in', reuseStill: null, notes: null, ...over,
  }
}

const SHEET: PaperCutSheet = {
  video: { title: 'IBIT', slug: 'ibit', voFile: 'vo.wav', totalDurationS: 30, fps: 30, cadenceFps: 10, canvas: { w: 1080, h: 1920 }, archetype: 'paper-explainer' },
  stylePreambles: STYLE_PREAMBLES,
  cuts: [
    cut({ id: 'cut-01', tier: 'text', style: 'text', onScreenText: 'WAIT—', startS: 0, endS: 3 }),
    cut({ id: 'cut-02', tier: 'static', style: 'A', onScreenText: '−$445M', startS: 3, endS: 12 }),
    cut({ id: 'cut-03', tier: 'seedance', style: 'B', motionPrompt: 'pour; paper texture stable, no warping.', startS: 12, endS: 22 }),
    cut({ id: 'cut-04', tier: 'seedance', style: 'B', motionPrompt: 'flow; paper texture stable, no warping.', startS: 22, endS: 30 }), // clip fails → held still
  ],
}

const md = buildPaperHandover({
  cutSheet: SHEET,
  stillsByCutId: { 'cut-02': 'https://cdn/s2.png', 'cut-03': 'https://cdn/s3.png', 'cut-04': 'https://cdn/s4.png' },
  clipsByCutId: { 'cut-03': 'https://cdn/c3.mp4' }, // cut-04 has NO clip
  voUrl: 'https://cdn/vo.wav',
})

describe('buildPaperHandover', () => {
  it('has the core sections + preflight (no PIL) + canvas/cadence', () => {
    expect(md).toContain('STEP 0 — PREFLIGHT')
    expect(md).toContain('no PIL/Python')
    expect(md).toContain('1080×1920')
    expect(md).toContain('stepped cadence 10 fps')
    expect(md).toContain('https://cdn/vo.wav')
    expect(md).toMatch(/RECIPE INVARIANTS/)
  })

  it('renders each cut type: text card, still Ken-Burns, decimated clip', () => {
    expect(md).toContain('TEXT CARD "WAIT—"')
    expect(md).toMatch(/STILL https:\/\/cdn\/s2\.png\s+\(Ken-Burns in/)
    expect(md).toContain('CLIP https://cdn/c3.mp4  (decimate to 10 fps)')
  })

  it('falls back to a HELD STILL for a seedance cut whose clip failed', () => {
    expect(md).toMatch(/STILL https:\/\/cdn\/s4\.png\s+\(Ken-Burns in — held frame, clip failed/)
  })

  it('overlays on-screen text in post (never baked) for non-card cuts', () => {
    expect(md).toContain('overlay (post, ~0.80×H, charcoal/red): "−$445M"')
  })
})
