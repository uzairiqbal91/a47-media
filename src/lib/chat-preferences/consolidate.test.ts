import { describe, expect, it } from 'vitest'

import {
  compareHabitRank,
  exactHabitKey,
  normalizedHabitKey,
  planDeskHabitConsolidation,
  type ConsolidationHabit,
} from './consolidate'
import { habitReviewStatusAt } from './review'

function habit(overrides: Partial<ConsolidationHabit> & Pick<ConsolidationHabit, 'id' | 'rule_text'>): ConsolidationHabit {
  return {
    signature: overrides.signature ?? overrides.id,
    source: overrides.source ?? 'dreamed',
    created_at: overrides.created_at ?? '2026-10-01T00:00:00.000Z',
    reinforced_count: overrides.reinforced_count ?? 1,
    last_reinforced_at: overrides.last_reinforced_at ?? null,
    ...overrides,
  }
}

describe('habit text keys', () => {
  it('treats case, spacing, and trailing punctuation as the same line', () => {
    expect(exactHabitKey('  Use   LinkedIn. ')).toBe(exactHabitKey('use linkedin'))
    expect(exactHabitKey('Use LinkedIn!')).toBe('use linkedin')
  })

  it('matches the same words in a different order, and a simple plural', () => {
    expect(normalizedHabitKey('Use a LinkedIn carousel for launches.')).toBe(
      normalizedHabitKey('Use LinkedIn carousel for launch'),
    )
  })

  it('does not treat opposite instructions as the same line', () => {
    expect(normalizedHabitKey('Never use hashtags.')).not.toBe(normalizedHabitKey('Use hashtags.'))
    expect(exactHabitKey('Lead with the number.')).not.toBe(exactHabitKey('Lead with the quote.'))
  })
})

