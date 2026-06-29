import { describe, it, expect } from 'vitest'
import { buildHandoverPrompt, type HandoverShot, type HandoverScene } from '@/lib/story-studio/build-handover'

// Regression matrix prescribed by
// docs/solutions/logic-errors/story-studio-handover-tail-unnarrated-final-scene.md:
// (a) all narrated, (b) only last un-narrated, (c) only first un-narrated, (d) zero
// narration must each produce a coherent recipe — the last clip always ends with a
// held-frame tail, the first never starts narration on frame 1, and first/last are
// keyed off CLIP ORDER (shots), never the (possibly partial) narration list.

const shot = (sceneNumber: number, shotNumber: number): HandoverShot => ({
  sceneNumber,
  shotNumber,
  durationSec: 5,
  transition: 'cut',
  videoUrl: `https://example.test/s${sceneNumber}-${shotNumber}.mp4`,
})
const narr = (sceneNumber: number, url: string | null): HandoverScene => ({ sceneNumber, narrationUrl: url })

const baseShots = [shot(1, 1), shot(2, 1), shot(3, 1)]

describe('buildHandoverPrompt', () => {
  it('(a) all scenes narrated: lead-in on first scene, held-frame tail on last', () => {
    const out = buildHandoverPrompt({
      projectName: 'Robot and a man',
      aspectRatio: '9:16',
      shots: baseShots,
      scenes: [narr(1, 'u1'), narr(2, 'u2'), narr(3, 'u3')],
    })
    expect(out).toContain('with a continuous voiceover narration')
    expect(out).toContain('Never change playback speed') // no time-stretch — script is sized to fit
    expect(out).toContain('Scene 1, whose WAV starts 0.7s into its segment') // lead-in
    expect(out).toContain("after Scene 3's narration ends, hold its last frame") // appended freeze, not slowdown
    expect(out).toContain('tpad')
  })

  it('(A) keepAmbient mixes clip audio under the voiceover; off → drops it', () => {
    const scenes = [narr(1, 'u1'), narr(2, 'u2'), narr(3, 'u3')]
    const on = buildHandoverPrompt({ projectName: 'p', aspectRatio: '9:16', shots: baseShots, scenes, keepAmbient: true })
    expect(on).toContain('0.25 gain')
    expect(on).not.toContain("drop the clips' own ambient audio")
    const off = buildHandoverPrompt({ projectName: 'p', aspectRatio: '9:16', shots: baseShots, scenes, keepAmbient: false })
    expect(off).toContain("drop the clips' own ambient audio")
    expect(off).not.toContain('0.25 gain')
  })

  it('(b) only the last scene un-narrated: tail is appended (not stretched), lead-in still on the real first scene', () => {
    const out = buildHandoverPrompt({
      projectName: 'Demo',
      aspectRatio: '9:16',
      shots: baseShots,
      scenes: [narr(1, 'u1'), narr(2, 'u2'), narr(3, null)],
    })
    // first scene still gets its lead-in
    expect(out).toContain('Scene 1, whose WAV starts 0.7s into its segment')
    // last scene: no narration → natural length + appended hold (still breathes)
    expect(out).toContain('Scene 3 has no narration')
    expect(out).toContain('append a 2s hold of its last frame')
  })

  it('(c) only the first scene un-narrated: no lead-in, narration starts at the first narrated scene', () => {
    const out = buildHandoverPrompt({
      projectName: 'Demo',
      aspectRatio: '9:16',
      shots: baseShots,
      scenes: [narr(1, null), narr(2, 'u2'), narr(3, 'u3')],
    })
    // first scene un-narrated → no lead-in clause
    expect(out).not.toContain('whose WAV starts 0.7s')
    // last narrated → held-frame tail (no speed change)
    expect(out).toContain("after Scene 3's narration ends, hold its last frame")
  })

  it('(d) zero narration: video-only fallback, no narration phrasing or audio-buffer line', () => {
    const out = buildHandoverPrompt({
      projectName: 'Silent',
      aspectRatio: '16:9',
      shots: baseShots,
      scenes: [narr(1, null), narr(2, null), narr(3, null)],
    })
    expect(out).toContain('No narration was generated for this episode')
    expect(out).not.toContain('with a continuous voiceover narration')
    expect(out).not.toContain('Audio buffer:')
    // 16:9 dimensions threaded through
    expect(out).toContain('1280×720')
  })

  it('keys first/last off CLIP ORDER, not the narration list (a narrated scene with no clip is ignored)', () => {
    // Scene 4 is "narrated" but has NO rendered shot — it must NOT become the last scene.
    const out = buildHandoverPrompt({
      projectName: 'Demo',
      aspectRatio: '9:16',
      shots: baseShots, // scenes 1,2,3 only
      scenes: [narr(1, 'u1'), narr(2, 'u2'), narr(3, 'u3'), narr(4, 'u4')],
    })
    expect(out).toContain("after Scene 3's narration ends")
    expect(out).not.toContain('Scene 4')
  })

  it('single narrated scene is both first and last', () => {
    const out = buildHandoverPrompt({
      projectName: 'One',
      aspectRatio: '1:1',
      shots: [shot(1, 1)],
      scenes: [narr(1, 'u1')],
    })
    expect(out).toContain('Scene 1, whose WAV starts 0.7s into its segment')
    expect(out).toContain("after Scene 1's narration ends, hold its last frame")
    expect(out).toContain('720×720')
  })
})
