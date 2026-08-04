/**
 * ENG-126 — the composed filter (R4–R6, R9, R25, R26, R27; AE9, AE13, AE15, AE17, AE18).
 */
import { describe, expect, it, vi } from 'vitest'

import { FULL_AGGRESSION_CONFIG } from './config'
import { filterForBaseline, filterText, selectSentencesToRewrite, type FilterInput } from './filter'
import { MAX_STRUCTURAL_REWRITES } from './rewrite-span'
import { scanText } from './rules'

const base = (over: Partial<FilterInput> & { text: string }): FilterInput => ({
  surface: over.surface ?? 'written',
  config: over.config ?? FULL_AGGRESSION_CONFIG,
  disclaimerTexts: over.disclaimerTexts ?? [],
  outletNames: over.outletNames ?? [],
  ...over,
})

/** A rewriter that never calls a provider. Returns the sentence with the tell word removed. */
const stubRewriter =
  (transform: (s: string) => string = (s) => s) =>
  async (r: { sentence: string }) => ({
    outcome: { status: 'rewritten' as const, sentence: transform(r.sentence) },
    recorded: [],
  })

const neverCalled = vi.fn(async () => {
  throw new Error('the rewriter must not be called')
})

describe('R27 — the kill switch (AE15)', () => {
  it('leaves the piece byte-identical and fires no rule', async () => {
    const text = 'The team utilized a robust framework and analysts say it is a platform.'
    const result = await filterText(
      base({ text, declaration: { disabled: true }, rewrite: neverCalled as never }),
    )
    expect(result.text).toBe(text)
    expect(result.changed).toBe(false)
    expect(result.record.disabled).toBe(true)
    expect(result.record.fired).toEqual([])
    expect(neverCalled).not.toHaveBeenCalled()
  })
})

describe('R11 — a declaration exempts a pattern for this piece only (AE6)', () => {
  it('keeps the declared pattern and strips the rest', async () => {
    const text = 'The team utilized a tool. It arrived — finally.'
    const declared = await filterText(
      base({ text, declaration: { declared_patterns: ['banned-vocabulary'] }, rewrite: stubRewriter() as never }),
    )
    expect(declared.text).toContain('utilized')
    expect(declared.record.declaredPatterns).toEqual(['banned-vocabulary'])

    const undeclared = await filterText(base({ text, rewrite: stubRewriter() as never }))
    expect(undeclared.text).toContain('used')
  })
})

describe('R25 — an ambiguous instance routes only when its sentence carries another flag', () => {
  it('routes an ambiguous dash when the sentence is itself flagged (AE9)', () => {
    // Three dashes to trip the em dash rate gate; the first sentence also carries a vague
    // attribution, so its dash has company and the sentence qualifies.
    const text =
      'Analysts say the budget passed — the clinics had already closed. Costs rose — the schools shut. Aid fell — the wards emptied.'
    const flags = scanText(text, ['em-dash', 'vague-attribution'])
    expect(flags.some((f) => f.patternId === 'em-dash' && f.disposition === 'ambiguous')).toBe(true)
    const targets = selectSentencesToRewrite(text, flags)
    expect(targets).toHaveLength(1)
    expect(targets[0]!.flags.map((f) => f.patternId).sort()).toEqual(['em-dash', 'vague-attribution'])
  })

  it('leaves a lone ambiguous dash in place, with NO model call (AE18)', async () => {
    // Three dashes to trip the rate gate, none of them repairable, and nothing else flagged.
    const text =
      'The budget passed — the clinics had already closed. Costs rose — the schools had shut too. Aid fell — the wards had emptied.'
    const result = await filterText(base({ text, rewrite: neverCalled as never }))
    expect(result.text).toBe(text)
    expect(neverCalled).not.toHaveBeenCalled()
    expect(result.record.unfiltered.some((u) => u.patternId === 'em-dash')).toBe(true)
  })
})

describe('R26 — the rewrite cap (AE13)', () => {
  it('issues exactly cap-many model calls and records every sentence beyond it', async () => {
    const flagged = 'Analysts say the market will move in every ministry across the country. '
    const text = flagged.repeat(MAX_STRUCTURAL_REWRITES + 3)
    const calls: string[] = []
    const result = await filterText(
      base({
        text,
        rewrite: (async (r: { sentence: string }) => {
          calls.push(r.sentence)
          return { outcome: { status: 'rewritten' as const, sentence: r.sentence }, recorded: [] }
        }) as never,
      }),
    )
    expect(calls).toHaveLength(MAX_STRUCTURAL_REWRITES)
    expect(result.record.rewrites.attempted).toBe(MAX_STRUCTURAL_REWRITES)
    expect(result.record.rewrites.cappedOut).toBeGreaterThan(0)
    expect(result.record.unfiltered.some((u) => u.reason === 'rewrite-cap')).toBe(true)
  })

  it('stops at an in-filter deadline and records the remainder exactly as a cap overflow', async () => {
    const flagged = 'Analysts say the market will move in every ministry across the country. '
    const text = flagged.repeat(4)
    let clock = 0
    const result = await filterText(
      base({
        text,
        deadlineMs: 10_000,
        now: () => {
          clock += 6_000 // each check advances past the 8s per-call budget after the first
          return clock
        },
        rewrite: stubRewriter() as never,
      }),
    )
    expect(result.record.unfiltered.some((u) => u.reason === 'deadline')).toBe(true)
  })
})

