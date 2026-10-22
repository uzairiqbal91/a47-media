/**
 * ENG-1528 — a piece written from a client idea is never clean: the check only lists for the person
 * who approves it what nothing backs — figures, brand-claim words, and the names / dates the own-copy
 * check found — and with no text it says so.
 */
import { describe, expect, it } from 'vitest'

import { clientIdeaClaims, withoutBrandNames } from '../client-idea-claims'

const now = new Date('2026-10-21T00:00:00Z')
const base = { ideaClaims: [] as string[], writtenClaims: [] as string[], supportingResearch: '', confirmedFacts: '', sources: [], now }

describe('clientIdeaClaims', () => {
  it('flags a figure the writer added that no confirmed fact carries, and not one that is confirmed', () => {
    const record = clientIdeaClaims({
      ...base,
      written: 'Torchlight employs 42 field engineers. Each lantern costs RM 85 to build.',
      confirmedFacts: '- Torchlight employs 42 field engineers across Sabah and Sarawak.',
    })
    expect(record.status).toBe('flagged')
    expect(record.claims.join(' ')).toMatch(/85/)
    expect(record.claims.join(' ')).not.toMatch(/42/)
  })

  it('ENG-1578 — a script\'s section headings are not claims; a name the body uses, and a dated heading, still are', () => {
    const written = [
      'The Lounge Is the Product',
      '## Spot',
      'Most people walk past the lounge.',
      '## Explain',
      'Jamal Rahman built it for the night shift.',
      '## Joke',
      'Even the coffee clocks in.',
      '## Takeaway in 2027',
      'Come by.',
    ].join('\n')
    const record = clientIdeaClaims({ ...base, written, writtenClaims: ['Spot', 'Explain', 'Joke', 'Takeaway', 'Jamal Rahman', '2027'] })
    expect(record.claims).not.toEqual(expect.arrayContaining(['Spot']))
    expect(record.claims).not.toContain('Explain')
    expect(record.claims).not.toContain('Joke')
    expect(record.claims).not.toContain('Takeaway')
    expect(record.claims).toEqual(expect.arrayContaining(['Jamal Rahman', '2027']))
  })

  it('ENG-1578 (review) — a name only in a heading that reads as a sentence is still a claim', () => {
    const written = ['The Lounge Is the Product', '## Why Khazanah Backed the Lounge', 'The fund put money in.'].join('\n')
    const record = clientIdeaClaims({ ...base, written, writtenClaims: ['Khazanah'] })
    expect(record.claims).toContain('Khazanah')
  })

  it('flags a brand-claim word ("best") even with no figure', () => {
    const record = clientIdeaClaims({ ...base, written: "Torchlight makes Malaysia's best school lanterns." })
    expect(record.status).toBe('flagged')
  })

  it('keeps the idea\'s claims the piece carries and the written piece\'s own-copy claims (names, dates) on the list', () => {
    const record = clientIdeaClaims({ ...base, written: 'We reached our 1,000th school.', ideaClaims: ['1,000th'], writtenClaims: ['Aminah'] })
    expect(record.claims).toEqual(['1,000th', 'Aminah'])
  })

  it('drops the idea\'s claims the piece left out — its format words are noise (staging 142034af: "60-second")', () => {
    const record = clientIdeaClaims({ ...base, written: 'We start with one school and the teacher.', ideaClaims: ['60-second', 'ENG-1528'] })
    expect(record.claims).toEqual([])
    expect(record.status).toBe('review')
  })

  it('never reads the brand\'s own name as a figure ("Torchlight 10", "Torchlight 10’s")', () => {
    const record = clientIdeaClaims({
      ...base,
      written: 'Torchlight 10’s team listens first. Torchlight 10 lights 40 schools a year.',
      brandNames: ['Torchlight 10'],
    })
    expect(record.claims).toEqual(['40'])
  })

  it('nothing found is still a person\'s call, never clean', () => {
    expect(clientIdeaClaims({ ...base, written: 'We start with one school and the teacher.' }).status).toBe('review')
  })

  it('no text is unchecked', () => {
    expect(clientIdeaClaims({ ...base, written: '  ' }).status).toBe('unchecked')
  })
})

describe('clientIdeaClaims — a name that holds the brand\'s (review of the first cut)', () => {
  it('keeps "Torchlight 10 Foundation" from the idea when the piece carries it', () => {
    const record = clientIdeaClaims({
      ...base,
      written: 'The Torchlight 10 Foundation pays for the lanterns.',
      ideaClaims: ['Torchlight 10 Foundation', '10’s'],
      brandNames: ['Torchlight 10'],
    })
    expect(record.claims).toEqual(['Torchlight 10 Foundation'])
  })
})

describe('clientIdeaClaims — ordinary words with a capital (staging 8d1451c2)', () => {
  it('drops "Classroom", "Gets", "Power", "Assess", "Map" that the piece or the idea use in lower case, and keeps a real name', () => {
    const record = clientIdeaClaims({
      ...base,
      written: 'Before a Classroom Gets Power\nFirst, listen. Next, assess the hours. Then map the charging point and power the classroom. Each school follows Listen, Assess, Map, Power. Aminah leads it.',
      idea: 'How we choose which school gets a lantern.',
      writtenClaims: ['Classroom', 'Gets', 'Power', 'Assess', 'Map', 'Aminah'],
    })
    expect(record.claims).toEqual(['Aminah'])
  })

  it('keeps a month ("May") and a name used mid-sentence ("Will"), whatever lower-case "may" / "will" there is (review)', () => {
    const record = clientIdeaClaims({
      ...base,
      written: 'A new lantern\nThe school may open in May. We asked Will, and he will help.',
      writtenClaims: ['May', 'Will'],
    })
    expect(record.claims).toEqual(['May', 'Will'])
  })

  it('never drops a brand-claim word the figure check found, capitalised or not', () => {
    const record = clientIdeaClaims({ ...base, written: 'Best lanterns in Sabah. We make the best lanterns.', writtenClaims: ['Best'] })
    expect(record.status).toBe('flagged')
    expect(record.claims.some((claim) => /best/i.test(claim))).toBe(true)
  })
})

describe('withoutBrandNames', () => {
  it('blanks the whole name and its possessive, ignoring case, and nothing inside another word', () => {
    expect(withoutBrandNames('torchlight 10’s team and Torchlight 100 rivals', ['Torchlight 10'])).toBe('  team and Torchlight 100 rivals')
  })
})
