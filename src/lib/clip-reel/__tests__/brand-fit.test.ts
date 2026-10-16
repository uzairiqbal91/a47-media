/**
 * ENG-1171 — brand fit is judged on what the clip shows, never "anything goes", and fails closed.
 */
import { describe, expect, it } from 'vitest'

import { BRAND_FIT_EXAMPLE, BRAND_FIT_MIN_SCORE, brandFitPromptBlock, brandFitReplySchema, readBrandFit, type BrandFitBrief } from '../brand-fit'

const brief: BrandFitBrief = {
  brandName: 'Torchlight 10',
  beat: 'Dubai transport and city life',
  profile: null,
  audience: 'UAE residents',
  regionLines: ['  G4 — never a tragedy as the video.'],
  offLimits: ['politics'],
  bannedBeats: [],
  redLines: ['no crypto promotion'],
  thingsWeNeverDo: [],
}

describe('the brand-fit prompt', () => {
  it('names the brand, its beat, audience, rules and the example the schema reads', () => {
    const block = brandFitPromptBlock(brief)
    // ENG-1182 — no story asked for: no story rule.
    expect(block).not.toMatch(/THIS story/)
    expect(brandFitPromptBlock({ ...brief, story: 'Dubai Miracle Garden reopens' })).toMatch(/reel about THIS story: "Dubai Miracle Garden reopens"\. fits is false, with score 0, when the video does not show this story/)
    expect(block).toContain('Torchlight 10')
    expect(block).toContain('Dubai transport and city life')
    expect(block).toContain('UAE residents')
    expect(block).toContain('Off limits: politics')
    expect(block).toContain('Red lines: no crypto promotion')
    expect(block).toContain('never a tragedy')
    expect(block).toContain(JSON.stringify(BRAND_FIT_EXAMPLE))
    expect(brandFitReplySchema.safeParse(BRAND_FIT_EXAMPLE).success).toBe(true)
  })

  it('a brand with no beat is judged against its profile — never "anything goes"', () => {
    const block = brandFitPromptBlock({ ...brief, beat: null, profile: 'Warm, local, practical stories for Dubai families.' })
    expect(block).toContain('declared no beat')
    expect(block).toContain('Dubai families')
    expect(block).not.toMatch(/nothing fails/i)
  })

  it('with no beat and no profile, only clips plainly for the audience fit', () => {
    const block = brandFitPromptBlock({ ...brief, beat: null, profile: null })
    expect(block).toContain('Only a clip plainly of interest to UAE residents fits')
  })
})

describe('the verdict', () => {
  it('a clear fit passes', () => {
    expect(readBrandFit(BRAND_FIT_EXAMPLE)).toEqual({ fits: true, score: 8, reason: BRAND_FIT_EXAMPLE.reason, hardRule: null, viralScore: 7, promo: false, offLimits: null })
  })

  it('a hard rule or a low score is never a fit, whatever the model said', () => {
    expect(readBrandFit({ ...BRAND_FIT_EXAMPLE, hard_rule: 'advert' })?.fits).toBe(false)
    expect(readBrandFit({ ...BRAND_FIT_EXAMPLE, hard_rule: 'accident' })?.hardRule).toBe('accident')
    expect(readBrandFit({ ...BRAND_FIT_EXAMPLE, score: BRAND_FIT_MIN_SCORE - 1 })?.fits).toBe(false)
    expect(readBrandFit({ ...BRAND_FIT_EXAMPLE, score: '9' })?.score).toBe(9)
  })

  it('fails closed: a missing or broken verdict is null (the hunt reads it as unfit)', () => {
    expect(readBrandFit(undefined)).toBeNull()
    expect(readBrandFit({ fits: 'yes' })).toBeNull()
    expect(readBrandFit({ ...BRAND_FIT_EXAMPLE, score: 14 })).toBeNull()
    expect(readBrandFit({ ...BRAND_FIT_EXAMPLE, reason: '' })).toBeNull()
  })

  it('an unknown hard rule is read as none, but the score still decides', () => {
    expect(readBrandFit({ ...BRAND_FIT_EXAMPLE, hard_rule: 'weather' })?.hardRule).toBeNull()
  })
})

