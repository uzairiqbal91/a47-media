/**
 * ENG-915 — no deck written about what the sources don't say.
 *
 * Staging piece 49bfe1cc (Torchlight 10, 29 Sept): asked for "the UAE's latest non-oil foreign trade
 * figures", research found one Argaam page on Saudi–UAE trade. The research article, its slides and
 * its caption were all about the gap, and "supplied" reached the reader. The fixtures below are that
 * piece's text, verbatim.
 */
import { describe, expect, it } from 'vitest'
import { isCaveatCopy, SUPPLIED_MATERIALS } from '@/lib/content/carousel-copy-meaning'
import { isReaderNote, stripReaderNotes } from '@/lib/content/reader-notes'
import { keepNarrationRetry, needsNarrationRetry, narratesItsSources, NO_SOURCES_TITLE, looksLikeAbsenceReport, synthesisParts } from '@/lib/ai/absence-report'

const COVER = 'The latest supplied trade figures cover Saudi–UAE flows, not the UAE’s total non-oil trade'
const SLIDE_4 = 'A UAE-wide trend requires trade figures covering all partners and comparable prior periods. Neither is included in the supplied July data. The reported figure describes Saudi–UAE trade, not the direction of the UAE’s overall non-oil trade.'
const CAPTION_HOOK = 'The latest supplied figures measure Saudi–UAE trade, not the UAE’s total non-oil foreign trade.'
const RESEARCH_TITLE = 'UAE Non-Oil Trade: Latest Supplied Figures Cover Saudi Bilateral Flows'
const RESEARCH_OVERVIEW = 'The supplied figures describe Saudi Arabia’s non-oil merchandise trade with the UAE in July 2026, rather than the UAE’s total non-oil foreign trade with all partners. [Argaam]'

describe('the slides of 49bfe1cc are caveat slides', () => {
  it('the cover: "the latest supplied trade figures"', () => {
    expect(isCaveatCopy(COVER, { cover: true })).toBe(true)
    expect(isCaveatCopy(COVER)).toBe(true)
  })

  it('slide 4: "the supplied July data"', () => {
    expect(isCaveatCopy(SLIDE_4)).toBe(true)
  })

  it('a cover about the scope of the figures, without "supplied", is a caveat cover', () => {
    expect(isCaveatCopy('The latest figures cover Saudi–UAE flows, not the UAE’s total non-oil trade', { cover: true })).toBe(true)
    expect(isCaveatCopy('July data covers one trading relationship rather than all UAE trade', { cover: true })).toBe(true)
    expect(isCaveatCopy('Figures cover SAR 9.75bn in Saudi–UAE trade, not total trade', { cover: true })).toBe(true)
  })

  it('"these supplied excerpts" with nothing hanging off the noun is still a note', () => {
    expect(isReaderNote('These supplied excerpts do not give a date.')).toBe(true)
    expect(isCaveatCopy('These two supplied reports differ on the total.')).toBe(true)
  })

  it('mid-sentence, "these supplied X" is a determiner, whatever follows (review r3, finding 1)', () => {
    for (const text of [
      'Nothing in these supplied excerpts from Reuters says so.',
      'The price is not described in these provided articles about the merger.',
    ]) expect(isReaderNote(text), text).toBe(true)
  })

  it('a pronoun subject is never walked past to a later noun (review r3, finding 2)', () => {
    expect(isReaderNote("Those supplied gas to Europe's data centres.")).toBe(false)
    expect(isReaderNote('These supplied documents to investigators and reports.')).toBe(false)
  })

  it('a cover about what the figures show is news (review r1, finding 1)', () => {
    for (const text of [
      'Inflation data reflect higher energy costs, not wages',
      'Data reflects a slowdown, not a collapse, economists say',
      'July data reflect exports that did not recover',
      'New figures describe a jobs market not seen since 2008',
      'The figures reflect a quarter in which sales did not grow',
      'New data covers a quarter that did not see growth',
    ]) expect(isCaveatCopy(text, { cover: true }), text).toBe(false)
  })

  it('the story at its real scope is not', () => {
    for (const text of [
      'Saudi–UAE non-oil trade hit SAR 9.75 billion in July',
      'Saudi Arabia’s non-oil merchandise trade with the UAE totalled SAR 9.75 billion in July 2026.',
      'The UAE was Saudi Arabia’s largest GCC trading partner in July, with a surplus of SAR 3.48 billion.',
    ]) {
      expect(isCaveatCopy(text, { cover: true }), text).toBe(false)
      expect(isCaveatCopy(text), text).toBe(false)
    }
  })

  it('a party that supplies or provides something is news, not a note', () => {
    for (const text of [
      'The ministry provided data on exports to the regulator.',
      'Russia supplied gas to Hungary through July.',
      'The equipment was supplied by a Korean firm.',
      'Insurance now covers flood damage, not just fire.',
      'The fund provided figures showing a 12% rise.',
      'Officials said the new figures show growth, not decline.',
      // review r1, finding 2
      'Five provided documents to the court.',
      'Witnesses: two provided statements to police',
      'Those provided the first official figures on the outbreak.',
      'Residents can call the provided numbers for help.',
      'Guests sat at the provided tables.',
      'This provided the context for the talks.',
      // review r2, finding 2 — a pronoun subject with its own object
      'This provided context for the talks.',
      'These provided data on the outbreak to the WHO.',
      'Those supplied information to investigators.',
      'This provided fresh figures on inflation.',
      'These two provided information to police.',
    ]) {
      expect(isCaveatCopy(text, { cover: true }), text).toBe(false)
      expect(isReaderNote(text), text).toBe(false)
    }
  })
})

