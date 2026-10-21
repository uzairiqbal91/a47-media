/**
 * ENG-1528 — a piece written from a client idea is never clean: the check only lists for the person
 * who approves it what nothing backs — figures, brand-claim words, and the names / dates the own-copy
 * check found — and with no text it says so.
 */
import { describe, expect, it } from 'vitest'

import { clientIdeaClaims } from '../client-idea-claims'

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

  it('flags a brand-claim word ("best") even with no figure', () => {
    const record = clientIdeaClaims({ ...base, written: "Torchlight makes Malaysia's best school lanterns." })
    expect(record.status).toBe('flagged')
  })

  it('keeps the idea\'s and the written piece\'s own-copy claims (names, dates) on the list', () => {
    const record = clientIdeaClaims({ ...base, written: 'A short script.', ideaClaims: ['1,000th'], writtenClaims: ['Aminah'] })
    expect(record.claims).toEqual(['1,000th', 'Aminah'])
  })

  it('nothing found is still a person\'s call, never clean', () => {
    expect(clientIdeaClaims({ ...base, written: 'We start with one school and the teacher.' }).status).toBe('review')
  })

  it('no text is unchecked', () => {
    expect(clientIdeaClaims({ ...base, written: '  ' }).status).toBe('unchecked')
  })
})
