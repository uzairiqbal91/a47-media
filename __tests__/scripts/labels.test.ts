/**
 * ENG-171 U3 — packet ordering and label aggregation.
 *
 * Two properties are defended here, and both cost three people half a day each if they break:
 *   - the packet does not put a twin pair where a labeler can notice and diff them;
 *   - ground truth is a MAJORITY of three complete, independent sets — never a default, never an
 *     average, and never resolved by discussion.
 */
import { describe, it, expect } from 'vitest'
import {
  MIN_TWIN_SEPARATION,
  computeAgreement,
  joinGroundTruth,
  minTwinGap,
  orderPacket,
  parseLabelCsv,
  seededRng,
  type LabelSet,
} from '../../scripts/lib/labels'

type Item = { id: string; twinOf?: string }

/** `n` twin pairs, in the corpus's ONE-DIRECTIONAL shape: only the broken item names its partner. */
function pairs(n: number): Item[] {
  const out: Item[] = []
  for (let i = 1; i <= n; i++) {
    const id = String(i).padStart(3, '0')
    out.push({ id: `good-${id}` }, { id: `broken-${id}`, twinOf: `good-${id}` })
  }
  return out
}

const order = (items: Item[], seed: number, sep?: number) =>
  orderPacket(items, (i) => i.twinOf, (i) => i.id, seed, sep)
const gap = (items: Item[]) => minTwinGap(items, (i) => i.twinOf, (i) => i.id)

describe('orderPacket — twins must not land where a labeler will notice them', () => {
  it('separates every twin pair by at least the target, on a realistic corpus', () => {
    expect(gap(order(pairs(22), 20260726))).toBeGreaterThanOrEqual(MIN_TWIN_SEPARATION)
  })

  it('holds across many seeds — not a property of one lucky shuffle', () => {
    for (let seed = 1; seed <= 40; seed++) {
      expect(gap(order(pairs(22), seed))).toBeGreaterThanOrEqual(MIN_TWIN_SEPARATION)
    }
  })

  it('constrains BOTH members of a pair, not only the one carrying the link', () => {
    // The corpus links are one-directional. A filter reading only `twinOf` constrains the broken
    // item and leaves its good twin free to land beside it — the bug the first version shipped,
    // which produced an adjacent pair. A plain shuffle is the control: it does NOT hold the gap.
    const items = pairs(22)
    let anyClose = false
    for (let seed = 1; seed <= 40; seed++) {
      const rand = seededRng(seed)
      const plain = [...items]
      for (let i = plain.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1))
        ;[plain[i], plain[j]] = [plain[j], plain[i]]
      }
      if (gap(plain) < MIN_TWIN_SEPARATION) anyClose = true
    }
    expect(anyClose).toBe(true) // the constraint is doing real work
  })

  it('is deterministic for a given seed, so the answer key is re-derivable', () => {
    const a = order(pairs(22), 99).map((i) => i.id)
    const b = order(pairs(22), 99).map((i) => i.id)
    expect(a).toEqual(b)
    expect(order(pairs(22), 100).map((i) => i.id)).not.toEqual(a)
  })

  it('interleaves rather than segregating good and broken', () => {
    const ids = order(pairs(22), 20260726).map((i) => i.id)
    const firstHalfBroken = ids.slice(0, 22).filter((id) => id.startsWith('broken')).length
    expect(firstHalfBroken).toBeGreaterThan(4)
    expect(firstHalfBroken).toBeLessThan(18)
  })

  it('keeps every item exactly once', () => {
    const items = pairs(22)
    const ids = order(items, 7).map((i) => i.id).sort()
    expect(ids).toEqual(items.map((i) => i.id).sort())
  })

  it('still produces a packet when the constraint cannot be met, rather than failing', () => {
    // Two pairs cannot be separated by 8. A hard failure would leave no packet at all; a short gap
    // on one pair is the smaller cost, and the caller is told what was actually achieved.
    const out = order(pairs(2), 3)
    expect(out).toHaveLength(4)
    expect(gap(out)).toBeLessThan(MIN_TWIN_SEPARATION)
  })
})

