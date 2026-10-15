/**
 * ENG-481 — the Brand Setup overview's one answer: what is set, what needs a check, what is
 * missing. Every sentence is pinned to the state that produces it, and `unknown` is never
 * folded into `unset`.
 */
import { describe, expect, it } from 'vitest'

import { deriveBrandSetupStatus, type BrandSetupStatusInput } from '@/lib/clients/brand-setup-status'
import type { RulesReviewState } from '@/lib/clients/rules-review-state'
import type { BrandSoundSummary, BrandStylesSummary } from '@/lib/clients/brand-setup-summary'
import {
  LOOK_HAND_SET_DETAIL,
  LOOK_UNSET_DETAIL,
  LOOK_UNSET_HEADLINE,
  RULES_NEVER_REVIEWED,
  RULES_REGENERATED_SINCE_REVIEW,
  RULES_REVIEW_UNKNOWN,
  WRITING_RULES_UNCONFIRMED,
} from '@/lib/clients/brand-setup-copy'

const CHECKED: RulesReviewState = {
  guideline: { kind: 'reviewed_current' },
  writingRules: { kind: 'confirmed_current' },
}

const SOUND_EMPTY: BrandSoundSummary = {
  narrationVoice: null,
  clonedVoice: null,
  aspectRatio: '9:16',
  visualStyle: null,
}

const STYLES: BrandStylesSummary = { carousel: null, reel: 'Evolving AI reel', videoCarousel: 'Cream editorial' }

/** ENG-1332 — Identity's detail ends with the narrator line. */
const STOCK = ' Narrator: the stock voice.'

function input(overrides: Partial<BrandSetupStatusInput> = {}): BrandSetupStatusInput {
  return {
    live: true,
    masterLens: { versionNumber: 4, isDefinitive: true, definitiveVersionNumber: 4 },
    rulesReview: CHECKED,
    visualIdentity: null,
    logoUrl: null,
    websiteUrl: null,
    colorOverrides: null,
    hasUploadedLogo: false,
    sound: SOUND_EMPTY,
    styles: STYLES,
    ...overrides,
  }
}

function section(status: ReturnType<typeof deriveBrandSetupStatus>, id: string) {
  const found = status.sections.find((s) => s.id === id)
  if (!found) throw new Error(`no section ${id}`)
  return found
}

describe('the four sections, in order, and the counts', () => {
  it('lists voice, rules, identity, styles', () => {
    const status = deriveBrandSetupStatus(input())
    expect(status.sections.map((s) => s.id)).toEqual(['voice', 'rules', 'identity', 'styles'])
  })

  it('counts only `set` as set, and only `attention` as attention', () => {
    const status = deriveBrandSetupStatus(
      input({ rulesReview: { guideline: { kind: 'never_reviewed' }, writingRules: { kind: 'unconfirmed' } } }),
    )
    // voice set; rules attention; identity unset; styles set (the house looks are always in use)
    expect(status.setCount).toBe(2)
    expect(status.attentionCount).toBe(1)
  })
})

describe('Voice', () => {
  it('is unset with no voice guide', () => {
    const s = section(deriveBrandSetupStatus(input({ masterLens: null })), 'voice')
    expect(s.state).toBe('unset')
    expect(s.headline).toMatch(/No voice guide yet/)
  })

  it('names the version the writer uses when the current version is promoted', () => {
    const s = section(deriveBrandSetupStatus(input()), 'voice')
    expect(s.state).toBe('set')
    expect(s.headline).toBe('Version 4 · the writer uses this.')
  })

  it('does not claim the writer uses a version that is not promoted', () => {
    const s = section(
      deriveBrandSetupStatus(
        input({ live: false, masterLens: { versionNumber: 5, isDefinitive: false, definitiveVersionNumber: null } }),
      ),
      'voice',
    )
    expect(s.state).toBe('set')
    expect(s.headline).toBe('Version 5 · saved.')
    expect(s.detail).toMatch(/Nothing reaches the writer until this client goes live/)
  })
})

