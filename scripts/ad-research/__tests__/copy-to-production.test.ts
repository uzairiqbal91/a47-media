import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { clashes, contentTypeOf, filesFor, framePathsOf, parseCategories } from '../copy-to-production.mjs'

const brands = JSON.parse(readFileSync(join(__dirname, '../brands.json'), 'utf8')) as {
  brands: { slug: string; category: string }[]
}

describe('ENG-2139 categories', () => {
  it('lists the five new categories in brands.json', () => {
    expect(brands.brands.map((b) => b.category)).toEqual(
      expect.arrayContaining(['cold-brew', 'bakery', 'drinkware', 'pimple-patches', 'cat-treats']),
    )
  })

  it('allows every brands.json category in the ad_library_items check', () => {
    const sql = readFileSync(join(__dirname, '../../../supabase/migrations/20261129_01_ad_library_more_categories.sql'), 'utf8')
    for (const { category } of brands.brands) expect(sql).toContain(`'${category}'::text`)
  })
})

describe('copy-to-production', () => {
  it('takes a comma list of known categories only', () => {
    expect(parseCategories(['--categories', 'bakery, cat-treats,bakery'], ['bakery', 'cat-treats'])).toEqual([
      'bakery',
      'cat-treats',
    ])
    expect(() => parseCategories([], ['bakery'])).toThrow(/--categories/)
    expect(() => parseCategories(['--categories', 'bakery,pets'], ['bakery'])).toThrow(/Unknown category: pets/)
  })

  it("finds a recipe's frame paths anywhere in it", () => {
    const recipe = {
      shots: [{ frame: 'frames/a1/1.jpg' }, { frame: 'frames/a1/2.jpg', note: 'frames are nice' }],
      frames: [{ frame: 'frames/a1/1.jpg' }],
      source: { storagePaths: ['bakery/meta_ad_library/1.mp4'] },
    }
    expect(framePathsOf(recipe).sort()).toEqual(['frames/a1/1.jpg', 'frames/a1/2.jpg'])
    expect(framePathsOf(null)).toEqual([])
  })

  it('copies each stored file and frame once', () => {
    const items = [
      { storage_paths: ['bakery/x/1.mp4'] },
      { storage_paths: ['bakery/x/2-1.jpg', 'bakery/x/2-2.jpg'] },
      { storage_paths: null },
    ]
    const breakdowns = [{ recipe: { shots: [{ frame: 'frames/i1/1.jpg' }, { frame: 'frames/i1/1.jpg' }] } }]
    expect(filesFor(items, breakdowns)).toEqual(['bakery/x/1.mp4', 'bakery/x/2-1.jpg', 'bakery/x/2-2.jpg', 'frames/i1/1.jpg'])
  })

  it('never overwrites a production row for the same ad under another id', () => {
    const items = [
      { id: 'a', source: 'meta_ad_library', source_ad_id: '1' },
      { id: 'b', source: 'meta_ad_library', source_ad_id: '2' },
      { id: 'c', source: 'tiktok_trending_post', source_ad_id: '1' },
    ]
    const production = [
      { id: 'a', source: 'meta_ad_library', source_ad_id: '1' },
      { id: 'z', source: 'meta_ad_library', source_ad_id: '2' },
    ]
    expect(clashes(items, production).map((r: { id: string }) => r.id)).toEqual(['b'])
  })

  it('names the file type from the extension when staging gives none', () => {
    expect(contentTypeOf('bakery/x/1.mp4', '')).toBe('video/mp4')
    expect(contentTypeOf('frames/a/1.jpg', undefined)).toBe('image/jpeg')
    expect(contentTypeOf('bakery/x/1.png', 'image/png')).toBe('image/png')
  })
})
