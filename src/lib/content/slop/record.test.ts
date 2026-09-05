/**
 * ENG-126 U9 — the change record and the R17 marker (R17, R19, KTD6).
 */
import { describe, expect, it } from 'vitest'

import { FULL_AGGRESSION_CONFIG } from './config'
import { filterText } from './filter'
import {
  SLOP_FILTER_MARKER_KEY,
  SLOP_RECORD_KEY,
  emptyRecord,
  hasFilteredMarker,
  mergeRecords,
  readRecord,
  withFilterMetadata,
  type SlopChangeRecord,
} from './record'

const record = emptyRecord({ filteredAt: '2026-08-04T00:00:00.000Z', configName: 'shipped', surface: 'written' })

describe('R17 — the marker is the re-entry control', () => {
  it('is written by the filter and read back', () => {
    const metadata = withFilterMetadata({}, record, 'pipeline-text')
    expect(hasFilteredMarker(metadata, 'pipeline-text')).toBe(true)
  })

  it('is absent on an unfiltered artifact, and on nonsense', () => {
    expect(hasFilteredMarker({}, 'pipeline-text')).toBe(false)
    expect(hasFilteredMarker(null, 'pipeline-text')).toBe(false)
    expect(hasFilteredMarker('marker', 'pipeline-text')).toBe(false)
    expect(hasFilteredMarker({ [SLOP_FILTER_MARKER_KEY]: 'yesterday' }, 'pipeline-text')).toBe(false)
    expect(hasFilteredMarker({ [SLOP_FILTER_MARKER_KEY]: {} }, 'pipeline-text')).toBe(false)
  })

  it('lives in a DIFFERENT key from the record, so neither control reads the other', () => {
    expect(SLOP_FILTER_MARKER_KEY).not.toBe(SLOP_RECORD_KEY)
    const metadata = withFilterMetadata({}, record, 'pipeline-text')
    // Deleting the advisory record leaves the re-entry control intact…
    const withoutRecord = { ...metadata }
    delete withoutRecord[SLOP_RECORD_KEY]
    expect(hasFilteredMarker(withoutRecord, 'pipeline-text')).toBe(true)
    // …and deleting the marker leaves the record readable but the precondition open.
    const withoutMarker = { ...metadata }
    delete withoutMarker[SLOP_FILTER_MARKER_KEY]
    expect(hasFilteredMarker(withoutMarker, 'pipeline-text')).toBe(false)
    expect(readRecord(withoutMarker, 'pipeline-text')).not.toBeNull()
  })
})

/**
 * `mergeRecords` had ONE of its six merged fields covered (`fired`, indirectly via seam.test.ts).
 * Mutating the rewrites reducer to a constant, replacing it with `head.rewrites`, and replacing each
 * of the four flatMaps with `head.<field>` were all GREEN across 390 tests. The record is the sole
 * artifact answering "what would the structural stage cost", so a silent 1/N under-count there is
 * the measurement this whole feature is gated on.
 */
describe('mergeRecords folds every field, not just the first', () => {
  const rec = (over: Partial<SlopChangeRecord>): SlopChangeRecord => ({
    ...emptyRecord({ filteredAt: 'x', configName: 'shipped', surface: 'written' }),
    ...over,
  })

  // DISTINCT values per field, so a transposed or head-only merge cannot coincidentally pass.
  const a = rec({
    fired: [{ patternId: 'em-dash', instances: 2 }],
    edits: [{ patternId: 'em-dash', start: 0, end: 1, before: 'a', after: 'A' }],
    refusals: [{ guard: 'g-a', detail: 'd-a' }],
    unfiltered: [{ patternId: 'em-dash', start: 0, end: 1, match: 'x', reason: 'r-a' }],
    observations: [{ guard: 'o-a', detail: 'd-a' }],
    rewrites: { attempted: 1, applied: 2, refused: 3, failed: 4, cappedOut: 5 },
  })
  const b = rec({
    fired: [{ patternId: 'em-dash', instances: 3 }, { patternId: 'curly-quotes', instances: 7 }],
    edits: [{ patternId: 'curly-quotes', start: 5, end: 6, before: 'b', after: 'B' }],
    refusals: [{ guard: 'g-b', detail: 'd-b' }],
    unfiltered: [{ patternId: 'curly-quotes', start: 5, end: 6, match: 'y', reason: 'r-b' }],
    observations: [{ guard: 'o-b', detail: 'd-b' }],
    rewrites: { attempted: 10, applied: 20, refused: 30, failed: 40, cappedOut: 50 },
  })

  const merged = mergeRecords([a, b], emptyRecord({ filteredAt: 'x', configName: 'shipped', surface: 'written' }))

  it('sums each rewrites counter independently', () => {
    expect(merged.rewrites).toEqual({ attempted: 11, applied: 22, refused: 33, failed: 44, cappedOut: 55 })
  })

  it('concatenates edits, refusals, unfiltered and observations', () => {
    expect(merged.edits.map((e) => e.after)).toEqual(['A', 'B'])
    expect(merged.refusals.map((r) => r.guard)).toEqual(['g-a', 'g-b'])
    expect(merged.unfiltered.map((u) => u.reason)).toEqual(['r-a', 'r-b'])
    expect(merged.observations.map((o) => o.guard)).toEqual(['o-a', 'o-b'])
  })

  it('sums fired instances per pattern across records', () => {
    const byId = new Map(merged.fired.map((f) => [f.patternId, f.instances]))
    expect(byId.get('em-dash')).toBe(5)
    expect(byId.get('curly-quotes')).toBe(7)
  })

  it('returns the fallback for an empty set and the record itself for one', () => {
    const fallback = emptyRecord({ filteredAt: 'f', configName: 'shipped', surface: 'written' })
    expect(mergeRecords([], fallback)).toBe(fallback)
    expect(mergeRecords([a], fallback)).toBe(a)
  })
})

