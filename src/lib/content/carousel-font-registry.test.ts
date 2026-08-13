import { describe, expect, it } from 'vitest'
import {
  headingFontRequestForCategory,
  loadApprovedCarouselFont,
  resolveApprovedCarouselFont,
} from './carousel-font-registry'

describe('resolveApprovedCarouselFont', () => {
  it('resolves Storia font filenames to the exact approved asset', () => {
    expect(resolveApprovedCarouselFont('BebasNeue-Regular', 'heading')).toMatchObject({
      family: 'Bebas Neue',
      file: 'BebasNeue-Regular.ttf',
      matched: true,
    })
  })

  it('resolves CSS font stacks containing an approved family', () => {
    expect(resolveApprovedCarouselFont('"Bebas Neue", Impact, sans-serif', 'heading')).toMatchObject({
      family: 'Bebas Neue',
      file: 'BebasNeue-Regular.ttf',
      matched: true,
    })
  })

  it('falls back deterministically when the detected font is unavailable', () => {
    expect(resolveApprovedCarouselFont('Proprietary Display', 'heading')).toMatchObject({
      family: 'Saira SemiCondensed',
      file: 'SairaSemiCondensed-ExtraBold.ttf',
      matched: false,
    })
  })

  it('embeds the resolved approved file for deterministic browser rendering', async () => {
    const resolved = await loadApprovedCarouselFont('BebasNeue-Regular', 'heading')
    expect(resolved.family).toBe('Bebas Neue')
    expect(resolved.dataUrl).toMatch(/^data:font\/ttf;base64,/)
    expect(resolved.dataUrl.length).toBeGreaterThan(50_000)
  })

  it('resolves an independent accent face instead of synthesizing it from body copy', () => {
    expect(resolveApprovedCarouselFont('Saira SemiCondensed', 'accent')).toMatchObject({
      family: 'Saira SemiCondensed',
      file: 'SairaSemiCondensed-Bold.ttf',
      weight: 700,
      matched: true,
    })
  })

  it('maps detected serif typography to the bundled variable editorial face', async () => {
    expect(headingFontRequestForCategory('serif')).toBe('Newsreader')
    const resolved = await loadApprovedCarouselFont('Newsreader', 'heading')
    expect(resolved).toMatchObject({
      family: 'Newsreader',
      file: 'Newsreader-Variable.ttf',
      variable: true,
      matched: true,
    })
  })
})
