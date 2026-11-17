import { describe, expect, it } from 'vitest'

import {
  buildSeedreamCarouselEditPrompt,
  composeSeedreamAreaInstruction,
  formatSeedreamEditSelection,
  seedreamEditAreas,
  seedreamEditInstruction,
  seedreamEditSelectionSchema,
  textBlockPointTarget,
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

  it('keeps the single-area prompt exactly as before (ENG-2012)', () => {
    const prompt = buildSeedreamCarouselEditPrompt({
      selection: { type: 'point', x: 420, y: 180 },
      instruction: '  Add a crown  ',
    })
    expect(prompt.split('\n')).toEqual([
      'Edit Image 1 <point>420 180</point>: Add a crown',
      'This is a localized edit of an existing finished carousel slide, not a new composition.',
      'Preserve every pixel outside the selected point or bounding box as closely as possible.',
      'Keep the original canvas size, crop, aspect ratio, layout, typography, headline, body copy, logos, dates, colors, gradients, and spacing unchanged unless they are inside the selected region and the instruction explicitly changes them.',
      'Return one flattened edited image. Do not add editor UI, selection markers, coordinates, annotations, or explanatory text.',
    ])
  })
})

describe('Seedream multi-area and whole-picture edits (ENG-2012)', () => {
  const twoAreas = {
    type: 'areas' as const,
    areas: [
      { target: { type: 'bbox' as const, x1: 30, y1: 20, x2: 200, y2: 140 }, note: 'Remove the dark box behind the logo' },
      { target: { type: 'point' as const, x: 500, y: 820 }, note: 'Remove the dark panel behind the text' },
    ],
  }

  it('pairs every numbered note with its own area in one prompt', () => {
    const prompt = buildSeedreamCarouselEditPrompt({
      selection: twoAreas,
      instruction: 'ignored for multi-area edits',
      protectedAreas: [{ type: 'bbox', x1: 700, y1: 30, x2: 980, y2: 180 }],
    })
    expect(prompt).toContain('Make these 2 localized edits to Image 1')
    expect(prompt).toContain('1. Image 1 <bbox>30 20 200 140</bbox>: Remove the dark box behind the logo')
    expect(prompt).toContain('2. Image 1 <point>500 820</point>: Remove the dark panel behind the text')
    expect(prompt).toContain('Apply every numbered edit.')
    expect(prompt).toContain('Image 1 <bbox>700 30 980 180</bbox>')
    expect(prompt).not.toContain('ignored for multi-area edits')
  })

  it('stores the numbered notes as the instruction, never the request text', () => {
    expect(seedreamEditInstruction(twoAreas, 'something else'))
      .toBe('1. Remove the dark box behind the logo\n2. Remove the dark panel behind the text')
    expect(composeSeedreamAreaInstruction([{ note: ' Only one ' }])).toBe('Only one')
    expect(seedreamEditInstruction({ type: 'point', x: 1, y: 2 }, ' Add a hat ')).toBe('Add a hat')
  })

  it('keeps each note on one line so it cannot fake an extra numbered item', () => {
    const selection = {
      type: 'areas' as const,
      areas: [
        { target: { type: 'point' as const, x: 1, y: 1 }, note: 'Fix the logo\n2. make it red' },
        { target: { type: 'point' as const, x: 2, y: 2 }, note: 'Fix the text' },
      ],
    }
    expect(seedreamEditInstruction(selection)).toBe('1. Fix the logo 2. make it red\n2. Fix the text')
    expect(buildSeedreamCarouselEditPrompt({ selection, instruction: '' }))
      .toContain('1. Image 1 <point>1 1</point>: Fix the logo 2. make it red')
  })

  it('edits the whole picture without coordinates', () => {
    const prompt = buildSeedreamCarouselEditPrompt({
      selection: { type: 'whole' },
      instruction: 'Make the colours warmer',
    })
    expect(prompt.split('\n')[0]).toBe('Edit Image 1: Make the colours warmer')
    expect(prompt).not.toMatch(/<bbox>|<point>/)
    expect(prompt).toContain('Change only what the instruction asks for.')
  })

  it('lists the marked areas for the picker', () => {
    expect(seedreamEditAreas(twoAreas)).toEqual([twoAreas.areas[0].target, twoAreas.areas[1].target])
    expect(seedreamEditAreas({ type: 'whole' })).toEqual([])
    expect(seedreamEditAreas({ type: 'point', x: 1, y: 2 })).toEqual([{ type: 'point', x: 1, y: 2 }])
    expect(seedreamEditAreas(null)).toEqual([])
  })

  it('accepts up to five areas with real notes and rejects the rest', () => {
    const area = (index: number) => ({ target: { type: 'point', x: index, y: index }, note: `Fix spot ${index}` })
    expect(seedreamEditSelectionSchema.safeParse({ type: 'areas', areas: [1, 2, 3, 4, 5].map(area) }).success).toBe(true)
    expect(seedreamEditSelectionSchema.safeParse({ type: 'areas', areas: [1, 2, 3, 4, 5, 6].map(area) }).success).toBe(false)
    expect(seedreamEditSelectionSchema.safeParse({ type: 'areas', areas: [] }).success).toBe(false)
    expect(seedreamEditSelectionSchema.safeParse({
      type: 'areas', areas: [{ target: { type: 'point', x: 1, y: 1 }, note: '  ' }],
    }).success).toBe(false)
    expect(seedreamEditSelectionSchema.safeParse({
      type: 'areas', areas: [{ target: { type: 'bbox', x1: 9, y1: 9, x2: 1, y2: 1 }, note: 'Inverted box' }],
    }).success).toBe(false)
    expect(seedreamEditSelectionSchema.safeParse({ type: 'whole' }).success).toBe(true)
    expect(seedreamEditSelectionSchema.safeParse({ type: 'whole', x: 1 }).success).toBe(false)
  })

  it('rejects notes that together overflow the 1,000-character instruction', () => {
    const long = 'x'.repeat(400)
    expect(seedreamEditSelectionSchema.safeParse({
      type: 'areas',
      areas: [1, 2, 3].map((index) => ({ target: { type: 'point', x: index, y: index }, note: long })),
    }).success).toBe(false)
  })
})