describe('parseLabelCsv', () => {
  const header = 'item_id,verdict,stopping_sentence,notes'

  it('parses publish/stop with the stopping sentence', () => {
    const { set, errors } = parseLabelCsv('andre', `${header}\nitem-01,publish,,\nitem-02,stop,"The rate hit 4.25%, per CBS.",coin flip`)
    expect(errors).toEqual([])
    expect(set.labels).toEqual([
      { itemId: 'item-01', verdict: 'publish' },
      { itemId: 'item-02', verdict: 'stop', stoppingSentence: 'The rate hit 4.25%, per CBS.', notes: 'coin flip' },
    ])
  })

  it('tolerates whitespace and capitalisation', () => {
    const { set } = parseLabelCsv('a', `${header}\n item-01 , PUBLISH ,,`)
    expect(set.labels[0].verdict).toBe('publish')
  })

  it('REFUSES a blank verdict — an unlabelled item is not a "publish"', () => {
    // A row silently defaulted would enter ground truth as a real opinion nobody held.
    const { set, errors } = parseLabelCsv('a', `${header}\nitem-01,,,`)
    expect(set.labels).toHaveLength(0)
    expect(errors.join(' ')).toMatch(/has no verdict/)
  })

  it('REFUSES an unrecognised verdict rather than guessing', () => {
    const { set, errors } = parseLabelCsv('a', `${header}\nitem-01,maybe,,`)
    expect(set.labels).toHaveLength(0)
    expect(errors.join(' ')).toMatch(/must be exactly publish or stop/)
  })

  it('flags a duplicate row instead of letting the last one win', () => {
    const { errors } = parseLabelCsv('a', `${header}\nitem-01,publish,,\nitem-01,stop,x,`)
    expect(errors.join(' ')).toMatch(/duplicate row/)
  })

  it('records a stop with no sentence as a WARNING, never a blocking error', () => {
    // The row is kept in full and the majority is unaffected, so this must not join the list
    // `build-ground-truth.ts` refuses on — a guard that fires on correct input gets deleted.
    const { set, errors, warnings } = parseLabelCsv('a', `${header}\nitem-01,stop,,`)
    expect(set.labels[0].verdict).toBe('stop')
    expect(errors).toEqual([])
    expect(warnings.join(' ')).toMatch(/stop with no stopping_sentence/)
  })

  it('keeps every ROW-LOSING problem in errors — those are what the caller must refuse on', () => {
    // Each of these DROPS a row (or the whole file), which silently shrinks the panel while
    // `computeAgreement` still hands back a majority of whoever survived.
    for (const csv of [
      `${header}\nitem-01,,,`,
      `${header}\nitem-01,maybe,,`,
      `${header}\nitem-01,publish,,\nitem-01,stop,x,`,
      'foo,bar\n1,2',
      '',
    ]) {
      expect(parseLabelCsv('a', csv).errors.length).toBeGreaterThan(0)
    }
  })

  it('rejects a file missing the required columns', () => {
    expect(parseLabelCsv('a', 'foo,bar\n1,2').errors.join(' ')).toMatch(/must carry item_id and verdict/)
  })
})

// ── Agreement ───────────────────────────────────────────────────────────────────────────────────

const ITEMS = ['item-01', 'item-02', 'item-03']
const set = (labeler: string, verdicts: Array<'publish' | 'stop'>): LabelSet => ({
  labeler,
  labels: ITEMS.map((itemId, i) => ({ itemId, verdict: verdicts[i] })),
})

