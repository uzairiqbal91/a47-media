import { describe, expect, it } from 'vitest'

import { plainReason, plainReasonOrNull } from '../plain-reason'

/**
 * ENG-608 — the fixtures are the sentences production actually showed clients (THR 09-11, Saqib
 * 09-12 and 09-13, and three passed-over reasons), not shapes guessed from the regex.
 */
describe('plainReason', () => {
  it('⚠ translates the gate label THR\'s client saw, and keeps every other word', () => {
    const thr =
      "No candidate in today's pack is genuine film/TV business news backed by a verifiable source — "
      + 'the only entertainment items are unverified social posts (Chris Rock, Zahra, Venice Film '
      + 'Festival, Deadline exclusives) which fail G2 source-strength since a social repost is never a source'
    expect(plainReason(thr)).toBe(
      "No candidate in today's pack is genuine film/TV business news backed by a verifiable source — "
      + 'the only entertainment items are unverified social posts (Chris Rock, Zahra, Venice Film '
      + 'Festival, Deadline exclusives) which fail the sourcing test since a social repost is never a source',
    )
  })

  it('⚠ translates G0 — the gate added for every brand on 2026-09-14 (ENG-642)', () => {
    /**
     * The GATE regex was `G([1-6])` and the name alternation had no `beat`; a G0 sentence would
     * have reached the card raw — the ENG-608 defect, one code over. Caught in the U4 devil review.
     */
    expect(plainReason('football match report, fails G0 beat — outside the fintech beat')).toBe(
      'football match report, fails the on-the-beat test — outside the fintech beat',
    )
    expect(plainReason('rejected under G0')).toBe('rejected under the on-the-beat test')
  })

  it('⚠ translates the score pair Saqib read, twice, without losing the number', () => {
    expect(
      plainReason(
        "The only candidates that clear the news-not-opinion and brand-safety gates are corporate/vendor "
        + "AI stories that fail the weekend bar's calendar/saveability requirement (P5+P6 under 3) — "
        + 'nothing today is a guide, list or seasonal explainer strong enough for the weekend slot.',
      ),
    ).toBe(
      "The only candidates that clear the news-not-opinion and brand-safety gates are corporate/vendor "
      + "AI stories that fail the weekend bar's calendar/saveability requirement (season plus saveability under 3) — "
      + 'nothing today is a guide, list or seasonal explainer strong enough for the weekend slot.',
    )
    expect(
      plainReason('Nothing in today\'s pack clears the weekend bar — the AI-news candidates score well on depth and brand-fit but have no seasonal tie-in or save-and-send value, so P5+P6 falls short across the board.'),
    ).toMatch(/so season plus saveability falls short across the board\.$/)
  })

  it('translates a score dump in a passed-over reason', () => {
    expect(
      plainReason('Nepal flood aid scores P1:0 P2:0 P3:2 P4:2 P5:0 P6:0 P7:0 = 4, below weekend bar of 6'),
    ).toBe(
      'Nepal flood aid scores resident impact:0 buzz:0 diaspora relevance:2 depth:2 season:0 saveability:0 brand fit:0 = 4, below weekend bar of 6',
    )
    expect(plainReason('missing the weekend P5+P6 bar')).toBe('missing the weekend season plus saveability bar')
  })

  it('drops the rubric name written after the code, so nothing reads "the sourcing test source-strength"', () => {
    expect(plainReason('rejected under G1 news-not-opinion and G4 brand-safety')).toBe(
      'rejected under the news-not-opinion test and the brand-safety test',
    )
    expect(plainReason('P5 season is 0')).toBe('season is 0')
    expect(plainReason('P5 + P6')).toBe('season plus saveability')
  })

  it('leaves clean prose, and codes it does not know, untouched', () => {
    const clean =
      "Today's surviving AI-news candidates are either political commentary, vendor-failure claims, or "
      + "predictions that fail our brand gates, and the one clean story (OpenAI IPO comments) doesn't clear the weekday score bar."
    expect(plainReason(clean)).toBe(clean)
    // Not ours: a model name, a road, a paper size, a real word.
    expect(plainReason('GPT-5 on the G7 agenda, printed on A4, page 2')).toBe('GPT-5 on the G7 agenda, printed on A4, page 2')
    expect(plainReason('a P8 that does not exist')).toBe('a P8 that does not exist')
    // Lower-case is a word, never a code.
    expect(plainReason('a g2 climb; p5 is a chess square')).toBe('a g2 climb; p5 is a chess square')
  })

  it('handles a missing value', () => {
    expect(plainReasonOrNull(null)).toBeNull()
    expect(plainReasonOrNull('   ')).toBeNull()
    expect(plainReasonOrNull('  fails G3  ')).toBe('fails the freshness test')
  })
})
