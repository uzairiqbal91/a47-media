/**
 * ENG-538 — the off-limits mirror's line arithmetic.
 *
 * The whole reason this is remove-then-add rather than append is that a client must be able to
 * change their mind, and the two failures that would follow from getting it wrong are both silent:
 * a class toggled off whose rule stays in the brand book forever, and a class toggled twice that is
 * written down twice. Neither raises anything; both are only visible by reading the guideline.
 */
import { describe, it, expect } from 'vitest'

import {
  ROUTINE_OFF_LIMITS_EXTRA_PREFIX,
  ROUTINE_OFF_LIMITS_PREFIX,
  OFF_LIMITS_EXTRA_MAX_CHARS,
  OFF_LIMITS_PROMPTS,
  isRoutineOffLimitsLine,
  mergeRoutineOffLimitsLines,
  normalizeOffLimitsExtra,
  ownBannedBeatLines,
  safeguardsCoveredByBrandBook,
  readRoutineOffLimitsExtra,
  routineOffLimitsLines,
  sameBannedBeats,
} from '../off-limits'
import { OFF_LIMITS_KEYS, offLimitsSchema, type OffLimits } from '../types'

const ALL_ON: OffLimits = offLimitsSchema.parse({})
const ALL_OFF: OffLimits = offLimitsSchema.parse({
  war_conflict: false,
  politics_elections: false,
  religion_beyond_practical: false,
  private_individuals_crime: false,
})

describe('the copy for the four classes', () => {
  it('has an entry for every key the schema declares, so a fifth class cannot ship without copy', () => {
    expect(Object.keys(OFF_LIMITS_PROMPTS).sort()).toEqual([...OFF_LIMITS_KEYS].sort())
  })

  it('gives every class a title, a plain explanation, a banned-beat clause and a review phrase', () => {
    for (const key of OFF_LIMITS_KEYS) {
      const prompt = OFF_LIMITS_PROMPTS[key]
      expect(prompt.title.length).toBeGreaterThan(0)
      expect(prompt.explanation.length).toBeGreaterThan(0)
      expect(prompt.bannedBeat.length).toBeGreaterThan(0)
      expect(prompt.reviewPhrase.length).toBeGreaterThan(0)
    }
  })
})

describe('routineOffLimitsLines', () => {
  it('writes one prefixed line per class that is ON, in OFF_LIMITS_KEYS order', () => {
    const lines = routineOffLimitsLines(ALL_ON, null)
    expect(lines).toHaveLength(OFF_LIMITS_KEYS.length)
    expect(lines.every((line) => line.startsWith(ROUTINE_OFF_LIMITS_PREFIX))).toBe(true)
    // The order is the guarantee that two saves with the same answers produce byte-identical output.
    expect(lines).toEqual(
      OFF_LIMITS_KEYS.map((key) => `${ROUTINE_OFF_LIMITS_PREFIX}${OFF_LIMITS_PROMPTS[key].bannedBeat}`),
    )
  })

  it('writes nothing when every class is off', () => {
    expect(routineOffLimitsLines(ALL_OFF, null)).toEqual([])
  })

  it('adds the free line under its own prefix', () => {
    const lines = routineOffLimitsLines(ALL_OFF, 'our own funding rounds')
    expect(lines).toEqual([`${ROUTINE_OFF_LIMITS_EXTRA_PREFIX}our own funding rounds`])
  })
})

describe('normalizeOffLimitsExtra', () => {
  it('answers null for nothing, whitespace and undefined', () => {
    expect(normalizeOffLimitsExtra(null)).toBeNull()
    expect(normalizeOffLimitsExtra(undefined)).toBeNull()
    expect(normalizeOffLimitsExtra('   \n  ')).toBeNull()
  })

  it('collapses a multi-line paste into one line, because banned_beats is one rule per element', () => {
    expect(normalizeOffLimitsExtra('never\ncover\n  our funding')).toBe('never cover our funding')
  })

  it('caps a long line rather than storing an essay as a rule', () => {
    const long = 'x'.repeat(OFF_LIMITS_EXTRA_MAX_CHARS + 200)
    expect(normalizeOffLimitsExtra(long)).toHaveLength(OFF_LIMITS_EXTRA_MAX_CHARS)
  })
})

describe('mergeRoutineOffLimitsLines', () => {
  const CLIENT_LINE = 'crypto price predictions — we do not forecast'

  it('keeps what the client typed, first, in their order', () => {
    const merged = mergeRoutineOffLimitsLines([CLIENT_LINE, 'gambling'], ALL_ON, null)
    expect(merged[0]).toBe(CLIENT_LINE)
    expect(merged[1]).toBe('gambling')
  })

  it('is idempotent — merging twice leaves exactly one line per class', () => {
    const once = mergeRoutineOffLimitsLines([CLIENT_LINE], ALL_ON, null)
    const twice = mergeRoutineOffLimitsLines(once, ALL_ON, null)
    expect(twice).toEqual(once)
    expect(twice.filter(isRoutineOffLimitsLine)).toHaveLength(OFF_LIMITS_KEYS.length)
  })

  it('REMOVES a class the client switched off — an append-only mirror could not', () => {
    const on = mergeRoutineOffLimitsLines([CLIENT_LINE], ALL_ON, null)
    const off = mergeRoutineOffLimitsLines(on, ALL_OFF, null)
    expect(off).toEqual([CLIENT_LINE])
  })

  it('removes the free line when the client empties the box', () => {
    const withExtra = mergeRoutineOffLimitsLines([], ALL_OFF, 'our funding rounds')
    expect(withExtra).toHaveLength(1)
    expect(mergeRoutineOffLimitsLines(withExtra, ALL_OFF, '')).toEqual([])
  })

  it('replaces an OLD wording of one of our lines rather than leaving both', () => {
    // The prefix, not the wording, is what marks a line as ours — so a copy change in a later
    // release cannot leave two contradictory versions of the same rule in a client's brand book.
    const stale = `${ROUTINE_OFF_LIMITS_PREFIX}war (an older wording of this rule)`
    const merged = mergeRoutineOffLimitsLines([CLIENT_LINE, stale], ALL_ON, null)
    expect(merged).not.toContain(stale)
    expect(merged.filter(isRoutineOffLimitsLine)).toHaveLength(OFF_LIMITS_KEYS.length)
  })

  it('treats a stored value that is not an array as an empty list rather than crashing', () => {
    expect(mergeRoutineOffLimitsLines('a legacy string', ALL_OFF, null)).toEqual([])
    expect(mergeRoutineOffLimitsLines(null, ALL_OFF, null)).toEqual([])
  })

  it('drops blank stored lines so a save cannot accumulate empty rules', () => {
    expect(mergeRoutineOffLimitsLines(['', '   ', CLIENT_LINE], ALL_OFF, null)).toEqual([CLIENT_LINE])
  })
})