describe('planDeskHabitConsolidation', () => {
  it('collapses exact copies onto the newest line and adds their counts', () => {
    const plan = planDeskHabitConsolidation([
      habit({
        id: 'old',
        rule_text: 'Default to a LinkedIn carousel.',
        created_at: '2026-09-01T00:00:00.000Z',
      }),
      habit({
        id: 'new',
        rule_text: 'Default to a LinkedIn carousel.',
        created_at: '2026-10-20T00:00:00.000Z',
      }),
      habit({
        id: 'case',
        rule_text: 'default to a linkedin carousel',
        created_at: '2026-10-10T00:00:00.000Z',
      }),
    ])
    expect(plan.kept.map((row) => row.id)).toEqual(['new'])
    expect(plan.kept[0]?.reinforced_count).toBe(3)
    expect(plan.merged.map((row) => row.dropped.id).sort()).toEqual(['case', 'old'])
    expect(plan.merged.every((row) => row.reason === 'exact' && row.kept.id === 'new')).toBe(true)
    expect(plan.dropped).toEqual([])
  })

  it('merges a reworded plural without calling a model', () => {
    const plan = planDeskHabitConsolidation([
      habit({
        id: 'long',
        rule_text: 'Use a LinkedIn carousel for launches.',
        reinforced_count: 2,
        created_at: '2026-10-11T00:00:00.000Z',
      }),
      habit({
        id: 'short',
        rule_text: 'Use LinkedIn carousel for launch.',
        created_at: '2026-10-12T00:00:00.000Z',
      }),
    ])
    expect(plan.kept.map((row) => row.id)).toEqual(['long'])
    expect(plan.kept[0]?.reinforced_count).toBe(3)
    expect(plan.merged).toEqual([
      expect.objectContaining({
        reason: 'normalized',
        kept: expect.objectContaining({ id: 'long' }),
        dropped: expect.objectContaining({ id: 'short' }),
      }),
    ])
  })

  it('keeps an explicit line ahead of a newer dreamed copy of the same words', () => {
    const plan = planDeskHabitConsolidation([
      habit({
        id: 'told',
        rule_text: 'Default to a LinkedIn carousel.',
        source: 'explicit',
        created_at: '2026-09-01T00:00:00.000Z',
      }),
      habit({
        id: 'dreamed',
        rule_text: 'Default to a LinkedIn carousel.',
        created_at: '2026-10-20T00:00:00.000Z',
        reinforced_count: 4,
      }),
    ])
    expect(plan.kept.map((row) => row.id)).toEqual(['told'])
    expect(plan.merged.map((row) => row.dropped.id)).toEqual(['dreamed'])
  })

  it('never drops an explicit habit to fit the cap', () => {
    const explicit = Array.from({ length: 9 }, (_, index) =>
      habit({
        id: `explicit-${index}`,
        rule_text: `Explicit rule ${index}.`,
        source: 'explicit',
        created_at: `2026-10-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      }),
    )
    const dreamed = habit({ id: 'dreamed', rule_text: 'Use British spelling.' })
    const plan = planDeskHabitConsolidation([...explicit, dreamed])
    expect(plan.kept.filter((row) => row.source === 'explicit')).toHaveLength(9)
    expect(plan.dropped.map((row) => row.id)).toEqual(['dreamed'])
    expect(plan.merged).toEqual([])
  })

  it('keeps the reinforced lines and drops one-offs once the desk is over the cap', () => {
    const strong = Array.from({ length: 8 }, (_, index) =>
      habit({
        id: `strong-${index}`,
        rule_text: `Strong habit ${index}.`,
        reinforced_count: 3,
        created_at: `2026-10-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      }),
    )
    const oneOff = habit({
      id: 'once',
      rule_text: 'Mention the office dog.',
      created_at: '2026-10-20T00:00:00.000Z',
    })
    const crowded = habit({
      id: 'ninth',
      rule_text: 'Always add a kicker.',
      reinforced_count: 2,
      created_at: '2026-09-01T00:00:00.000Z',
    })
    const overCap = planDeskHabitConsolidation([...strong, oneOff])
    expect(overCap.kept).toHaveLength(8)
    expect(overCap.dropped).toEqual([
      expect.objectContaining({ id: 'once', reason: 'one_off' }),
    ])

    const stillOver = planDeskHabitConsolidation([...strong, crowded])
    expect(stillOver.dropped).toEqual([
      expect.objectContaining({ id: 'ninth', reason: 'cap' }),
    ])
  })

  it('merges a close paraphrase when vectors are supplied, and refuses opposites', () => {
    const posts = habit({ id: 'posts', rule_text: 'Prefer LinkedIn carousel posts.' })
    const format = habit({
      id: 'format',
      rule_text: 'Prefer LinkedIn carousel format.',
      reinforced_count: 2,
    })
    const similar = new Map<string, number[]>([
      ['posts', [1, 0, 0]],
      ['format', [0.99, 0.02, 0]],
    ])
    const merged = planDeskHabitConsolidation([posts, format], { embeddings: similar })
    expect(merged.merged.map((row) => row.reason)).toEqual(['semantic'])
    expect(merged.kept.map((row) => row.id)).toEqual(['format'])

    const distant = new Map<string, number[]>([
      ['posts', [1, 0, 0]],
      ['format', [0, 1, 0]],
    ])
    expect(planDeskHabitConsolidation([posts, format], { embeddings: distant }).merged).toEqual([])

    const number = habit({ id: 'number', rule_text: 'Lead with the number.' })
    const quote = habit({ id: 'quote', rule_text: 'Lead with the quote.' })
    const identical = new Map<string, number[]>([
      ['number', [1, 0]],
      ['quote', [1, 0]],
    ])
    expect(planDeskHabitConsolidation([number, quote], { embeddings: identical }).merged).toEqual([])
  })

  it('does not chain a third line into a semantic merge', () => {
    const rows = [
      habit({ id: 'a', rule_text: 'Prefer LinkedIn carousel posts.', reinforced_count: 2 }),
      habit({ id: 'b', rule_text: 'Prefer LinkedIn carousel format.' }),
      habit({ id: 'c', rule_text: 'Prefer LinkedIn carousel layout.' }),
    ]
    const embeddings = new Map<string, number[]>([
      ['a', [1, 0, 0]],
      ['b', [0.99, 0.01, 0]],
      ['c', [0.96, 0.28, 0]],
    ])
    const plan = planDeskHabitConsolidation(rows, { embeddings })
    expect(plan.merged).toHaveLength(1)
    expect(plan.kept.map((row) => row.id).sort()).toEqual(['a', 'c'])
  })

  it('is deterministic when the input order changes', () => {
    const rows = [
      habit({ id: 'b', rule_text: 'Use British spelling.', created_at: '2026-10-02T00:00:00.000Z' }),
      habit({ id: 'a', rule_text: 'Use British spelling.', created_at: '2026-10-03T00:00:00.000Z' }),
      habit({ id: 'c', rule_text: 'Open with the client name.', reinforced_count: 4 }),
    ]
    const forward = planDeskHabitConsolidation(rows)
    const backward = planDeskHabitConsolidation([...rows].reverse())
    expect(backward).toEqual(forward)
    expect(compareHabitRank(rows[2], rows[0])).toBeLessThan(0)
  })

  it('counts a new line as added only when that row is still kept', () => {
    const existing = habit({
      id: 'kept',
      rule_text: 'Use British spelling.',
      reinforced_count: 3,
      created_at: '2026-10-01T00:00:00.000Z',
    })
    const incoming = habit({
      id: 'new',
      rule_text: 'Use British spelling.',
      signature: 'spelling_again',
      created_at: '2026-10-20T00:00:00.000Z',
    })
    const folded = planDeskHabitConsolidation([existing, incoming], {
      added: [{ rule_text: incoming.rule_text, signature: incoming.signature }],
    })
    expect(folded.added).toEqual([])
    expect(folded.merged.map((row) => row.dropped.id)).toEqual(['new'])

    const fresh = habit({
      id: 'fresh',
      rule_text: 'Open with the client name.',
      signature: 'client_name',
    })
    const survived = planDeskHabitConsolidation([fresh], {
      added: [{ rule_text: fresh.rule_text, signature: fresh.signature }],
    })
    expect(survived.added.map((row) => row.id)).toEqual(['fresh'])
  })

  it('keeps a newly learned pending habit when explicit habits already fill the cap', () => {
    const explicit = Array.from({ length: 9 }, (_, index) =>
      habit({
        id: `explicit-${index}`,
        rule_text: `Explicit rule ${index}.`,
        source: 'explicit',
        review_status: 'kept',
        created_at: `2026-10-${String(index + 1).padStart(2, '0')}T00:00:00.000Z`,
      }),
    )
    const learned = habit({
      id: 'learned',
      rule_text: 'Open with the client name.',
      signature: 'client_name',
      review_status: 'pending',
      created_at: '2026-11-03T05:00:00.000Z',
    })
    const plan = planDeskHabitConsolidation([...explicit, learned], {
      added: [{ rule_text: learned.rule_text, signature: learned.signature }],
    })
    expect(plan.dropped).toEqual([])
    expect(plan.kept.map((row) => row.id)).toContain('learned')
    expect(plan.kept.filter((row) => row.source === 'explicit')).toHaveLength(9)
    expect(plan.added.map((row) => row.id)).toEqual(['learned'])
    expect(plan.merged).toEqual([])
  })

  it('still merges a pending duplicate, and keeps the habit after the 24h sort marks it kept', () => {
    const learnedAt = '2026-10-27T00:00:00.000Z'
    const beforeWindow = '2026-10-27T23:59:59.999Z'
    const afterWindow = '2026-10-28T00:00:00.000Z'
    expect(habitReviewStatusAt({ status: 'pending', learnedAt, now: beforeWindow })).toBe('pending')
    expect(habitReviewStatusAt({ status: 'pending', learnedAt, now: afterWindow })).toBe('kept')
    expect(habitReviewStatusAt({ status: 'kept', learnedAt, now: afterWindow })).toBe('kept')

    const explicit = habit({
      id: 'told',
      rule_text: 'Default to a LinkedIn carousel.',
      source: 'explicit',
      review_status: 'kept',
    })
    const duplicate = habit({
      id: 'learned-copy',
      rule_text: 'Default to a LinkedIn carousel.',
      review_status: 'pending',
      created_at: learnedAt,
    })
    const merged = planDeskHabitConsolidation([explicit, duplicate])
    expect(merged.merged.map((row) => row.dropped.id)).toEqual(['learned-copy'])
    expect(merged.dropped).toEqual([])

    const fullDesk = Array.from({ length: 9 }, (_, index) =>
      habit({
        id: `explicit-${index}`,
        rule_text: `Explicit rule ${index}.`,
        source: 'explicit',
        review_status: 'kept',
      }),
    )
    const decided = habit({
      id: 'learned',
      rule_text: 'Open with the client name.',
      review_status: habitReviewStatusAt({ status: 'pending', learnedAt, now: afterWindow }),
      created_at: learnedAt,
    })
    const afterSort = planDeskHabitConsolidation([...fullDesk, decided])
    expect(afterSort.dropped).toEqual([])
    expect(afterSort.kept.map((row) => row.id)).toContain('learned')

    const legacy = habit({
      id: 'legacy',
      rule_text: 'Mention the office dog.',
      created_at: learnedAt,
    })
    const stillCapped = planDeskHabitConsolidation([...fullDesk, legacy])
    expect(stillCapped.dropped).toEqual([
      expect.objectContaining({ id: 'legacy', reason: 'one_off' }),
    ])
  })

  it('does not drop an already kept habit to make room for a pending one', () => {
    const explicit = Array.from({ length: 9 }, (_, index) =>
      habit({
        id: `explicit-${index}`,
        rule_text: `Explicit rule ${index}.`,
        source: 'explicit',
        review_status: 'kept',
      }),
    )
    const saved = habit({
      id: 'saved',
      rule_text: 'Keep captions short.',
      review_status: 'kept',
      reinforced_count: 4,
      created_at: '2026-10-01T00:00:00.000Z',
    })
    const pending = habit({
      id: 'fresh',
      rule_text: 'Use British spelling.',
      review_status: 'pending',
      created_at: '2026-11-03T05:00:00.000Z',
    })
    const plan = planDeskHabitConsolidation([...explicit, saved, pending])
    expect(plan.dropped).toEqual([])
    expect(plan.kept.map((row) => row.id).sort()).toEqual(
      [...explicit.map((row) => row.id), 'fresh', 'saved'].sort(),
    )
    expect(habitReviewStatusAt({
      status: 'kept',
      learnedAt: saved.created_at,
      now: '2026-11-03T05:00:00.000Z',
    })).toBe('kept')
  })
})
