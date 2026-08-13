import { describe, expect, it } from 'vitest'
import {
  isUsableAiImageReference,
  MAX_USABLE_TEXT_DENSITY,
} from '@/lib/ingest/score-brand-asset'

describe('isUsableAiImageReference', () => {
  it('derives the generation-safety decision from one deterministic threshold', () => {
    expect(MAX_USABLE_TEXT_DENSITY).toBe(0.15)
    expect(isUsableAiImageReference(0.12)).toBe(true)
    expect(isUsableAiImageReference(0.15)).toBe(true)
    expect(isUsableAiImageReference(0.18)).toBe(false)
  })
})
