/**
 * Option A — a flash cut / memory insert can't be a sub-shot text-only montage,
 * because each shot renders from ONE keyframe. These pin the two reinforcing guards
 * (deterministic — they assert the rules are present in the generated prompts):
 *   - the SCRIPT step keeps `description` to one filmable moment (no FLASH CUT prose)
 *   - the STORYBOARD step forces a cut-to-a-different-image into its OWN keyframed shot
 */
import { describe, it, expect } from 'vitest'
import { buildSceneScriptPrompts, buildStoryboardScenePrompts } from '@/lib/ai/story-studio/prompts'
import type { Beat } from '@/types/story-studio'

const beat: Beat = {
  beatNumber: 1, title: 'The Memory Floods Back', vinRole: 'open_loop',
  summary: 'A car horn blares and she is drowning in flashes of a crash.',
  mood: 'visceral shock', valence: 'negative', durationSec: 10, narrationDensity: 'sparse', emotionalIntensity: 8,
}

describe('option A — no sub-shot montage', () => {
  it('script step instructs ONE filmable moment, no montage/editing in description', () => {
    const { system } = buildSceneScriptPrompts('fictional_drama', 'digest', beat, 5)
    expect(system).toMatch(/ONE FILMABLE MOMENT/)
    expect(system).toMatch(/FLASH CUT/)   // it's named as forbidden
    expect(system).toMatch(/SINGLE continuous moment in ONE place and time/)
  })

  it('storyboard step forces a cut-to-a-different-image into its own keyframed shot', () => {
    const scene = { sceneNumber: 1, description: 'A crosswalk; FLASH CUT to a dashboard.', scriptText: 'Ethan.' }
    const { system } = buildStoryboardScenePrompts('fictional_drama', 'digest', scene, beat, [])
    expect(system).toMatch(/ONE KEYFRAME = ONE IMAGE/)
    expect(system).toMatch(/MUST be its OWN shot/)
    expect(system).toMatch(/has no keyframe and will NOT render/)
  })
})

describe('videoPrompt realism enrichment (a/b/c)', () => {
  const scene = { sceneNumber: 1, description: 'A crosswalk.', scriptText: 'Ethan.' }

  it('adds real-time, intentional-camera and cause-and-effect rules', () => {
    const { system } = buildStoryboardScenePrompts('fictional_drama', 'digest', scene, beat, [], null, null, 'cinematic')
    expect(system).toMatch(/REAL-TIME MOTION/)
    expect(system).toMatch(/INTENTIONAL CAMERA/)
    expect(system).toMatch(/REAL CAUSE-AND-EFFECT/)
    expect(system).toMatch(/Avoid:/)
  })

  it('negatives are STYLE-aware: photoreal negates anime/plastic skin', () => {
    const { system } = buildStoryboardScenePrompts('fictional_drama', 'digest', scene, beat, [], null, null, 'cinematic')
    expect(system).toMatch(/plastic or waxy skin/)
    expect(system).toMatch(/Avoid: anime/)
  })

  it('negatives flip for an anime style: negate photoreal, NOT anime', () => {
    const { system } = buildStoryboardScenePrompts('fictional_drama', 'digest', scene, beat, [], null, null, 'anime')
    expect(system).toMatch(/Avoid: photorealistic/)
    expect(system).not.toMatch(/Avoid:[^\n]*\banime\b/)
  })
})
