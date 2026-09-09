import { describe, expect, it } from 'vitest'
import { SYSTEM_FONT_SEED_FAMILIES } from '../system-font-manifest'

describe('SYSTEM_FONT_SEED_FAMILIES', () => {
  it('has unique upstream directories and covers the observed corpus categories', () => {
    const directories = SYSTEM_FONT_SEED_FAMILIES.map((font) => font.repoDirectory)
    expect(new Set(directories).size).toBe(directories.length)
    const categories = new Set(SYSTEM_FONT_SEED_FAMILIES.map((font) => font.category))
    expect(categories.has('sans')).toBe(true)
    expect(categories.has('condensed_sans')).toBe(true)
    expect(categories.has('serif')).toBe(true)
  })

  it('records matching-oriented tags for every family', () => {
    expect(SYSTEM_FONT_SEED_FAMILIES.every((font) => font.tags.length > 0)).toBe(true)
  })

  it('includes every reusable family already bundled by the carousel renderer', () => {
    const families = new Set(SYSTEM_FONT_SEED_FAMILIES.map((font) => font.family))
    expect(families.has('Saira SemiCondensed')).toBe(true)
    expect(families.has('Newsreader')).toBe(true)
  })
})