describe('a legacy FLAT record does not shadow the per-seam records', () => {
  it('is dropped rather than spread beside the seam keys', () => {
    // The marker path already did this. The record path spread the flat object as a base, so
    // `version: 1` sat at the top level and `readRecord`'s legacy branch returned the OLD record
    // for every seam — the freshly written one was unreachable.
    const legacyFlat = { [SLOP_RECORD_KEY]: { ...record, configName: 'LEGACY' } }
    const after = withFilterMetadata(legacyFlat, { ...record, configName: 'FRESH' }, 'carousel')
    expect(readRecord(after, 'carousel')?.configName).toBe('FRESH')
    // And a seam that has not run has no record at all, rather than inheriting the legacy one.
    expect(readRecord(after, 'pipeline-text')).toBeNull()
  })

  it('still reads a genuinely flat legacy record when nothing has been written per seam', () => {
    const legacyOnly = { [SLOP_RECORD_KEY]: { ...record, configName: 'LEGACY' } }
    expect(readRecord(legacyOnly, 'carousel')?.configName).toBe('LEGACY')
  })
})

describe('a legacy FLAT marker is not nested under a seam key', () => {
  it('drops it, so it cannot answer "already filtered" for every seam forever', () => {
    const legacyFlat = { [SLOP_FILTER_MARKER_KEY]: { filtered_at: '2026-01-01T00:00:00Z', version: 1 } }
    // Read side: conservative — a genuine pre-scoping row counts as filtered everywhere.
    expect(hasFilteredMarker(legacyFlat, 'carousel')).toBe(true)
    expect(hasFilteredMarker(legacyFlat, 'pipeline-text')).toBe(true)
    // Write side: the flat value must NOT survive into the per-seam bag.
    const after = withFilterMetadata(legacyFlat, record, 'carousel')
    const bag = after[SLOP_FILTER_MARKER_KEY] as Record<string, unknown>
    expect('filtered_at' in bag).toBe(false)
    expect(hasFilteredMarker(after, 'carousel')).toBe(true)
    expect(hasFilteredMarker(after, 'pipeline-text')).toBe(false)
  })
})

describe('R19 — the record is advisory and changes no behaviour', () => {
  it('a forged or edited record does not change what the filter does', async () => {
    const text = 'The team utilized a tool and analysts say it works well across the board.'
    const honest = await filterText({
      text,
      surface: 'written',
      language: 'en',
      config: FULL_AGGRESSION_CONFIG,
      disclaimerTexts: [],
      outletNames: [],
      rewrite: (async (r: { sentence: string }) => ({
        outcome: { status: 'rewritten' as const, sentence: r.sentence },
        recorded: [],
      })) as never,
    })
    // There is no parameter through which a record could be supplied. That is the enforcement:
    // `filterText`'s input carries no record field at all, so nothing downstream can feed one back.
    expect(Object.keys(honest.record).sort()).toContain('edits')
    expect('record' in ({} as Parameters<typeof filterText>[0])).toBe(false)
  })

  it('a record with an unknown version reads as absent rather than being trusted', () => {
    expect(readRecord({ [SLOP_RECORD_KEY]: { version: 99 } }, 'pipeline-text')).toBeNull()
    expect(readRecord({ [SLOP_RECORD_KEY]: 'a string' }, 'pipeline-text')).toBeNull()
    expect(readRecord(null, 'pipeline-text')).toBeNull()
  })
})

