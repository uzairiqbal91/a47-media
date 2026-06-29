/**
 * Schema-bound tests for Story Studio zod validators
 * (`src/types/story-studio.ts`).
 *
 * These pin the value-level bounds that protect live DB CHECK constraints
 * (image prompt ≤1000 chars, video prompt ≤5000 — verified against prod
 * 2026-06-12) and the LLM response contracts (truncated/repaired JSON that
 * passes shape but violates bounds must be rejected).
 */
import { describe, it, expect } from 'vitest'
import {
  beatsResponseSchema,
  storyboardSceneResponseSchema,
  sceneScriptResponseSchema,
  createProjectSchema,
} from '@/types/story-studio'

const validBeat = {
  beatNumber: 1,
  title: 'Hook',
  summary: 'Something happens.',
  vinRole: 'open_loop',
  emotionalIntensity: 7,
  durationSec: 10,
}

describe('beatsResponseSchema', () => {
  it('accepts a valid response', () => {
    const r = beatsResponseSchema.safeParse({ digest: 'A story about things.', beats: [validBeat, { ...validBeat, beatNumber: 2 }, { ...validBeat, beatNumber: 3 }] })
    expect(r.success).toBe(true)
  })

  it('rejects unknown vin roles (prompt-injection cannot invent enum values)', () => {
    const r = beatsResponseSchema.safeParse({ digest: 'd', beats: [{ ...validBeat, vinRole: 'jumpscare' }, validBeat, validBeat] })
    expect(r.success).toBe(false)
  })

  it('rejects fewer than 3 beats', () => {
    expect(beatsResponseSchema.safeParse({ digest: 'd', beats: [validBeat] }).success).toBe(false)
  })
})

describe('storyboardSceneResponseSchema — DB CHECK headroom', () => {
  const validShot = {
    shotNumber: 1,
    vinRole: 'payoff',
    durationSec: 8,
    imagePrompt: 'A still frame.',
    videoPrompt: 'Slow push in.',
    referenceNames: ['MAYA'],
  }

  it('rejects imagePrompt over 950 chars (DB CHECK is 1000; safeguard suffix needs headroom)', () => {
    const r = storyboardSceneResponseSchema.safeParse({ shots: [{ ...validShot, imagePrompt: 'x'.repeat(951) }] })
    expect(r.success).toBe(false)
  })

  it('rejects durations outside the 4-15s window (provider-verified range)', () => {
    expect(storyboardSceneResponseSchema.safeParse({ shots: [{ ...validShot, durationSec: 3 }] }).success).toBe(false)
    expect(storyboardSceneResponseSchema.safeParse({ shots: [{ ...validShot, durationSec: 16 }] }).success).toBe(false)
    // 15 is now valid — both HappyHorse R2V and Seedance 2.0 honor it (measured 2026-06-13)
    expect(storyboardSceneResponseSchema.safeParse({ shots: [{ ...validShot, durationSec: 15 }] }).success).toBe(true)
  })

  it('rejects more than 4 shots per scene', () => {
    const shots = Array.from({ length: 5 }, (_, i) => ({ ...validShot, shotNumber: i + 1 }))
    expect(storyboardSceneResponseSchema.safeParse({ shots }).success).toBe(false)
  })

  it('caps referenceNames at 4 (r2v media budget: keyframe + 4)', () => {
    const r = storyboardSceneResponseSchema.safeParse({
      shots: [{ ...validShot, referenceNames: ['a', 'b', 'c', 'd', 'e'] }],
    })
    expect(r.success).toBe(false)
  })
})

describe('sceneScriptResponseSchema', () => {
  it('allows empty scriptText (silent beats) but rejects empty/oversized descriptions', () => {
    // scriptText may be empty: a 'silent' beat carries no voiceover (the image carries it).
    expect(sceneScriptResponseSchema.safeParse({ description: 'd', scriptText: '' }).success).toBe(true)
    expect(sceneScriptResponseSchema.safeParse({ description: '', scriptText: 's' }).success).toBe(false)
    expect(sceneScriptResponseSchema.safeParse({ description: 'x'.repeat(2001), scriptText: 's' }).success).toBe(false)
  })
})

describe('createProjectSchema — server-side input bounds (S5)', () => {
  it('enforces the 10-char idea floor and genre enum', () => {
    expect(createProjectSchema.safeParse({ name: 'A', genre: 'fictional_drama', ideaText: 'too short' }).success).toBe(false)
    expect(createProjectSchema.safeParse({ name: 'A', genre: 'horror', ideaText: 'a perfectly fine idea' }).success).toBe(false)
    expect(createProjectSchema.safeParse({ name: 'A', genre: 'ugc_ad', ideaText: 'a perfectly fine idea' }).success).toBe(true)
  })

  it('enforces the 50k idea ceiling', () => {
    expect(createProjectSchema.safeParse({ name: 'A', genre: 'ugc_ad', ideaText: 'x'.repeat(50001) }).success).toBe(false)
  })
})
