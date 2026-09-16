/**
 * ENG-481 — the Brand Setup overview's one answer: what is set, what needs a check, what is
 * missing. Every sentence is pinned to the state that produces it, and `unknown` is never
 * folded into `unset`.
 */
import { describe, expect, it } from 'vitest'

import { deriveBrandSetupStatus, type BrandSetupStatusInput } from '@/lib/clients/brand-setup-status'
import type { RulesReviewState } from '@/lib/clients/rules-review-state'
import type { BrandSoundSummary } from '@/lib/clients/brand-setup-summary'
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
    ...overrides,
  }
}

function section(status: ReturnType<typeof deriveBrandSetupStatus>, id: string) {
  const found = status.sections.find((s) => s.id === id)
  if (!found) throw new Error(`no section ${id}`)
  return found
}

describe('the four sections, in order, and the counts', () => {
  it('lists voice, rules, look, sound', () => {
    const status = deriveBrandSetupStatus(input())
    expect(status.sections.map((s) => s.id)).toEqual(['voice', 'rules', 'look', 'sound'])
  })

  it('counts only `set` as set, and only `attention` as attention', () => {
    const status = deriveBrandSetupStatus(
      input({ rulesReview: { guideline: { kind: 'never_reviewed' }, writingRules: { kind: 'unconfirmed' } } }),
    )
    // voice set; rules attention; look unset; sound unset
    expect(status.setCount).toBe(1)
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

describe('Look', () => {
  it('is unset when nothing was saved, and does not demand a scrape first', () => {
    const s = section(deriveBrandSetupStatus(input()), 'look')
    expect(s.state).toBe('unset')
    expect(s.headline).toBe(LOOK_UNSET_HEADLINE)
    expect(s.detail).toBe(LOOK_UNSET_DETAIL)
  })

  it('is set on a logo alone, and names what it found', () => {
    const s = section(
      deriveBrandSetupStatus(input({ logoUrl: 'https://x/logo.png', websiteUrl: 'https://www.takafulemarat.com' })),
      'look',
    )
    expect(s.state).toBe('set')
    expect(s.headline).toBe('logo')
    expect(s.detail).toBe('Read from takafulemarat.com.')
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
      'look',
    )
    expect(s.headline).toBe('Montserrat · Source Serif · 3 colours')
  })

  it('is set from hand-set colours with no scrape', () => {
    const s = section(
      deriveBrandSetupStatus(input({ colorOverrides: { primary: '#df5216', text: '#171717' } })),
      'look',
    )
    expect(s.state).toBe('set')
    expect(s.headline).toBe('2 colours')
    expect(s.detail).toBe(LOOK_HAND_SET_DETAIL)
  })

  it('is set from an uploaded logo with no website-read logo', () => {
    const s = section(deriveBrandSetupStatus(input({ hasUploadedLogo: true })), 'look')
    expect(s.state).toBe('set')
    expect(s.headline).toBe('logo')
    expect(s.detail).toBe(LOOK_HAND_SET_DETAIL)
  })

  it('is set from Cover / Content / Ending assignments with no scrape', () => {
    const s = section(
      deriveBrandSetupStatus(
        input({
          visualIdentity: {
            style_reference_assignments: [
              { asset_id: 'a', slide_class: 'cover' },
              { asset_id: 'b', slide_class: 'content' },
              { asset_id: 'c', slide_class: 'closing' },
            ],
          } as never,
        }),
      ),
      'look',
    )
    expect(s.state).toBe('set')
    expect(s.headline).toBe('styles')
    expect(s.detail).toBe(LOOK_HAND_SET_DETAIL)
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
      'look',
    )
    expect(s.state).toBe('set')
    expect(s.headline).toBe('1 colour · logo')
    expect(s.detail).toBe('Read from takafulemarat.com.')
  })
})

describe('Sound — two settings today, reported as two', () => {
  it('a failed read is `unknown`, never "not set"', () => {
    const s = section(deriveBrandSetupStatus(input({ sound: null })), 'sound')
    expect(s.state).toBe('unknown')
  })

  it('is unset with neither voice, and says what narrates meanwhile', () => {
    const s = section(deriveBrandSetupStatus(input()), 'sound')
    expect(s.state).toBe('unset')
    expect(s.detail).toMatch(/stock narrator/)
  })

  it('a catalogue voice reads EVERYTHING, not just video', () => {
    // ENG-481 PR 2 — the card used to split the two settings. One voice now reads every narrated
    // output, so promising that "audio still uses stock" would be telling the operator the
    // opposite of what will happen.
    const s = section(
      deriveBrandSetupStatus(input({ sound: { ...SOUND_EMPTY, narrationVoice: { slug: 'liam', name: 'Liam' } } })),
      'sound',
    )
    expect(s.state).toBe('set')
    expect(s.headline).toBe('Liam reads every video and every audio piece.')
    expect(s.detail).not.toMatch(/stock/)
  })

  it('a clone reads EVERYTHING too', () => {
    const s = section(
      deriveBrandSetupStatus(
        input({ sound: { ...SOUND_EMPTY, clonedVoice: { id: 'c1', name: 'Amna', status: 'ready' } } }),
      ),
      'sound',
    )
    expect(s.state).toBe('set')
    expect(s.headline).toBe('Amna reads every video and every audio piece.')
    expect(s.detail).not.toMatch(/stock/)
  })

  it('says a clone that is not ready yet is not the voice being used', () => {
    const s = section(
      deriveBrandSetupStatus(
        input({ sound: { ...SOUND_EMPTY, clonedVoice: { id: 'c1', name: 'Amna', status: 'registering' } } }),
      ),
      'sound',
    )
    expect(s.detail).toMatch(/not ready yet/)
  })

  it('names the CLONE when both columns are set, matching what the renderer picks', () => {
    // The resolver prefers the clone. A card naming the other one would describe a voice no piece
    // will ever be read in.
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
      'sound',
    )
    expect(s.headline).toBe('Amna reads every video and every audio piece.')
    expect(s.headline).not.toMatch(/Liam/)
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