describe('Rules — reads the same state the Rules screen renders', () => {
  it.each([
    ['never_reviewed', RULES_NEVER_REVIEWED],
    ['regenerated_since_review', RULES_REGENERATED_SINCE_REVIEW],
  ] as const)('%s needs a check, in the notice’s own words', (kind, sentence) => {
    const s = section(
      deriveBrandSetupStatus(input({ rulesReview: { guideline: { kind }, writingRules: { kind: 'confirmed_current' } } })),
      'rules',
    )
    expect(s.state).toBe('attention')
    expect(s.detail).toBe(sentence)
  })

  it('is unset when there is no rulebook', () => {
    const s = section(
      deriveBrandSetupStatus(input({ rulesReview: { guideline: { kind: 'absent' }, writingRules: { kind: 'unconfirmed' } } })),
      'rules',
    )
    expect(s.state).toBe('unset')
  })

  it('a failed read is `unknown`, never `unset`', () => {
    const s = section(
      deriveBrandSetupStatus(input({ rulesReview: { guideline: { kind: 'unknown' }, writingRules: { kind: 'unknown' } } })),
      'rules',
    )
    expect(s.state).toBe('unknown')
    expect(s.detail).toBe(RULES_REVIEW_UNKNOWN)
  })

  it('a checked rulebook with unagreed writing limits still needs a check', () => {
    const s = section(
      deriveBrandSetupStatus(input({ rulesReview: { guideline: { kind: 'reviewed_current' }, writingRules: { kind: 'unconfirmed' } } })),
      'rules',
    )
    expect(s.state).toBe('attention')
    expect(s.detail).toBe(WRITING_RULES_UNCONFIRMED)
  })

  it('checked rulebook and agreed limits is set', () => {
    expect(section(deriveBrandSetupStatus(input()), 'rules').state).toBe('set')
  })
})

describe('Identity — the logo, colours and fonts (formerly Look)', () => {
  it('is unset when nothing was saved, and does not demand a scrape first', () => {
    const s = section(deriveBrandSetupStatus(input()), 'identity')
    expect(s.state).toBe('unset')
    expect(s.headline).toBe(LOOK_UNSET_HEADLINE)
    expect(s.detail).toBe(LOOK_UNSET_DETAIL + STOCK)
  })

  it('is set on a logo alone, and names what it found', () => {
    const s = section(
      deriveBrandSetupStatus(input({ logoUrl: 'https://x/logo.png', websiteUrl: 'https://www.takafulemarat.com' })),
      'identity',
    )
    expect(s.state).toBe('set')
    expect(s.headline).toBe('logo')
    expect(s.detail).toBe('Read from takafulemarat.com.' + STOCK)
  })

  it('leads with the typefaces and counts the colours', () => {
    const s = section(
      deriveBrandSetupStatus(
        input({
          visualIdentity: {
            palette: ['#111111', '#222222', '#333333'],
            website_signal: { fonts: ['Montserrat', 'Source Serif', 'Arial'], colors: [], logoUrl: null },
          } as never,
        }),
      ),
      'identity',
    )
    expect(s.headline).toBe('Montserrat · Source Serif · 3 colours')
  })

  it('is set from hand-set colours with no scrape', () => {
    const s = section(
      deriveBrandSetupStatus(input({ colorOverrides: { primary: '#df5216', text: '#171717' } })),
      'identity',
    )
    expect(s.state).toBe('set')
    expect(s.headline).toBe('2 colours')
    expect(s.detail).toBe(LOOK_HAND_SET_DETAIL + STOCK)
  })

  it('is set from an uploaded logo with no website-read logo', () => {
    const s = section(deriveBrandSetupStatus(input({ hasUploadedLogo: true })), 'identity')
    expect(s.state).toBe('set')
    expect(s.headline).toBe('logo')
    expect(s.detail).toBe(LOOK_HAND_SET_DETAIL + STOCK)
  })

  it('ENG-1332 — a picked carousel style alone does not set Identity (it is the Styles card\'s)', () => {
    const s = section(
      deriveBrandSetupStatus(
        input({
          visualIdentity: {
            style_reference_assignments: [
              { asset_id: 'a', slide_class: 'cover' },
              { asset_id: 'b', slide_class: 'content' },
            ],
          } as never,
        }),
      ),
      'identity',
    )
    expect(s.state).toBe('unset')
    expect(s.headline).not.toMatch(/styles/)
  })

  it('keeps scrape copy when a website read sits alongside hand-set colours', () => {
    const s = section(
      deriveBrandSetupStatus(
        input({
          logoUrl: 'https://x/logo.png',
          websiteUrl: 'https://www.takafulemarat.com',
          colorOverrides: { primary: '#df5216' },
        }),
      ),
      'identity',
    )
    expect(s.state).toBe('set')
    expect(s.headline).toBe('1 colour · logo')
    expect(s.detail).toBe('Read from takafulemarat.com.' + STOCK)
  })
})

