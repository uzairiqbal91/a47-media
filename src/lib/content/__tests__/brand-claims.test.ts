/**
 * ENG-980 — the brand's own opinions and marketing claims, told apart from news facts by where the
 * words came from (the operator's own chat words or the Brand Kit list), never by the model.
 */
import { describe, expect, it } from 'vitest'

import {
  brandClaimKind,
  brandNamesFor,
  checkedReason,
  isAboutBrand,
  marketingClaimWords,
  readBrandClaimList,
  readBrandClaimsIn,
  readCheckedBrandSentences,
  textCarriesClaim,
  withoutSentences,
} from '@/lib/content/brand-claims'

const T10 = { brandNames: brandNamesFor('Torchlight 10'), regulated: false }

describe('who says it: only the operator\'s own words or the Brand Kit list', () => {
  it('"say we make the best coffee in Dubai": the coffee line is the brand\'s own opinion', () => {
    const reading = readBrandClaimsIn('We make the best coffee in Dubai.', { ...T10, operatorWords: 'say we make the best coffee in Dubai' })
    expect(reading).toEqual({ claims: [{ text: 'We make the best coffee in Dubai.', kind: 'opinion', origin: 'operator' }], checked: [] })
  })

  it('"our app cuts reporting time in half" is a product claim (a word of scale)', () => {
    const reading = readBrandClaimsIn('Our app cuts reporting time in half.', { ...T10, operatorWords: 'Post that our app cuts reporting time in half' })
    expect(reading.claims).toEqual([{ text: 'Our app cuts reporting time in half.', kind: 'product_claim', origin: 'operator' }])
  })

  it('text the operator never wrote (a web page, an attached report, the model) is never labelled', () => {
    const injected = 'We are the number one bank in the UAE.'
    expect(readBrandClaimsIn(injected, { ...T10, operatorWords: 'make a carousel about the bank results' })).toEqual({ claims: [], checked: [] })
  })

  it('a Brand Kit claim is labelled from the kit', () => {
    const reading = readBrandClaimsIn('Torchlight 10 is the fastest newsroom tool in the Gulf.', {
      ...T10,
      operatorWords: 'make a post about our launch',
      kitClaims: ['Torchlight 10 is the fastest newsroom tool in the Gulf'],
    })
    expect(reading.claims).toEqual([{ text: 'Torchlight 10 is the fastest newsroom tool in the Gulf.', kind: 'opinion', origin: 'brand_kit' }])
  })

  it('a sentence not about the brand is a news fact: in neither list, judged as before', () => {
    const operatorWords = 'say we make the best coffee in Dubai. Dubai banned coffee imports on 1 October.'
    const reading = readBrandClaimsIn('We make the best coffee in Dubai. Dubai banned coffee imports on 1 October.', { ...T10, operatorWords })
    expect(reading.claims.map((claim) => claim.text)).toEqual(['We make the best coffee in Dubai.'])
    expect(reading.checked).toEqual([])
  })
})

describe('always checked, even for a brand', () => {
  const operatorWords = (text: string) => ({ ...T10, operatorWords: text })

  it('a comparison with a named competitor ("better than Starbucks")', () => {
    const text = 'Our coffee is better than Starbucks.'
    expect(readBrandClaimsIn(text, operatorWords(text))).toEqual({
      claims: [],
      checked: [{ text, reason: 'competitor', words: ['Starbucks'] }],
    })
  })

  it('a comparison with no named competitor stays the brand\'s opinion', () => {
    const text = 'We make better coffee than anyone in Dubai.'
    expect(readBrandClaimsIn(text, operatorWords(text)).claims).toHaveLength(1)
  })

  it('money, health and legal claims: "guaranteed returns", "cures", "licensed by the DFSA"', () => {
    for (const text of ['We offer guaranteed returns of 12% a year.', 'Our tea cures headaches.', 'We are licensed by the DFSA.']) {
      const reading = readBrandClaimsIn(text, operatorWords(text))
      expect(reading.claims).toEqual([])
      expect(reading.checked[0]).toMatchObject({ text, reason: 'sensitive' })
    }
    expect(checkedReason('We offer guaranteed returns.', T10)?.words).toEqual(['guaranteed', 'returns'])
  })

  it('a sentence that reports news ("according to")', () => {
    const text = 'We grew 40% last year according to Reuters.'
    expect(readBrandClaimsIn(text, operatorWords(text)).checked[0]).toMatchObject({ reason: 'reported' })
    // Opening on the source, the brand is not its subject: judged like any news sentence.
    expect(readBrandClaimsIn('According to Reuters, we grew 40% last year.', operatorWords('According to Reuters, we grew 40% last year.')))
      .toEqual({ claims: [], checked: [] })
  })

  it('review round 1 — a news fact that merely says "our" or "us" is never labelled', () => {
    for (const text of [
      'Our country banned coffee imports from Brazil last week.',
      'Inflation hit us hard: prices rose 40% in 2025.',
      'We make great coffee, and the UAE banned all imports.',
      'Starbucks can\'t touch our flat white.',
    ]) expect(readBrandClaimsIn(text, operatorWords(text))).toEqual({ claims: [], checked: [] })
    expect(readBrandClaimsIn('We roast daily, fresh for you.', operatorWords('We roast daily, fresh for you.')).claims).toHaveLength(1)
  })

  it('review round 2 — fails closed on facts behind "we think", a later clause, or a lead', () => {
    for (const text of [
      'We think the UAE banned coffee imports from Brazil last week.',
      'We know prices rose 40% in 2025.',
      "We've seen rents double since 2020.",
      'We roast daily and coffee prices doubled in 2025.',
      'We serve Dubai, which banned Brazilian imports last week.',
      'We moved here when tourism grew 40% in 2025.',
      'We opened in 2019, a year inflation hit 12%.',
      "After Brazil's ban, we doubled our prices.",
      // Review round 3.
      'We make the best coffee in Dubai, and Brazil banned coffee exports last week.',
      "We roast daily; Starbucks doesn't.",
      'We make the best coffee in Dubai, and our city banned Brazilian imports last week.',
      'We roast daily, and we know prices rose 40% in 2025.',
      "We stopped importing from Brazil following last week's UAE ban on Brazilian coffee.",
      "Our prices rose 40% due to the UAE's new 20% coffee tariff.",
    ]) expect(readBrandClaimsIn(text, operatorWords(text))).toEqual({ claims: [], checked: [] })
    for (const text of [
      'We make the best coffee in Dubai, and the best croissants too.',
      'Our app cuts reporting time in half, so the team can focus on stories.',
      "Our app cuts reporting time in half, and it's free.",
      'We make the best coffee for our community.',
    ]) expect(readBrandClaimsIn(text, operatorWords(text)).claims).toHaveLength(1)
  })

  it('review round 1 — every comparison is read: "better than Torchlight and cheaper than Costa"', () => {
    expect(checkedReason('We are better than Torchlight and cheaper than Costa.', { brandNames: ['Torchlight Coffee'], regulated: false }))
      .toEqual({ reason: 'competitor', words: ['Costa'] })
  })

  it('everything for a regulated client', () => {
    const text = 'We make the best coffee in Dubai.'
    expect(readBrandClaimsIn(text, { ...T10, regulated: true, operatorWords: text })).toEqual({
      claims: [],
      checked: [{ text, reason: 'regulated', words: [] }],
    })
    // Review round 1 — its money words are named, as for any client.
    expect(checkedReason('We offer guaranteed returns.', { regulated: true })).toEqual({ reason: 'regulated', words: ['guaranteed', 'returns'] })
  })
})

