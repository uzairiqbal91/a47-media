import { describe, expect, it } from 'vitest'

import {
  buildSeedreamCarouselEditPrompt,
  formatSeedreamEditSelection,
  seedreamEditSelectionSchema,
} from './carousel-seedream-edit'

describe('Seedream carousel edit coordinates', () => {
  it('formats a normalized point using the BytePlus image command syntax', () => {
    expect(formatSeedreamEditSelection({ type: 'point', x: 420, y: 180 }))
      .toBe('Image 1 <point>420 180</point>')
  })

  it('formats the target and protected bounding boxes without changing coordinate space', () => {
    const prompt = buildSeedreamCarouselEditPrompt({
      selection: { type: 'bbox', x1: 100, y1: 200, x2: 650, y2: 740 },
      instruction: 'Replace the object with a red notebook.',
      protectedAreas: [{ type: 'bbox', x1: 700, y1: 30, x2: 980, y2: 180 }],
    })

    expect(prompt).toContain('Edit Image 1 <bbox>100 200 650 740</bbox>')
    expect(prompt).toContain('Image 1 <bbox>700 30 980 180</bbox>')
    expect(prompt).toContain('Preserve every pixel outside')
    expect(prompt).toContain('As a best effort, preserve the following areas as closely as possible')
    expect(prompt).not.toContain('must remain unchanged')
    expect(prompt).toContain('Return one flattened edited image')
  })

  it('rejects inverted and out-of-range selections', () => {
    expect(seedreamEditSelectionSchema.safeParse({
      type: 'bbox',
      x1: 800,
      y1: 200,
      x2: 100,
      y2: 500,
    }).success).toBe(false)
    expect(seedreamEditSelectionSchema.safeParse({
      type: 'point',
      x: 1_000,
      y: 0,
    }).success).toBe(false)
  })
})
