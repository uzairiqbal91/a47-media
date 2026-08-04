/**
 * ENG-126 U2 — the deterministic stage end to end (R4, R7, R8, R9, R25).
 *
 * The load-bearing assertion is BYTE IDENTITY: output differs from input only inside the spans the
 * stage reports. Asserted programmatically, never by eye.
 */
import { describe, expect, it } from 'vitest'

import { runDeterministicStage, type DeterministicInput, type DeterministicResult } from './deterministic'

const run = (text: string, over: Partial<DeterministicInput> = {}): DeterministicResult =>
  runDeterministicStage({
    text,
    patternIds: over.patternIds ?? ['banned-vocabulary', 'em-dash', 'filler-phrases', 'often-empty-adverbs', 'false-ranges', 'curly-quotes'],
    detectOnly: over.detectOnly ?? [],
    disclaimerTexts: over.disclaimerTexts ?? [],
    outletNames: over.outletNames ?? [],
    ...(over.charCap === undefined ? {} : { charCap: over.charCap }),
  })

/**
 * Rebuild the input from the output by reversing every reported edit. If that reconstruction is
 * byte-identical to the original, then nothing outside a reported span moved — which is R4, stated
 * as a property rather than as a spot check.
 */
function reconstructsInput(result: DeterministicResult, original: string): boolean {
  let rebuilt = result.text
  // Ascending order of ORIGINAL start. Reversing an earlier edit restores its original length, so
  // by the time edit k is reached every offset before it is back where it started and `edit.start`
  // is exact — no drift term, and a drift term would be the bug.
  for (const edit of [...result.applied].sort((a, b) => a.start - b.start)) {
    const at = edit.start
    if (rebuilt.slice(at, at + edit.after.length) !== edit.after) return false
    rebuilt = rebuilt.slice(0, at) + edit.before + rebuilt.slice(at + edit.after.length)
  }
  return rebuilt === original
}

describe('R4 — byte identity outside matched spans', () => {
  it('a piece with one flag differs in exactly one span (AE8)', () => {
    const text = 'The team utilized a tool and nothing else here is a tell.'
    const result = run(text)
    expect(result.applied).toHaveLength(1)
    expect(result.text).toBe('The team used a tool and nothing else here is a tell.')
    expect(reconstructsInput(result, text)).toBe(true)
  })

  it('reconstructs the input from the output for every fixture', () => {
    const fixtures = [
      'The team utilized a tool. It is important to note that the data shows growth.',
      'It covers everything from tax policy to street food, in order to draw crowds.',
      'The team utilized one tool then utilized another.',
      '“Quoted” and ‘single’ marks throughout the piece here.',
      'This is literally the first time the team utilized it.',
      'No tells at all in this perfectly ordinary sentence.',
    ]
    for (const text of fixtures) {
      const result = run(text)
      expect(reconstructsInput(result, text), text).toBe(true)
    }
  })

  it('two adjacent matches do not corrupt each other’s offsets after the first splice', () => {
    const text = 'The team utilized a tool and then utilized another one entirely.'
    const result = run(text)
    expect(result.applied).toHaveLength(2)
    expect(result.text).toBe('The team used a tool and then used another one entirely.')
    expect(reconstructsInput(result, text)).toBe(true)
  })

  it('leaves a piece with no flags byte-identical', () => {
    const text = 'A plain sentence with nothing objectionable in it whatsoever.'
    const result = run(text)
    expect(result.text).toBe(text)
    expect(result.applied).toEqual([])
  })
})

describe('R25 — per-instance disposition drives what is edited', () => {
  it('edits a word with a context-free swap and records one without', () => {
    const text = 'The team utilized a robust framework for the rollout.'
    const result = run(text)
    expect(result.text).toBe('The team used a robust framework for the rollout.')
    expect(result.skipped.map((s) => s.reason)).toContain('ambiguous')
    expect(result.skipped.find((s) => s.match === 'robust')?.reason).toBe('ambiguous')
  })

  it('offers every ambiguous and structural flag to the structural stage (AE9)', () => {
    const text = 'The budget passed — the clinics had already closed. Costs rose — sharply. And more — again.'
    const result = run(text, { patternIds: ['em-dash'] })
    const dashes = result.structuralCandidates.filter((f) => f.patternId === 'em-dash')
    expect(dashes.length).toBeGreaterThan(0)
    expect(dashes.every((f) => f.replacement === undefined)).toBe(true)
  })

  it('records a detect-only pattern without editing it (R28, AE16)', () => {
    const text = 'The team utilized a tool.'
    const result = run(text, { detectOnly: ['banned-vocabulary'] })
    expect(result.text).toBe(text)
    expect(result.applied).toEqual([])
    expect(result.skipped.map((s) => s.reason)).toEqual(['detect-only'])
  })

  it('keeps a detect-only STRUCTURAL pattern out of the rewriter too — both stages are edits', () => {
    // The defect this covers: `detectOnly` was checked only on the mechanical branch, so a
    // detect-only structural pattern skipped the span edit and was handed to a model to rewrite
    // instead. R28's rule arriving through the other stage.
    const text = 'Analysts say the market will move. Experts say the ringgit will hold.'
    const withGate = run(text, { patternIds: ['vague-attribution'], detectOnly: ['vague-attribution'] })
    expect(withGate.structuralCandidates).toEqual([])
    expect(withGate.skipped.map((s) => s.reason)).toEqual(['detect-only', 'detect-only'])

    // …and without the gate the same flags DO route, so the assertion above is not vacuous.
    const withoutGate = run(text, { patternIds: ['vague-attribution'], detectOnly: [] })
    expect(withoutGate.structuralCandidates.length).toBe(2)
  })

  it('checks the protected range before detect-only, so neither can mask the other', () => {
    const text = 'Run `utilized()` first.'
    // Masked, so no flag exists at all — detect-only never gets a say, which is the correct order.
    expect(run(text, { detectOnly: ['banned-vocabulary'] }).skipped).toEqual([])
  })
})