describe('the caption: "supplied" never reaches the reader', () => {
  it('the hook sentence is a reader note', () => {
    expect(isReaderNote(CAPTION_HOOK)).toBe(true)
    expect(SUPPLIED_MATERIALS.test('Neither is included in the supplied July data.')).toBe(true)
  })

  it('is cut, and the story beside it stays', () => {
    const caption = `${CAPTION_HOOK}\n\nArgaam reports SAR 9.75 billion in non-oil merchandise trade between Saudi Arabia and the UAE in July 2026.`
    const result = stripReaderNotes(caption)
    expect(result.text).not.toMatch(/supplied/i)
    expect(result.text).toContain('SAR 9.75 billion')
  })

  it('a plain scope line is the one mention the caption is allowed', () => {
    expect(isReaderNote('These figures cover Saudi Arabia’s trade with the UAE only.')).toBe(false)
  })
})

describe('the research article: narratesItsSources', () => {
  it('flags the 49bfe1cc title and Overview', () => {
    expect(narratesItsSources(RESEARCH_TITLE, null)).toBe(true)
    expect(narratesItsSources(null, RESEARCH_OVERVIEW)).toBe(true)
  })

  it('passes the story told at its real scope', () => {
    expect(narratesItsSources(
      'Saudi–UAE Non-Oil Trade Reaches SAR 9.75 Billion in July',
      'Saudi Arabia’s non-oil merchandise trade with the UAE totalled SAR 9.75 billion in July 2026. [Argaam] These figures cover Saudi Arabia’s trade with the UAE only.',
    )).toBe(false)
    expect(narratesItsSources('', '')).toBe(false)
    expect(narratesItsSources(null, undefined)).toBe(false)
  })

  it('a reported absence, or a hedge, stays news', () => {
    expect(narratesItsSources('Terms of the Aramco deal were not disclosed', 'The company did not say when the plant will open, Reuters reported.')).toBe(false)
    expect(narratesItsSources(null, 'Whether demand holds remains to be seen; utilisation is not quantified.')).toBe(false)
  })
})

