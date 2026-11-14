import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

import { parseIdempotencyKey } from '../../../src/lib/ai/media-request-claim'
import {
  WEEK45_TEST_BRANDS,
  assertSaveTargetUrl,
  assertStagingUrl,
  brandColorsOf,
  fontFamilyOf,
  imageIdFromCaption,
  productCaption,
  productImageIdempotencyKey,
  workspaceNameOf,
  type TestBrandFixture,
} from '../test-brands'

const fixture = (file: string) =>
  JSON.parse(readFileSync(join(__dirname, '../../ad-review-fixtures', file), 'utf8')) as TestBrandFixture

describe('Week 45 test brands', () => {
  it('names the 3 fixtures, with unique slugs', () => {
    expect(WEEK45_TEST_BRANDS.map((b) => b.category)).toEqual(['coffee', 'sneakers', 'skincare'])
    expect(new Set(WEEK45_TEST_BRANDS.map((b) => b.slug)).size).toBe(3)
    for (const brand of WEEK45_TEST_BRANDS) expect(() => fixture(brand.fixtureFile)).not.toThrow()
  })

  it('drops the fixture note from the workspace name', () => {
    expect(workspaceNameOf(fixture('ember-roast-coffee.json'))).toBe('Ember Roast')
    expect(workspaceNameOf(fixture('lumen-dew.json'))).toBe('Lumen Dew')
  })

  it('writes colours under the keys the carousel theme reads', () => {
    expect(brandColorsOf(fixture('ember-roast-coffee.json'))).toEqual({
      primary: '#e8742b',
      secondary: '#2b2119',
      accent: '#e8742b',
      background: '#17110d',
      text: '#f6efe6',
    })
  })

  it('uses the background when a fixture has no surface colour', () => {
    const noSurface = { ...fixture('stride-sneakers.json'), colors: { ...fixture('stride-sneakers.json').colors, surface: null } }
    expect(brandColorsOf(noSurface).secondary).toBe('#f2f0eb')
  })

  it('reduces a font name to its catalog family', () => {
    expect(fontFamilyOf('Anton')).toBe('Anton')
    expect(fontFamilyOf('Inter Black')).toBe('Inter')
    expect(fontFamilyOf('Inter Bold')).toBe('Inter')
    expect(fontFamilyOf(null)).toBeNull()
  })

  it('gives each product image a valid, stable idempotency key', () => {
    for (const brand of WEEK45_TEST_BRANDS) {
      const key = productImageIdempotencyKey(brand.slug)
      expect(parseIdempotencyKey(key)).toBe(key)
      expect(productImageIdempotencyKey(brand.slug)).toBe(key)
    }
  })

  it('reads the library image id back from the brand kit caption', () => {
    const id = '21252948-1613-48f8-935e-0aba61760e45'
    expect(imageIdFromCaption(productCaption(id))).toBe(id)
    expect(imageIdFromCaption('a picture someone uploaded')).toBeNull()
    expect(imageIdFromCaption(null)).toBeNull()
  })

  it('refuses any Supabase project but staging', () => {
    expect(assertStagingUrl('https://tizwxetsanhgrwuzldim.supabase.co')).toContain('tizwxetsanhgrwuzldim')
    expect(() => assertStagingUrl('https://someotherproject.supabase.co')).toThrow(/not the staging project/)
    expect(() => assertStagingUrl(undefined)).toThrow()
  })

  it('ENG-1943: allows production only with --production, and then only production', () => {
    const staging = 'https://tizwxetsanhgrwuzldim.supabase.co'
    const production = 'https://cfsktcwxalknmohpuocg.supabase.co'
    expect(assertSaveTargetUrl(staging, false)).toBe(staging)
    expect(() => assertSaveTargetUrl(production, false)).toThrow(/not the staging project/)
    expect(assertSaveTargetUrl(production, true)).toBe(production)
    expect(() => assertSaveTargetUrl(staging, true)).toThrow(/not the production project/)
    expect(() => assertSaveTargetUrl('https://someotherproject.supabase.co', true)).toThrow(/not the production project/)
    expect(() => assertSaveTargetUrl(undefined, true)).toThrow(/not set/)
  })
})
