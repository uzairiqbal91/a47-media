/**
 * ENG-599 — `splitTopics` and `repairTopics`.
 *
 * The failing case is A47 News's LIVE definitive lens, verbatim. It is the only one of 114 stored
 * lens versions that is damaged, and it is damaged because the model used commas as separators AND
 * wrote topics containing their own comma-separated examples.
 */
import { describe, expect, it } from 'vitest'

import { repairTopics, splitTopics } from '../master-lens-parser'

/** Exactly what A47's model emitted, and exactly what got stored from it. */
const A47_EMITTED =
  'UAE expat life, Money (remittances, gold), Cultural events (cricket, football), '
  + 'Daily logistics (visa, commute, rent)'
const A47_STORED_BROKEN = [
  'UAE expat life', 'Money (remittances', 'gold)', 'Cultural events (cricket',
  'football)', 'Daily logistics (visa', 'commute', 'rent)',
]
const A47_CORRECT = [
  'UAE expat life',
  'Money (remittances, gold)',
  'Cultural events (cricket, football)',
  'Daily logistics (visa, commute, rent)',
]

describe('splitTopics', () => {
  it('does not cut through a bracketed list — the A47 case', () => {
    expect(splitTopics(A47_EMITTED)).toEqual(A47_CORRECT)
  })

  it('still splits on the separator the sysprompt actually specifies', () => {
    expect(splitTopics('Box Office · Casting · Industry Controversies')).toEqual([
      'Box Office', 'Casting', 'Industry Controversies',
    ])
    expect(splitTopics('Cricket • PSL • ICC')).toEqual(['Cricket', 'PSL', 'ICC'])
  })

  it('keeps a bracketed topic whole when bullets are the separator', () => {
    // MEASURED: Myco Sports's live lens stores `Football (Soccer)` intact, because its model used
    // bullets. That row is the proof the old splitter only failed on the comma path.
    expect(splitTopics('Cricket · Football (Soccer) · MMA')).toEqual([
      'Cricket', 'Football (Soccer)', 'MMA',
    ])
  })

  it('swallows the rest of the line on an unclosed bracket rather than shredding it', () => {
    // The deliberate failure preference: one over-long topic still rejoins to the right string and
    // still reads correctly. Shredding invents topics that were never written.
    expect(splitTopics('Money (remittances, gold, Cultural events')).toEqual([
      'Money (remittances, gold, Cultural events',
    ])
  })

  it('handles square brackets and empty input', () => {
    expect(splitTopics('Markets [oil, gas] · Policy')).toEqual(['Markets [oil, gas]', 'Policy'])
    expect(splitTopics('')).toEqual([])
    expect(splitTopics('  ,  ,  ')).toEqual([])
  })
})

describe('repairTopics', () => {
  it('rebuilds A47’s four real topics from the eight stored fragments', () => {
    expect(repairTopics(A47_STORED_BROKEN)).toEqual(A47_CORRECT)
  })

  it('is the same function as the fix — repairing equals re-parsing what was emitted', () => {
    // This is why the repair is not a second, differently-wrong rule applied to bad data.
    expect(repairTopics(A47_STORED_BROKEN)).toEqual(splitTopics(A47_EMITTED))
  })

  it('leaves an undamaged array untouched, so it is safe to run over every row', () => {
    for (const intact of [
      ['Cricket', 'Football (Soccer)', 'MMA', 'Olympic Sports', 'Hockey'],   // Myco Sports, live
      ['Pakistan Cricket', 'PSL', 'ICC Tournaments', 'PCB Administration'],   // Geo, live
      ['UAE expat life'],
      [],
    ]) {
      expect(repairTopics(intact)).toEqual(intact)
    }
  })

  it('does not lose content — the rejoined string is unchanged by the repair', () => {
    // The invariant that makes this safe on production lens data: repairing changes where the
    // BOUNDARIES are, never the characters. `beatFromLensPayload` rejoins with ', ', so a repair
    // that altered the joined text would silently change a client's beat.
    expect(repairTopics(A47_STORED_BROKEN).join(', ')).toBe(A47_STORED_BROKEN.join(', '))
  })
})