describe('computeAgreement', () => {
  it('takes the majority and reports unanimity', () => {
    const r = computeAgreement(
      [
        set('andre', ['publish', 'stop', 'publish']),
        set('shahroz', ['publish', 'stop', 'stop']),
        set('amna', ['publish', 'stop', 'stop']),
      ],
      ITEMS,
    )
    expect(r.errors).toEqual([])
    expect(r.items.map((i) => i.verdict)).toEqual(['publish', 'stop', 'stop'])
    expect(r.unanimous).toBe(2)
    expect(r.splitItems).toEqual(['item-03'])
    expect(r.unanimousShare).toBeCloseTo(2 / 3)
  })

  it('REPORTS a split rather than resolving it away', () => {
    const r = computeAgreement(
      [set('andre', ['stop', 'publish', 'publish']), set('shahroz', ['publish', 'publish', 'publish']), set('amna', ['publish', 'publish', 'publish'])],
      ITEMS,
    )
    const split = r.items.find((i) => i.itemId === 'item-01')!
    expect(split.split).toBe(true)
    expect(split.agreement).toBe(2)
    // Who differed stays visible — this is a finding about where the line is blurry, not noise.
    expect(split.byLabeler).toEqual({ andre: 'stop', shahroz: 'publish', amna: 'publish' })
  })

  it('REFUSES fewer than three labelers (R4)', () => {
    const r = computeAgreement([set('andre', ['publish', 'publish', 'publish'])], ITEMS)
    expect(r.errors.join(' ')).toMatch(/requires three independent labelers/)
  })

  it('REFUSES an EVEN panel — a disagreement would have no majority', () => {
    const r = computeAgreement(
      [set('a', ['publish', 'publish', 'publish']), set('b', ['stop', 'stop', 'stop'])],
      ITEMS,
    )
    expect(r.errors.join(' ')).toMatch(/EVEN panel/)
  })

  it('REFUSES an incomplete set — a "majority" of one is not a majority', () => {
    const partial: LabelSet = { labeler: 'amna', labels: [{ itemId: 'item-01', verdict: 'publish' }] }
    const r = computeAgreement(
      [set('andre', ['publish', 'stop', 'publish']), set('shahroz', ['publish', 'stop', 'publish']), partial],
      ITEMS,
    )
    expect(r.errors.join(' ')).toMatch(/amna: 2 item\(s\) unlabelled/)
  })

  it('flags a label for an item that is not in the packet', () => {
    const stray: LabelSet = {
      labeler: 'amna',
      labels: [...ITEMS.map((itemId) => ({ itemId, verdict: 'publish' as const })), { itemId: 'item-99', verdict: 'stop' as const }],
    }
    const r = computeAgreement([set('andre', ['publish', 'publish', 'publish']), set('shahroz', ['publish', 'publish', 'publish']), stray], ITEMS)
    expect(r.errors.join(' ')).toMatch(/labelled unknown item item-99/)
  })
})

describe('joinGroundTruth', () => {
  it('is the ONLY place opaque packet ids meet the good/broken designation', () => {
    const r = computeAgreement(
      [set('andre', ['publish', 'stop', 'publish']), set('shahroz', ['publish', 'stop', 'publish']), set('amna', ['publish', 'stop', 'publish'])],
      ITEMS,
    )
    // Nothing that touched a labeler's file carries the designation.
    expect(JSON.stringify(r)).not.toMatch(/good-|broken-/)
    const joined = joinGroundTruth(r, { 'item-01': 'good-001', 'item-02': 'broken-001', 'item-03': 'good-002' })
    expect(joined.map((j) => j.corpusItemId)).toEqual(['good-001', 'broken-001', 'good-002'])
  })

  it('drops an item the key does not cover rather than guessing', () => {
    const r = computeAgreement(
      [set('andre', ['publish', 'publish', 'publish']), set('shahroz', ['publish', 'publish', 'publish']), set('amna', ['publish', 'publish', 'publish'])],
      ITEMS,
    )
    expect(joinGroundTruth(r, { 'item-01': 'good-001' })).toHaveLength(1)
  })
})
