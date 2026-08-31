/**
 * ENG-391 — the reading-level measure.
 *
 * The instruments are deliberately splitter-free: our own superscript citation markers defeat the
 * sentence splitter on exactly the clients that carry a plain-language rule (ENG-377), so
 * words-per-sentence is unusable here. The tests that matter most are therefore the ones proving
 * that OUR OWN FURNITURE does not move the numbers — a measure that reacts to citations rather than
 * to prose would report a piece as "harder" for being well sourced.
 */
import { describe, it, expect } from 'vitest'
import { readingLevel, proseOnly, compareToClientWriting } from '../reading-level'

describe('our own furniture must not move the numbers', () => {
  const PLAIN = 'The bank cut its rate today. Traders had expected the move for weeks.'

  it('a superscript citation run does not lengthen the word it follows', () => {
    const cited = 'The bank cut its rate today.⁽⁷⁾ Traders had expected the move for weeks.⁽¹²⁾'
    expect(readingLevel(cited).charsPerWord).toBeCloseTo(readingLevel(PLAIN).charsPerWord, 10)
    expect(readingLevel(cited).words).toBe(readingLevel(PLAIN).words)
  })

  it('a URL is not counted as one enormous word', () => {
    const withUrl = `${PLAIN} See https://www.example.com/very/long/path/that/would/dominate for detail.`
    // Without stripping, that URL alone would drag charsPerWord well above any real prose value.
    expect(readingLevel(withUrl).charsPerWord).toBeLessThan(6)
  })

  it('markdown headers, bold and links do not count as difficulty', () => {
    const md = `## Rate decision\n\n**The bank** cut its \`rate\` today. Traders had expected the [move](https://x.test/a) for weeks.`
    const plainish = readingLevel(md)
    // Bounded against the plain text rather than asserted exactly: the link TEXT is real prose and
    // legitimately counts, so the two are close but not identical.
    expect(Math.abs(plainish.charsPerWord - readingLevel(PLAIN).charsPerWord)).toBeLessThan(1)
  })

  it('punctuation attached to a word is not difficulty', () => {
    expect(readingLevel('government, government; government.').charsPerWord).toBeCloseTo(10, 10)
  })
})

describe('the instruments actually discriminate', () => {
  const SIMPLE = 'The bank cut its rate. Traders had thought it would. Costs will fall for most people.'
  const DENSE =
    'The institution implemented accommodative monetary recalibration. Participants anticipated the intervention. Counterparty obligations subsequently diminished substantially.'

  it('dense prose scores higher on both instruments', () => {
    const s = readingLevel(SIMPLE)
    const d = readingLevel(DENSE)
    expect(d.charsPerWord).toBeGreaterThan(s.charsPerWord)
    expect(d.longWordShare).toBeGreaterThan(s.longWordShare)
  })

  it('long-word share is a proportion, not a count', () => {
    const one = readingLevel('obligations cat')
    expect(one.longWordShare).toBeCloseTo(0.5, 10)
    const many = readingLevel('obligations cat '.repeat(50))
    expect(many.longWordShare).toBeCloseTo(0.5, 10)
  })
})

describe('empty and hostile input', () => {
  it.each([null, undefined, '', '   ', '⁽⁷⁾', '## \n\n**', 'https://x.test/a'])(
    'returns zero words rather than dividing by zero for %s',
    (input) => {
      const r = readingLevel(input as string)
      expect(r).toEqual({ charsPerWord: 0, longWordShare: 0, words: 0 })
    },
  )

  it('proseOnly leaves ordinary prose alone', () => {
    expect(proseOnly('The bank cut its rate.').trim()).toBe('The bank cut its rate.')
  })
})

describe('comparison against the client’s own writing', () => {
  const CLIENT = ['The bank cut its rate today. Traders had thought it would happen.']

  it('reports our piece as denser when it is', () => {
    const c = compareToClientWriting(
      'The institution implemented accommodative recalibration affecting counterparty obligations.',
      CLIENT,
    )!
    expect(c).not.toBeNull()
    expect(c.charsPerWordDelta).toBeGreaterThan(0)
    // The client sample here has NO 8+ character words, so the relative long-word delta is
    // undefined rather than zero — see the type's own comment. `charsPerWord` carries the signal.
    expect(c.longWordShareDelta).toBeNull()
  })

  it('reports BOTH instruments when the client baseline can carry them', () => {
    const richer = ['The institution reported quarterly obligations. Traders had thought it would happen.']
    const c = compareToClientWriting(
      'The organisation implemented accommodative recalibration affecting counterparty obligations substantially.',
      richer,
    )!
    expect(c.charsPerWordDelta).toBeGreaterThan(0)
    expect(c.longWordShareDelta).not.toBeNull()
    expect(c.longWordShareDelta!).toBeGreaterThan(0)
  })

  it('a zero long-word baseline yields NULL, never 0 — the two mean different things', () => {
    // 0 would read as "our piece matches the client exactly". It must not be sayable by accident.
    const c = compareToClientWriting('obligations obligations', ['cat dog the a'])!
    expect(c.longWordShareDelta).toBeNull()
    expect(c.article.longWordShare).toBe(1)
  })

  it('reports roughly parity when the piece reads like the client', () => {
    const c = compareToClientWriting('The bank cut its rate today. Traders had thought it would.', CLIENT)!
    expect(Math.abs(c.charsPerWordDelta)).toBeLessThan(0.15)
  })

  it('returns null rather than inventing a threshold when there is nothing to compare against', () => {
    expect(compareToClientWriting('The bank cut its rate.', [])).toBeNull()
    expect(compareToClientWriting('', CLIENT)).toBeNull()
    expect(compareToClientWriting('The bank cut its rate.', ['', '  '])).toBeNull()
  })

  it('weights samples by length, not one-sample-one-vote', () => {
    // A 200-word sample must not carry the same weight as a 2,000-word one. Combining the text
    // before measuring is what makes that true; a mean of per-sample means would not.
    const short = ['aaa bbb']
    const long = ['obligations '.repeat(100)]
    const combined = compareToClientWriting('aaa bbb', [...short, ...long])!
    const shortOnly = compareToClientWriting('aaa bbb', short)!
    expect(combined.clientBaseline.charsPerWord).toBeGreaterThan(shortOnly.clientBaseline.charsPerWord)
  })
})
