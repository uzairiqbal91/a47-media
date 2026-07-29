import { describe, it, expect } from 'vitest'
import { isArticleTextRequest } from './article-text-format'

/**
 * The gate that decides whether a `modality:"text"` piece gets in-body source photos and has its
 * `[Image N: …]` placeholders stripped. Both behaviours are article-only: applied to a script they
 * splice photos into it and delete the `[VISUAL: …]` cues that ARE the deliverable.
 */
describe('isArticleTextRequest', () => {
  it('treats a legacy fixed-spec run (no free-form description) as an article', () => {
    // Pre-#369 runs have no `format_intent`; they were always articles, and the gate must not
    // silently turn the feature off for them.
    expect(isArticleTextRequest(undefined)).toBe(true)
    expect(isArticleTextRequest(null)).toBe(true)
    expect(isArticleTextRequest('')).toBe(true)
  })

  it('classifies ordinary article requests as articles', () => {
    for (const d of [
      'a long-form explainer on the transfer window',
      'a 1200-word news article about the budget',
      'a listicle of the ten biggest moves',
      'a press release announcing the partnership',
      'an opinion piece on central bank policy',
    ]) {
      expect(isArticleTextRequest(d)).toBe(true)
    }
  })

  it('vetoes script and verse forms, which must stay pure text', () => {
    for (const d of [
      'a 60-second video script',
      'a screenplay for the opening scene',
      'a shot list for the stadium package',
      'a shotlist for the stadium package',
      'a two-minute voice over',
      'a two-minute voiceover',
      'a monologue for the presenter',
      'a storyboard for the explainer',
      'a sonnet about the derby',
      'a haiku',
      'song lyrics for the anthem',
      'an Instagram caption',
      'a tweet thread',
      'teleprompter copy for the anchor',
    ]) {
      expect(isArticleTextRequest(d)).toBe(false)
    }
  })

  it('vetoes the PLURAL forms too — the natural way an operator asks for several', () => {
    // A singular-only word list silently lets "two video scripts" through, and letting a script
    // through is the corrupting direction: photos get spliced in and `[VISUAL: …]` cues deleted.
    for (const d of [
      'two 60-second video scripts',
      'three screenplays',
      'shot lists for both packages',
      'a couple of voice overs',
      'two monologues for the presenter',
      'storyboards for the series',
      'a few sonnets',
      'some haikus',
      'five tweets',
      'two threads about the match',
      'teleprompters for both anchors',
      'some captions for the carousel',
    ]) {
      expect(isArticleTextRequest(d)).toBe(false)
    }
  })

  it('handles hyphenated spellings and the all-caps VO abbreviation', () => {
    for (const d of ['a two-minute voice-over', 'a shot-list for the package', 'a story-board', 'a 30s VO']) {
      expect(isArticleTextRequest(d)).toBe(false)
    }
  })

  it('does NOT veto ordinary article topics that merely contain a deliverable noun in the plural', () => {
    // A bare plural vetoed 15 of 24 realistic article descriptions in review — silently stripping
    // real articles of their images. The plural only counts when the operator is ordering several.
    for (const d of [
      'a feature on the Python scripts behind the outage',
      'an explainer on closed captions and accessibility law',
      'a piece about Quran verses quoted in the ruling',
      'coverage of the president tweets on tariffs',
      'an article about Meta Threads and its growth',
      'a profile of the poems of Mahmoud Darwish',
      'a review of the screenwriter’s captions and credits',
    ]) {
      expect(isArticleTextRequest(d)).toBe(true)
    }
  })

  it('does NOT veto articles whose SUBJECT happens to be dialogue or narration', () => {
    // These are ordinary article topics. Vetoing them would strip a real article of its images —
    // the over-correction direction, caught in review.
    for (const d of [
      'an article on the dialogue between the two nations',
      'a piece about the narration of the war in state media',
      'a feature on picture framing in the old city',
      'a profile of Vo Nguyen Giap', // bare `vo` would have vetoed this
    ]) {
      expect(isArticleTextRequest(d)).toBe(true)
    }
  })

  it('matches case-insensitively and on word boundaries only', () => {
    expect(isArticleTextRequest('A SCRIPT for the promo')).toBe(false)
    // "transcript" and "description" contain script/verse substrings but are not the words.
    expect(isArticleTextRequest('an article about the transcript release')).toBe(true)
    expect(isArticleTextRequest('a piece on universal healthcare')).toBe(true)
  })
})
