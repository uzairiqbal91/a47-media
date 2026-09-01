import { describe, expect, it } from 'vitest'

import {
  mergeWebsiteIntoIdentity,
  visualIdentityFromWebsite,
} from '../visual-identity-from-website'
import type { WebsiteBrandSignal } from '../website'

/**
 * ENG-477 — the look is learned from the website too, and only as far as a website can honestly say.
 *
 * The gap: the vision pass runs over MIRRORED IMAGES and returns early when there are none, so a
 * client with a website and no Instagram had their site read and learned nothing from it. Measured
 * on prod 2026-09-01, four of fourteen brand kits were in that state — the same four whose missing
 * `palette` crashed the editorial guideline.
 *
 * Half these cases are about the LIMIT rather than the feature. A stylesheet knows colours and
 * typefaces. It knows nothing about composition, mood, photography or subjects, and guessing those
 * from CSS would put plausible, unfalsifiable claims into a document that steers every image the
 * client is ever shown.
 */

function signal(overrides: Partial<WebsiteBrandSignal> = {}): WebsiteBrandSignal {
  return {
    url: 'https://torchlight.ai',
    title: 'Torchlight AI',
    description: null,
    colors: ['#B8451E', '#1A1A1A'],
    fonts: ['Inter', 'Fraunces'],
    logoUrl: null,
    tokens: {},
    extracted_at: '2026-09-01T00:00:00Z',
    ...overrides,
  }
}

describe('what a website can honestly tell you', () => {
  it('derives the palette from the declared colours', () => {
    expect(visualIdentityFromWebsite(signal())?.palette).toEqual(['#b8451e', '#1a1a1a'])
  })

  it('names the typefaces as DECLARED, so a reader knows the weight it carries', () => {
    const result = visualIdentityFromWebsite(signal())

    expect(result?.typography).toBe('Declared on their site: Inter, Fraunces.')
  })

  it('keeps only real hex — a "colour" like javascript: is not a colour', () => {
    const result = visualIdentityFromWebsite(
      signal({ colors: ['#B8451E', 'javascript:alert(1)', 'red', '<script>', '#1a1a1a'] }),
    )

    expect(result?.palette).toEqual(['#b8451e', '#1a1a1a'])
  })

  it('caps the palette at the same eight the vision pass allows', () => {
    const many = Array.from({ length: 20 }, (_, i) => `#0000${i.toString(16).padStart(2, '0')}`)

    expect(visualIdentityFromWebsite(signal({ colors: many }))?.palette).toHaveLength(8)
  })
})

describe('what a website cannot tell you, and does not claim to', () => {
  it('returns ONLY palette and typography — nothing about mood or subjects', () => {
    const result = visualIdentityFromWebsite(signal())

    expect(Object.keys(result ?? {}).sort()).toEqual(['palette', 'typography'])
  })

  it('returns null when the scrape found neither colours nor fonts', () => {
    // An identity of six empty fields is not better than no identity: it would make "we have read
    // their look" true in the database and false in fact.
    expect(visualIdentityFromWebsite(signal({ colors: [], fonts: [] }))).toBeNull()
  })

  it('still returns something when only fonts were found', () => {
    const result = visualIdentityFromWebsite(signal({ colors: [] }))

    expect(result?.palette).toEqual([])
    expect(result?.typography).toContain('Inter')
  })

  it('leaves typography empty rather than inventing it when no fonts were declared', () => {
    expect(visualIdentityFromWebsite(signal({ fonts: [] }))?.typography).toBe('')
  })
})

describe('images win where they exist', () => {
  it('fills everything for a kit that had nothing — the reported four', () => {
    const merged = mergeWebsiteIntoIdentity({}, visualIdentityFromWebsite(signal()))

    expect(merged.palette).toEqual(['#b8451e', '#1a1a1a'])
    expect(merged.typography).toContain('Inter')
  })

  it('does NOT overwrite a palette the vision pass already read', () => {
    // A vision pass has looked at the brand's actual pictures; a stylesheet has not. The direction
    // is one-way on purpose.
    const merged = mergeWebsiteIntoIdentity(
      { palette: ['#111111'], typography: 'Bold condensed sans, tight tracking' },
      visualIdentityFromWebsite(signal()),
    )

    expect(merged.palette).toEqual(['#111111'])
    expect(merged.typography).toBe('Bold condensed sans, tight tracking')
  })

  it('fills an EMPTY palette even when the key exists', () => {
    const merged = mergeWebsiteIntoIdentity({ palette: [], typography: '' }, visualIdentityFromWebsite(signal()))

    expect(merged.palette).toEqual(['#b8451e', '#1a1a1a'])
    expect(merged.typography).toContain('Inter')
  })

  it('preserves every other field it does not own', () => {
    const merged = mergeWebsiteIntoIdentity(
      { mood: 'Confident', subjects: ['people'], composition: 'Centred' },
      visualIdentityFromWebsite(signal()),
    )

    expect(merged.mood).toBe('Confident')
    expect(merged.subjects).toEqual(['people'])
    expect(merged.composition).toBe('Centred')
  })

  it('changes nothing when the website yielded nothing', () => {
    const existing = { palette: ['#111111'], mood: 'Confident' }

    expect(mergeWebsiteIntoIdentity(existing, null)).toEqual(existing)
  })

  it('survives a null existing identity', () => {
    expect(mergeWebsiteIntoIdentity(null, visualIdentityFromWebsite(signal())).palette).toEqual([
      '#b8451e',
      '#1a1a1a',
    ])
  })
})