describe('Identity — the narrator line (formerly the Sound card)', () => {
  it('a failed read says so, and never claims a voice', () => {
    const s = section(deriveBrandSetupStatus(input({ sound: null })), 'identity')
    expect(s.detail).toMatch(/narrator could not be checked/)
  })

  it('with neither voice, says the stock voice narrates, and the narrator never changes the state', () => {
    const s = section(deriveBrandSetupStatus(input()), 'identity')
    expect(s.state).toBe('unset')
    expect(s.detail).toMatch(/Narrator: the stock voice\.$/)
  })

  it('names a catalogue voice', () => {
    const s = section(
      deriveBrandSetupStatus(input({ sound: { ...SOUND_EMPTY, narrationVoice: { slug: 'liam', name: 'Liam' } } })),
      'identity',
    )
    expect(s.detail).toMatch(/Narrator: Liam\.$/)
  })

  it('says a clone that is not ready yet is not the voice being used', () => {
    const s = section(
      deriveBrandSetupStatus(
        input({ sound: { ...SOUND_EMPTY, clonedVoice: { id: 'c1', name: 'Amna', status: 'registering' } } }),
      ),
      'identity',
    )
    expect(s.detail).toMatch(/not ready yet/)
  })

  it('names the CLONE when both columns are set, matching what the renderer picks', () => {
    const s = section(
      deriveBrandSetupStatus(
        input({
          sound: {
            ...SOUND_EMPTY,
            narrationVoice: { slug: 'liam', name: 'Liam' },
            clonedVoice: { id: 'c1', name: 'Amna', status: 'ready' },
          },
        }),
      ),
      'identity',
    )
    expect(s.detail).toMatch(/Narrator: Amna\.$/)
    expect(s.detail).not.toMatch(/Liam/)
  })
})

describe('Styles (ENG-1332)', () => {
  it('names the carousel style and the video styles in use', () => {
    const s = section(deriveBrandSetupStatus(input({ styles: { ...STYLES, carousel: 'Aurum Story' } })), 'styles')
    expect(s.state).toBe('set')
    expect(s.headline).toBe('Carousels: Aurum Story · Reels: Evolving AI reel')
    expect(s.detail).toBe('Video carousels: Cream editorial.')
  })

  it('says the house style when no carousel style is chosen', () => {
    expect(section(deriveBrandSetupStatus(input()), 'styles').headline).toMatch(/^Carousels: the house style/)
  })

  it('a failed read is `unknown`, never a named style', () => {
    expect(section(deriveBrandSetupStatus(input({ styles: null })), 'styles').state).toBe('unknown')
  })
})

describe('Voice — a held draft on a live workspace (ENG-481 round 2)', () => {
  it('needs a check, and says which version the writer keeps', () => {
    const s = section(
      deriveBrandSetupStatus(
        input({ live: true, masterLens: { versionNumber: 5, isDefinitive: false, definitiveVersionNumber: 4 } }),
      ),
      'voice',
    )
    expect(s.state).toBe('attention')
    expect(s.headline).toBe('Version 5 · draft awaiting review.')
    expect(s.detail).toBe('The writer keeps version 4 until the review is applied.')
  })

  it('is NOT a draft before go-live — an unpromoted version there is the normal state', () => {
    const s = section(
      deriveBrandSetupStatus(
        input({ live: false, masterLens: { versionNumber: 2, isDefinitive: false, definitiveVersionNumber: null } }),
      ),
      'voice',
    )
    expect(s.state).toBe('set')
    expect(s.detail).toMatch(/Nothing reaches the writer until this client goes live/)
  })
})