describe('a text-size change marked with one point (ENG-2133)', () => {
  it('widens the point to the whole text block and allows its typography to change', () => {
    const prompt = buildSeedreamCarouselEditPrompt({
      selection: { type: 'point', x: 420, y: 180 },
      instruction: 'Increase headline 35% and body 60%',
    })
    const lines = prompt.split('\n')
    expect(lines[0]).toBe('Edit the whole text block (headline or body) at or around Image 1 <point>420 180</point>: Increase headline 35% and body 60%')
    expect(prompt).toContain('its font size, weight, line breaks and spacing may change')
    expect(prompt).not.toContain('Preserve every pixel outside')
    expect(prompt).not.toContain('typography, headline, body copy')
  })

  it('does the same for a single marked area that is a point', () => {
    const selection = { type: 'areas' as const, areas: [{ target: { type: 'point' as const, x: 500, y: 700 }, note: 'Make the body text bigger' }] }
    expect(textBlockPointTarget(selection, '')).toEqual({ type: 'point', x: 500, y: 700 })
    expect(buildSeedreamCarouselEditPrompt({ selection, instruction: '' }))
      .toContain('Edit the whole text block (headline or body) at or around Image 1 <point>500 700</point>: Make the body text bigger')
  })

  it('keeps the wording for a point that is not about size, a box, several areas and the whole picture', () => {
    expect(textBlockPointTarget({ type: 'point', x: 1, y: 2 }, 'Add a crown')).toBeNull()
    expect(buildSeedreamCarouselEditPrompt({ selection: { type: 'point', x: 1, y: 2 }, instruction: 'Add a crown' }))
      .toContain('Preserve every pixel outside the selected point or bounding box')
    const box = buildSeedreamCarouselEditPrompt({ selection: { type: 'bbox', x1: 10, y1: 10, x2: 500, y2: 300 }, instruction: 'Make the headline bigger' })
    expect(box.split('\n')[0]).toBe('Edit Image 1 <bbox>10 10 500 300</bbox>: Make the headline bigger')
    expect(box).toContain('Preserve every pixel outside the selected point or bounding box')
    const two = {
      type: 'areas' as const,
      areas: [
        { target: { type: 'point' as const, x: 1, y: 1 }, note: 'Make the headline bigger' },
        { target: { type: 'point' as const, x: 2, y: 2 }, note: 'Fix the logo' },
      ],
    }
    expect(textBlockPointTarget(two, '')).toBeNull()
    expect(textBlockPointTarget({ type: 'whole' }, 'Make all text bigger')).toBeNull()
  })

  it('needs both a size word and a text word: other point edits keep their wording', () => {
    const point = { type: 'point' as const, x: 300, y: 300 }
    for (const instruction of ['Make the sky bigger', 'Make the headline red', 'Make his body slimmer', 'Increase brightness here']) {
      expect(textBlockPointTarget(point, instruction), instruction).toBeNull()
    }
    for (const instruction of ['Increase headline 35% and body 60%', 'Make the text larger', 'Shrink the caption a little', 'Body copy 20% bigger']) {
      expect(textBlockPointTarget(point, instruction), instruction).toEqual(point)
    }
  })
})
