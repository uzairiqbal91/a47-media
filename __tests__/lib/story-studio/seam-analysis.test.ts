import { describe, it, expect } from 'vitest'
import { analyzeSeams, type SeamShot } from '@/lib/story-studio/seam-analysis'

// Helper: build a shot with sane defaults (approved keyframe, no end-keyframe, cut).
function shot(p: Partial<SeamShot> & { id: string; sceneNumber: number; shot_number: number }): SeamShot {
  return { transition: 'cut', keyframe_status: 'approved', end_keyframe_status: 'none', ...p }
}

describe('analyzeSeams', () => {
  it('counts no seams when every transition is cut/undefined', () => {
    const r = analyzeSeams(
      [shot({ id: 'a', sceneNumber: 1, shot_number: 1 }), shot({ id: 'b', sceneNumber: 1, shot_number: 2, transition: null })],
      'seedance-2-0',
    )
    expect(r.declaredSeams).toBe(0)
    expect(r.modelCantChain).toBe(false)
    expect(r.frameNotReady.size).toBe(0)
  })

  it('HappyHorse 1.1 cannot chain → modelCantChain for any declared seam, no per-shot notes', () => {
    const r = analyzeSeams(
      [shot({ id: 'a', sceneNumber: 1, shot_number: 1 }), shot({ id: 'b', sceneNumber: 1, shot_number: 2, transition: 'continuous' })],
      'happyhorse-1.1-r2v',
    )
    expect(r.declaredSeams).toBe(1)
    expect(r.modelCantChain).toBe(true)
    expect(r.frameNotReady.size).toBe(0) // covered by the banner, not per-shot
  })

  it('HappyHorse 1.0 also cannot chain', () => {
    const r = analyzeSeams(
      [shot({ id: 'a', sceneNumber: 1, shot_number: 1 }), shot({ id: 'b', sceneNumber: 1, shot_number: 2, transition: 'match_cut' })],
      'happyhorse-1.0-r2v',
    )
    expect(r.modelCantChain).toBe(true)
  })

  it('Seedance + continuous + next keyframe NOT approved → frameNotReady on the predecessor', () => {
    const r = analyzeSeams(
      [
        shot({ id: 'a', sceneNumber: 1, shot_number: 1 }),
        shot({ id: 'b', sceneNumber: 1, shot_number: 2, transition: 'continuous', keyframe_status: 'ready' }),
      ],
      'seedance-2-0',
    )
    expect(r.declaredSeams).toBe(1)
    expect(r.modelCantChain).toBe(false)
    expect(r.frameNotReady.has('a')).toBe(true) // the PREDECESSOR carries the seam
    expect(r.frameNotReady.get('a')).toMatch(/Scene 1 · Shot 2/)
  })

  it('Seedance + continuous + next keyframe approved → no warning', () => {
    const r = analyzeSeams(
      [
        shot({ id: 'a', sceneNumber: 1, shot_number: 1 }),
        shot({ id: 'b', sceneNumber: 1, shot_number: 2, transition: 'continuous', keyframe_status: 'approved' }),
      ],
      'seedance-2-0',
    )
    expect(r.declaredSeams).toBe(1)
    expect(r.modelCantChain).toBe(false)
    expect(r.frameNotReady.size).toBe(0)
  })

  it('Seedance + match_cut + predecessor end_keyframe NOT approved → frameNotReady on predecessor', () => {
    const r = analyzeSeams(
      [
        shot({ id: 'a', sceneNumber: 1, shot_number: 1, end_keyframe_status: 'ready' }),
        shot({ id: 'b', sceneNumber: 1, shot_number: 2, transition: 'match_cut' }),
      ],
      'seedance-2-0',
    )
    expect(r.frameNotReady.has('a')).toBe(true)
    expect(r.frameNotReady.get('a')).toMatch(/Match-cut/)
  })

  it('Seedance + match_cut + predecessor end_keyframe approved → no warning', () => {
    const r = analyzeSeams(
      [
        shot({ id: 'a', sceneNumber: 1, shot_number: 1, end_keyframe_status: 'approved' }),
        shot({ id: 'b', sceneNumber: 1, shot_number: 2, transition: 'match_cut' }),
      ],
      'seedance-2-0',
    )
    expect(r.frameNotReady.size).toBe(0)
  })

  it('Wan 2.7 r2v is seam-capable', () => {
    const r = analyzeSeams(
      [
        shot({ id: 'a', sceneNumber: 1, shot_number: 1 }),
        shot({ id: 'b', sceneNumber: 1, shot_number: 2, transition: 'continuous', keyframe_status: 'approved' }),
      ],
      'wan2.7-r2v',
    )
    expect(r.modelCantChain).toBe(false)
    expect(r.frameNotReady.size).toBe(0)
  })

  it('uses narrative order across scenes (scene_number then shot_number), not input order', () => {
    // Input is shuffled; the seam is between scene1·shot1 (predecessor) and scene2·shot1
    // (which declares continuous). Predecessor must be resolved as the scene1 shot.
    const r = analyzeSeams(
      [
        shot({ id: 's2', sceneNumber: 2, shot_number: 1, transition: 'continuous', keyframe_status: 'ready' }),
        shot({ id: 's1', sceneNumber: 1, shot_number: 1 }),
      ],
      'seedance-2-0',
    )
    expect(r.declaredSeams).toBe(1)
    expect(r.frameNotReady.has('s1')).toBe(true) // s1 precedes s2 in narrative order
    expect(r.frameNotReady.has('s2')).toBe(false)
  })

  it('counts multiple declared seams', () => {
    const r = analyzeSeams(
      [
        shot({ id: 'a', sceneNumber: 1, shot_number: 1 }),
        shot({ id: 'b', sceneNumber: 1, shot_number: 2, transition: 'continuous' }),
        shot({ id: 'c', sceneNumber: 2, shot_number: 1, transition: 'match_cut' }),
      ],
      'happyhorse-1.1-r2v',
    )
    expect(r.declaredSeams).toBe(2)
    expect(r.modelCantChain).toBe(true)
  })
})