describe('ENG-1182 — a video the operator pasted (Andre, 10 Oct)', () => {
  const base: BrandFitBrief = { brandName: 'Torchlight 10', beat: 'Dubai lifestyle', profile: null, audience: 'UAE residents', regionLines: [], offLimits: [], bannedBeats: ['party politics'], redLines: [], thingsWeNeverDo: [] }

  it('not judged on the beat; the hard rules and the brand\'s banned topics still apply', () => {
    const block = brandFitPromptBlock({ ...base, operatorChose: true })
    expect(block).toMatch(/do NOT judge whether its topic is on the brand's beat/)
    expect(block).not.toMatch(/The brand covers: Dubai lifestyle/)
    expect(block).toMatch(/Never covered: party politics/)
    expect(block).toMatch(/advert/)
  })

  it('a pasted video is never refused for relevance, nor for a writing-style "we never" rule', () => {
    const block = brandFitPromptBlock({ ...base, thingsWeNeverDo: ['Never use metaphors.'], operatorChose: true })
    expect(block).toMatch(/We never: Never use metaphors\./)
    expect(block).toMatch(/a reposted clip cannot break those/)
    expect(block).toMatch(/Never refuse for relevance, newsworthiness/)
  })

  it('an off-beat (low-score) pasted video fits; a hard rule never does', () => {
    const offBeat = { fits: true, score: 2, reason: 'off beat but breaks no rule', hard_rule: 'none', viral_score: 5 }
    expect(readBrandFit(offBeat)?.fits).toBe(false)
    expect(readBrandFit(offBeat, { operatorChose: true })?.fits).toBe(true)
    expect(readBrandFit({ ...offBeat, hard_rule: 'advert' }, { operatorChose: true })?.fits).toBe(false)
    expect(readBrandFit({ ...offBeat, fits: false, reason: 'party politics' }, { operatorChose: true })?.fits).toBe(false)
  })

  it('a style-matched video\'s pasted company promo is used and flagged; adverts still refused elsewhere (Andre, 14 Oct)', () => {
    const styled = brandFitPromptBlock({ ...base, operatorChose: true, storyChosen: true, styledPaste: true })
    expect(styled).toMatch(/company's own promo, launch or product video is allowed here/)
    expect(styled).toMatch(/"promo": true/)
    expect(styled).toContain('"promo":false,"off_limits":""}')
    expect(styled).not.toMatch(/a company promoting/)
    expect(styled).toMatch(/an accident, a crime, a death or a disaster/)
    // A chat reel's pasted clip (a repost) keeps refusing a company's own promo.
    expect(brandFitPromptBlock({ ...base, operatorChose: true })).toMatch(/a company promoting/)
    const promo = { fits: true, score: 6, reason: 'Videoclaw\'s own launch video', hard_rule: 'none', viral_score: 6, promo: true }
    expect(readBrandFit(promo, { operatorChose: true })).toMatchObject({ fits: true, promo: true })
    // Only a pasted clip carries the flag; a missing or odd field is false.
    expect(readBrandFit({ ...promo, score: 8 })?.promo).toBe(false)
    expect(readBrandFit({ ...promo, promo: 'yes' }, { operatorChose: true })?.promo).toBe(false)
  })

  it('a style-matched video\'s pasted clip skips the banned beats; off-limits topics are named and flagged, never refused; red lines still refuse (Andre, 14 + 15 Oct)', () => {
    const rules = { ...base, offLimits: ['party politics'], bannedBeats: ['Founder profiles — treats individuals as the story', 'Routine off-limits: war and active conflict'], redLines: ['no crypto promotion'] }
    const styled = brandFitPromptBlock({ ...rules, operatorChose: true, storyChosen: true, styledPaste: true })
    expect(styled).not.toMatch(/Founder profiles/)
    expect(styled).toMatch(/Sensitive topics for this brand: party politics; Routine off-limits: war and active conflict\. The operator pasted this video, so a sensitive topic does NOT refuse it/)
    expect(styled).not.toMatch(/Off limits:|Never covered:/)
    expect(styled).toMatch(/fits is true unless the video breaks a hard rule, a red line or a "we never" rule\./)
    expect(styled).toMatch(/Red lines: no crypto promotion/)
    expect(styled).toMatch(/"off_limits":""/)
    // Staging, 15 Oct (KiniTV, Anwar's 1998 arrest): made, the topic named for the plan card.
    const verdict = { fits: true, score: 6, reason: 'A political speech; it breaks no hard rule.', hard_rule: 'none', viral_score: 6, promo: false, off_limits: 'party politics' }
    expect(readBrandFit(verdict, { operatorChose: true, styledPaste: true })).toMatchObject({ fits: true, offLimits: 'party politics' })
    // Only a style-matched paste carries the flag.
    expect(readBrandFit(verdict, { operatorChose: true })?.offLimits).toBeNull()
    // A chat reel's pasted clip (a repost) keeps every banned beat.
    expect(brandFitPromptBlock({ ...rules, operatorChose: true })).toMatch(/Never covered: Founder profiles/)
  })
})

describe('ENG-1269 — a story the operator named for a style-matched video (staging, 13 Oct)', () => {
  const base: BrandFitBrief = { brandName: 'Torchlight 10', beat: 'UAE digital economy', profile: null, audience: 'UAE residents', regionLines: [], offLimits: [], bannedBeats: ['party politics'], redLines: [], thingsWeNeverDo: [] }

  it('judges the story, never the beat; the company\'s own footage of its product is the news, not an advert', () => {
    const block = brandFitPromptBlock({ ...base, story: 'Alexandr Wang and Muse', storyChosen: true })
    expect(block).toMatch(/The story: "Alexandr Wang and Muse"/)
    expect(block).toMatch(/do NOT judge whether its topic is on the brand's beat/)
    expect(block).not.toMatch(/The brand covers: UAE digital economy/)
    expect(block).toMatch(/does not show this story itself/)
    expect(block).toMatch(/is NOT an advert: it is the news/)
    expect(block).toMatch(/Never covered: party politics/)
    expect(block).toMatch(/SHOWS injured or dead people/)
  })

  it('a pasted video keeps its own rules', () => {
    expect(brandFitPromptBlock({ ...base, story: 'x', storyChosen: true, operatorChose: true })).toMatch(/The operator chose this video themselves/)
  })
})

describe('ENG-1278 — a clip must be footage of the story the operator chose', () => {
  const chosen = brandFitPromptBlock({ ...brief, storyChosen: true, story: 'Alexandr Wang launches Muse at Meta' })
  it('refuses songs, cartoons, memes, fan edits and compilations, even from the story\'s own subject', () => {
    expect(chosen).toMatch(/"not_the_story"/)
    expect(chosen).toMatch(/song or music video/)
    expect(chosen).toMatch(/fan edit/)
    expect(chosen).toMatch(/even when the story's own subject posted it/)
    // A product's own launch footage is still the news.
    expect(chosen).toMatch(/launch or demo video IS footage of the story/)
    expect(chosen).toMatch(/news report or broadcast package/)
  })
  it('a brand\'s own beat is never judged on it', () => {
    expect(brandFitPromptBlock(brief)).not.toMatch(/not_the_story/)
  })
  it('the verdict never lets a "not the story" clip through', () => {
    expect(readBrandFit({ ...BRAND_FIT_EXAMPLE, hard_rule: 'not_the_story' })).toMatchObject({ fits: false, hardRule: 'not_the_story' })
  })
})