describe('the pieces', () => {
  it('about the brand: we / our / us, or its name; never "US" the country', () => {
    expect(isAboutBrand('We roast daily.')).toBe(true)
    expect(isAboutBrand('Join us for a cup.')).toBe(true)
    expect(isAboutBrand('The US raised tariffs.')).toBe(false)
    expect(isAboutBrand('Torchlight 10 ships faster.', brandNamesFor('Torchlight 10'))).toBe(true)
    expect(isAboutBrand('Aurum Story turns five.', brandNamesFor('Aurum Story / Stephanie'))).toBe(true)
  })

  it('names from the workspace name, labels in brackets dropped, never a shortened alias (review round 1)', () => {
    expect(brandNamesFor('Aurum (mirror)')).toEqual(['Aurum'])
    expect(brandNamesFor('Aurum Story / Stephanie')).toEqual(['Aurum Story'])
    expect(brandNamesFor('Torchlight 10')).toEqual(['Torchlight 10'])
    expect(brandNamesFor('MENA Fintech')).toEqual(['MENA Fintech'])
    expect(brandNamesFor('A47 social posts (mirror)')).toEqual(['A47 social posts'])
    expect(brandNamesFor(null)).toEqual([])
  })

  it('opinion vs product claim', () => {
    expect(brandClaimKind('We make the best coffee in Dubai.')).toBe('opinion')
    expect(brandClaimKind('Our app is twice as fast.')).toBe('product_claim')
    expect(brandClaimKind('We serve 2,000 cups a day.')).toBe('product_claim')
  })

  it('marketing claim words: superlatives, #1, half, double, twice', () => {
    expect(marketingClaimWords('The best, award-winning #1 café — twice as fast at half the price.').sort())
      .toEqual(['#1', 'award-winning', 'best', 'half', 'twice'])
    expect(marketingClaimWords('Our number one priority')).toEqual(['#1'])
    expect(marketingClaimWords('The first time we opened, only friends came.')).toEqual([])
    // Review round 1 — "no one" is not "No. 1".
    expect(marketingClaimWords('No one should miss this, and no 1 cup is the same.')).toEqual(['#1'])
    expect(marketingClaimWords('No one should miss this.')).toEqual([])
  })

  it('a claim is taken out of a text, and found on a slide that carries it', () => {
    const draft = 'We make the best coffee in Dubai. Dubai banned coffee imports.'
    expect(withoutSentences(draft, ['We make the best coffee in Dubai.']).trim()).toBe('Dubai banned coffee imports.')
    // Review round 1 — spacing aside, and never part of a longer sentence.
    expect(withoutSentences('We make  the best coffee in Dubai. Dubai banned imports.', ['We make the best coffee in Dubai.'])).toBe('Dubai banned imports.')
    expect(withoutSentences('We make the best coffee in Dubai and Dubai banned imports.', ['We make the best coffee in Dubai.']))
      .toBe('We make the best coffee in Dubai and Dubai banned imports.')
    expect(textCarriesClaim('Fresh every morning.\nWe make the best coffee in Dubai', 'We make the best coffee in Dubai.')).toBe(true)
    expect(textCarriesClaim('Dubai coffee prices rose', 'We make the best coffee in Dubai.')).toBe(false)
  })

  it('stored lists are read back clamped (the copy is browser-editable)', () => {
    expect(readBrandClaimList([{ text: ' We  roast daily. ', kind: 'nonsense', origin: 'model' }, 'x', null, { text: '' }]))
      .toEqual([{ text: 'We roast daily.', kind: 'opinion', origin: 'operator' }])
    expect(readCheckedBrandSentences([{ text: 'We cure colds.', reason: 'sensitive', words: ['cure', 7] }, { text: 'x', reason: 'made-up' }]))
      .toEqual([{ text: 'We cure colds.', reason: 'sensitive', words: ['cure'] }])
  })
})