describe('needsNarrationRetry — which first drafts are asked for once more', () => {
  const narrated = `# ${RESEARCH_TITLE}\n\n## Overview\n${RESEARCH_OVERVIEW}`
  it('the 49bfe1cc draft is', () => {
    expect(needsNarrationRetry(narrated, { titleKept: true })).toBe(true)
  })

  it('an absence report never is — the ENG-443 guard refuses it (review r2, finding 1)', () => {
    const absence = '# No sources on Tesla Q3 earnings\n\n## Overview\nThe available reports do not address Tesla. They cover Ford.'
    expect(needsNarrationRetry(absence, { titleKept: true })).toBe(false)
    expect(needsNarrationRetry(absence, { titleKept: false })).toBe(false)
    expect(needsNarrationRetry('# Search Results Yield No Recent Statements from Lim Guan Eng\n\n## Overview\nThe supplied sources cover Singapore politics.', { titleKept: true })).toBe(false)
  })
})

describe('keepNarrationRetry — the one retry replaces the first draft only when it is better', () => {
  const scoped = '# Saudi–UAE Non-Oil Trade Reaches SAR 9.75 Billion in July\n\n## Overview\nSaudi Arabia’s non-oil merchandise trade with the UAE totalled SAR 9.75 billion in July 2026. [Argaam] These figures cover Saudi Arabia’s trade with the UAE only.\n\n## Key Findings\n…'
  it('keeps a retry told at its real scope', () => {
    expect(keepNarrationRetry(scoped, { titleKept: true })).toBe(true)
  })

  it('never keeps a failed, short, still-narrating or "No sources on…" retry', () => {
    expect(keepNarrationRetry(null, { titleKept: true })).toBe(false)
    expect(keepNarrationRetry('# Short', { titleKept: true })).toBe(false)
    expect(keepNarrationRetry(`# ${RESEARCH_TITLE}\n\n## Overview\n${RESEARCH_OVERVIEW}\n\n## Key Findings\nSaudi–UAE trade was SAR 9.75 billion. [Argaam]`, { titleKept: true })).toBe(false)
    expect(keepNarrationRetry('# UAE Trade: Data Gap in July Figures\n\n## Overview\nSaudi Arabia’s non-oil trade with the UAE totalled SAR 9.75 billion in July 2026. [Argaam]', { titleKept: true })).toBe(false)
    expect(keepNarrationRetry(`# No sources on UAE latest non-oil foreign trade figures\n\n## Overview\nThe sources cover Saudi Arabia’s trade with GCC partners in July 2026, including the UAE, rather than UAE-wide totals. [Argaam]`, { titleKept: false })).toBe(false)
  })

  it('reads the title only when it is the one kept (evergreen forces the topic)', () => {
    const narratedTitleOnly = scoped.replace(/^# .+$/m, `# ${RESEARCH_TITLE}`)
    expect(keepNarrationRetry(narratedTitleOnly, { titleKept: true })).toBe(false)
    expect(keepNarrationRetry(narratedTitleOnly, { titleKept: false })).toBe(true)
  })
})

describe('the no-sources title', () => {
  it('matches the title the synthesis prompt asks for, and the ENG-443 guard refuses it', () => {
    expect(NO_SOURCES_TITLE.test('No sources on UAE latest non-oil foreign trade figures')).toBe(true)
    expect(looksLikeAbsenceReport('No sources on UAE latest non-oil foreign trade figures')).toBe(true)
  })

  it('never a headline that merely opens on "No"', () => {
    expect(NO_SOURCES_TITLE.test('No Deal Reached in Brussels')).toBe(false)
    expect(NO_SOURCES_TITLE.test('Sources on the deal say talks stalled')).toBe(false)
  })
})

describe('synthesisParts', () => {
  it('reads the H1 and the Overview the summary is cut from', () => {
    const article = `# ${RESEARCH_TITLE}\n\n## Overview\n\n${RESEARCH_OVERVIEW}\n\n## Key Findings\n\nSaudi Arabia’s non-oil trade with the UAE totaled SAR 9.75 billion in July 2026. [Argaam]`
    expect(synthesisParts(article)).toEqual({ title: RESEARCH_TITLE, overview: RESEARCH_OVERVIEW })
  })

  it('falls back to the opening when there is no Overview', () => {
    const parts = synthesisParts('# A title\n\nFirst paragraph of the piece.')
    expect(parts).toEqual({ title: 'A title', overview: 'First paragraph of the piece.' })
  })
})