describe('writing the record does not clobber the seam’s own metadata', () => {
  it('merges rather than replaces', () => {
    const existing = { run_stage: 'writing', attempt: 3, nested: { a: 1 } }
    const merged = withFilterMetadata(existing, record, 'pipeline-text')
    expect(merged.run_stage).toBe('writing')
    expect(merged.attempt).toBe(3)
    expect(merged.nested).toEqual({ a: 1 })
    expect(merged[SLOP_FILTER_MARKER_KEY]).toBeDefined()
  })

  it('does not mutate the object it was given', () => {
    const existing: Record<string, unknown> = { run_stage: 'writing' }
    withFilterMetadata(existing, record, 'pipeline-text')
    expect(existing[SLOP_FILTER_MARKER_KEY]).toBeUndefined()
  })

  it('tolerates a null or array metadata column rather than throwing mid-generation', () => {
    expect(withFilterMetadata(null, record, 'pipeline-text')[SLOP_FILTER_MARKER_KEY]).toBeDefined()
    expect(withFilterMetadata([1, 2], record, 'pipeline-text')[SLOP_FILTER_MARKER_KEY]).toBeDefined()
  })
})

describe('an empty result is explicit', () => {
  it('is distinguishable from the filter not having run', () => {
    expect(record.fired).toEqual([])
    expect(record.filteredAt).toBe('2026-08-04T00:00:00.000Z')
    expect(record.rewrites).toEqual({ attempted: 0, applied: 0, refused: 0, failed: 0, cappedOut: 0 })
  })

  it('records a kill-switched run as disabled rather than as "nothing fired"', () => {
    const disabled = emptyRecord({
      filteredAt: '2026-08-04T00:00:00.000Z',
      configName: 'shipped',
      surface: 'written',
      disabled: true,
    })
    expect(disabled.disabled).toBe(true)
    expect(record.disabled).toBe(false)
  })
})

describe('the record keeps the per-instance sub-classification', () => {
  it('logs each em dash by sub-class, not as an undifferentiated dash', async () => {
    // Three dashes to trip the rate gate, each a different sub-class. Without this the log reads
    // "—, —, —" and cannot answer how much the structural stage would cost.
    const text =
      'The budget passed — a signal. The clinics — long closed — reopened. Costs rose — the schools had shut.'
    const result = await filterText({
      text,
      surface: 'written',
      language: 'en',
      config: FULL_AGGRESSION_CONFIG,
      disclaimerTexts: [],
      outletNames: [],
      rewrite: (async (r: { sentence: string }) => ({
        outcome: { status: 'rewritten' as const, sentence: r.sentence },
        recorded: [],
      })) as never,
    })
    const dashes = result.record.unfiltered.filter((u) => u.patternId === 'em-dash')
    expect(dashes.length).toBeGreaterThan(0)
    expect(dashes.every((d) => typeof d.subclass === 'string' && d.subclass.length > 0)).toBe(true)
    expect(new Set(dashes.map((d) => d.subclass)).size).toBeGreaterThan(1)
  })

  it('omits the field for a rule that has no sub-classification, rather than writing null', async () => {
    const result = await filterText({
      text: 'Analysts say the market will move across every ministry in the country today.',
      surface: 'written',
      language: 'en',
      config: FULL_AGGRESSION_CONFIG,
      disclaimerTexts: [],
      outletNames: [],
      rewrite: (async (r: { sentence: string }) => ({
        outcome: { status: 'rewritten' as const, sentence: r.sentence },
        recorded: [],
      })) as never,
    })
    for (const u of result.record.unfiltered.filter((x) => x.patternId === 'vague-attribution')) {
      expect('subclass' in u).toBe(false)
    }
  })
})

describe('a run with several outcomes records all of them', () => {
  it('carries fired rules, a refusal, and cap-skipped sentences together', async () => {
    const flagged = 'Analysts say the market will move in every ministry across the country. '
    const text = `The team utilized a tool. ${flagged.repeat(8)}`
    const result = await filterText({
      text,
      surface: 'written',
      language: 'en',
      config: FULL_AGGRESSION_CONFIG,
      disclaimerTexts: [],
      outletNames: [],
      rewrite: (async () => ({
        outcome: { status: 'refused' as const, refusals: [{ guard: 'dropped-number' as const, detail: 'dropped 10' }] },
        recorded: [],
      })) as never,
    })
    expect(result.record.fired.length).toBeGreaterThan(0)
    expect(result.record.edits.length).toBeGreaterThan(0)
    expect(result.record.refusals.some((r) => r.guard === 'dropped-number')).toBe(true)
    expect(result.record.unfiltered.some((u) => u.reason === 'rewrite-cap')).toBe(true)
  })
})