describe('readRoutineOffLimitsExtra', () => {
  it('reads the free line back out, which is what makes the edit path pre-fill', () => {
    const lines = mergeRoutineOffLimitsLines([], ALL_ON, 'our own funding rounds')
    expect(readRoutineOffLimitsExtra(lines)).toBe('our own funding rounds')
  })

  it('answers null when there is no free line, so an empty box is not mistaken for a lost one', () => {
    expect(readRoutineOffLimitsExtra(mergeRoutineOffLimitsLines([], ALL_ON, null))).toBeNull()
    expect(readRoutineOffLimitsExtra(['a client line'])).toBeNull()
    expect(readRoutineOffLimitsExtra(null)).toBeNull()
  })

  it('round-trips: what is read back merges to the same list', () => {
    // This is the property the edit path depends on. If it fails, reopening the settings and
    // pressing save deletes the client's own rule.
    const first = mergeRoutineOffLimitsLines(['house rule'], ALL_ON, 'our funding rounds')
    const readBack = readRoutineOffLimitsExtra(first)
    expect(mergeRoutineOffLimitsLines(first, ALL_ON, readBack)).toEqual(first)
  })
})

describe('sameBannedBeats', () => {
  it('is true only for the same lines in the same order', () => {
    expect(sameBannedBeats(['a', 'b'], ['a', 'b'])).toBe(true)
    expect(sameBannedBeats(['b', 'a'], ['a', 'b'])).toBe(false)
    expect(sameBannedBeats(['a'], ['a', 'b'])).toBe(false)
    expect(sameBannedBeats('not an array', [])).toBe(false)
  })

  it('is what stops an unchanged save bumping the guideline version', () => {
    const merged = mergeRoutineOffLimitsLines(['house rule'], ALL_ON, null)
    expect(sameBannedBeats(merged, mergeRoutineOffLimitsLines(merged, ALL_ON, null))).toBe(true)
  })
})

describe('the brand book\'s own lines are the list (ENG-644)', () => {
  const on: OffLimits = offLimitsSchema.parse({})
  const stored = ['gambling — house rule', `${ROUTINE_OFF_LIMITS_PREFIX}war`, 'our funding rounds', ' ']

  it('reads the client\'s lines back without the routine\'s, trimmed', () => {
    expect(ownBannedBeatLines(stored)).toEqual(['gambling — house rule', 'our funding rounds'])
    expect(ownBannedBeatLines('not a list')).toEqual([])
  })

  it('⚠ a chip removed on the screen is a rule removed from the book', () => {
    const next = mergeRoutineOffLimitsLines(stored, on, null, ['our funding rounds'])
    expect(next[0]).toBe('our funding rounds')
    expect(next).not.toContain('gambling — house rule')
    expect(next.filter(isRoutineOffLimitsLine)).toHaveLength(OFF_LIMITS_KEYS.length)
    // A caller that never showed the list keeps what was stored — the older contract, unchanged.
    expect(mergeRoutineOffLimitsLines(stored, on, null)[0]).toBe('gambling — house rule')
    // A routine line smuggled in as a chip is not the client's and is dropped.
    expect(mergeRoutineOffLimitsLines(stored, on, null, [`${ROUTINE_OFF_LIMITS_PREFIX}religion`, 'x'])).toEqual(['x', ...routineOffLimitsLines(on, null)])
  })

  it('⚠ "covered by your brand book" is conservative: whole words for the class, and a beat is not a ban', () => {
    expect([...safeguardsCoveredByBrandBook(['War and armed conflict of any kind'])]).toEqual(['war_conflict'])
    expect([...safeguardsCoveredByBrandBook(['Party politics and elections', 'Religious debate'])]).toEqual(['politics_elections', 'religion_beyond_practical'])
    // A47 News's real brand book line, 2026-09-14: the adverb covers politics too.
    expect([...safeguardsCoveredByBrandBook(['politically opinionated', 'religion'])]).toEqual(['politics_elections', 'religion_beyond_practical'])
    expect([...safeguardsCoveredByBrandBook(['Naming the accused in criminal cases'])]).toEqual(['private_individuals_crime'])
    // Not covered: a sports court, a launch party, "warm", "political" inside a longer word.
    expect(safeguardsCoveredByBrandBook(['court-side seats', 'launch parties', 'warm weather', 'apolitical lifestyle']).size).toBe(0)
    expect(safeguardsCoveredByBrandBook([]).size).toBe(0)
  })
})