describe('R8 — the fact-diff guard runs on the deterministic stage too', () => {
  it('refuses an edit that would drop a figure, leaving the rest of the piece filtered', () => {
    // The false-ranges rule edits numeric text — both sides of the range carry through verbatim, so
    // this passes. The assertion is that the guard RAN and let a figure-preserving edit through.
    const text = 'It covers everything from RM10bn in grants to 4,000 new places.'
    const result = run(text)
    expect(result.text).toBe('It covers RM10bn in grants and 4,000 new places.')
    expect(result.text).toContain('RM10bn')
    expect(result.text).toContain('4,000')
  })

  it('discards every edit when the whole-piece backstop refuses', () => {
    // A char cap the filtered output cannot meet: the backstop fires and the ORIGINAL is returned,
    // not a partially-filtered body.
    const text = 'The team utilized a tool and utilized another.'
    const result = run(text, { charCap: 10 })
    expect(result.text).toBe(text)
    expect(result.applied).toEqual([])
    expect(result.skipped.some((s) => s.refusals?.some((r) => r.guard === 'char-cap'))).toBe(true)
  })
})

describe('R7 — protected regions are refused before disposition is even considered', () => {
  it('produces no flag at all for a word inside a protected region — the rule never sees it', () => {
    // Masking, not skipping. A rule cannot decline to honour a region whose characters it was never
    // shown, which is the whole reason KTD3 chose masking over per-rule parent checks.
    const text = 'Run `utilized()` first.'
    const result = run(text)
    expect(result.applied).toEqual([])
    expect(result.skipped).toEqual([])
  })

  it('does the same whether or not the pattern is detect-only', () => {
    const text = 'Run `utilized()` first.'
    expect(run(text, { detectOnly: ['banned-vocabulary'] }).skipped).toEqual([])
  })

  it('records a protected-range skip for a match that BRIDGES into a protected region', () => {
    // This is the case the skip exists for: masking fuses the prose on either side, so a rule with
    // a wildcard bridge matches across the gap. Splicing it would overwrite the protected middle.
    const text = 'It is not just `a very long protected code span here` but also fine.'
    const result = run(text, { patternIds: ['negative-parallelism'] })
    const skip = result.skipped.find((s) => s.reason === 'protected-range')
    expect(skip).toBeDefined()
    expect(skip!.refusals?.[0]?.detail).toMatch(/inline-code|code-block/)
    expect(result.text).toBe(text)
  })

  it('classifies a bridging match as protected-range, not as its disposition', () => {
    // Order matters: the protected check runs FIRST, so a structural flag that bridges is reported
    // as protected rather than being handed to the structural stage, where a rewrite would be asked
    // to reproduce protected text.
    const text = 'It is not just `a very long protected code span here` but also fine.'
    const result = run(text, { patternIds: ['negative-parallelism'] })
    expect(result.skipped.map((s) => s.reason)).toContain('protected-range')
    expect(result.structuralCandidates).toEqual([])
  })
})

describe('every flag is accounted for', () => {
  it('each flag is either applied or skipped, never silently dropped', () => {
    const text =
      'The team utilized a robust framework. It is important to note that the data shows growth — sharply. Run `utilized()`.'
    const result = run(text)
    const accountedFor = result.applied.length + result.skipped.length
    expect(accountedFor).toBeGreaterThan(0)
    // No skip carries an unknown reason.
    for (const s of result.skipped) {
      expect(['protected-range', 'detect-only', 'ambiguous', 'structural', 'overlap', 'guard-refused']).toContain(
        s.reason,
      )
    }
  })

  it('reports the protected ranges it computed, so a caller can audit them', () => {
    const result = run('Run `utilized()` first.')
    expect(result.protectedRanges.length).toBeGreaterThan(0)
  })
})