describe('R9 — the piece floor bounds the composition (AE17)', () => {
  it('refuses the rewrites that would breach 0.9 though each cleared its own floor', async () => {
    const sentence = 'Analysts say the market will move across every ministry in the whole country. '
    const text = sentence.repeat(4)
    const result = await filterText(
      base({
        text,
        // Each rewrite clears 0.7 of its own sentence but the composition walks the piece down.
        rewrite: stubRewriter((s) => s.slice(0, Math.ceil(s.length * 0.72))) as never,
      }),
    )
    expect(result.text.length).toBeGreaterThanOrEqual(Math.ceil(text.length * 0.9))
    expect(result.record.refusals.some((r) => r.guard === 'piece-floor')).toBe(true)
  })
})

describe('R6 — a refused rewrite leaves the original sentence in place (AE2)', () => {
  it('records the refusal and changes nothing', async () => {
    const text = 'Analysts say the RM10bn cut is a signal to the market and to every ministry.'
    const result = await filterText(
      base({
        text,
        rewrite: (async () => ({
          outcome: { status: 'refused' as const, refusals: [{ guard: 'invented-number' as const, detail: 'invented 15' }] },
          recorded: [],
        })) as never,
      }),
    )
    expect(result.text).toBe(text)
    expect(result.record.rewrites.refused).toBe(1)
    expect(result.record.refusals.some((r) => r.guard === 'invented-number')).toBe(true)
  })

  it('records a rewriter failure distinguishably from a refusal', async () => {
    const text = 'Analysts say the cut is a signal to the market and to every ministry today.'
    const result = await filterText(
      base({
        text,
        rewrite: (async () => ({ outcome: { status: 'failed' as const, detail: 'provider timeout' }, recorded: [] })) as never,
      }),
    )
    expect(result.record.rewrites.failed).toBe(1)
    expect(result.record.rewrites.refused).toBe(0)
    expect(result.text).toBe(text)
  })
})

describe('R15/R16 — the spoken surface', () => {
  it('runs no reader-only rule, so a title-case heading and curly quotes survive', async () => {
    const text = '## A Heading With Several Capitalised Words\n\nThe team utilized a tool with “quotes”.'
    const result = await filterText(base({ text, surface: 'spoken', rewrite: stubRewriter() as never }))
    expect(result.text).toContain('## A Heading With Several Capitalised Words')
    expect(result.text).toContain('“quotes”')
    // …while an audience-agnostic rule still fires.
    expect(result.text).toContain('used a tool')
  })
})

describe('the change record (R19)', () => {
  it('records an explicit empty result, distinguishable from the filter not having run', async () => {
    const result = await filterText(base({ text: 'A perfectly ordinary sentence with nothing in it.' }))
    expect(result.record.version).toBe(1)
    expect(result.record.fired).toEqual([])
    expect(result.record.filteredAt).toMatch(/^\d{4}-\d{2}-\d{2}T/)
  })

  it('records what fired, what moved, what was refused, and what was left', async () => {
    const text = 'The team utilized a robust framework. Analysts say the tool is a whole platform.'
    const result = await filterText(base({ text, rewrite: stubRewriter() as never }))
    expect(result.record.fired.length).toBeGreaterThan(0)
    expect(result.record.edits.length).toBeGreaterThan(0)
    expect(result.record.unfiltered.some((u) => u.reason === 'ambiguous')).toBe(true)
  })
})

describe('the residual entry point (R21)', () => {
  it('applies the deterministic stage at full aggression and lowers the flag count', () => {
    const text = 'The team utilized a tool. It is important to note that the data shows growth.'
    const before = scanText(text).length
    const after = scanText(filterForBaseline(text)).length
    expect(after).toBeLessThan(before)
  })

  it('never edits inside a protected region', () => {
    const text = 'Run `utilized()` first and then the team utilized a tool.'
    expect(filterForBaseline(text)).toContain('`utilized()`')
  })
})
