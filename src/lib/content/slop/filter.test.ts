/**
 * ENG-126 — the composed filter (R4–R6, R9, R25, R26, R27; AE9, AE13, AE15, AE17, AE18).
 */
import { describe, expect, it, vi } from 'vitest'

import { FULL_AGGRESSION_CONFIG } from './config'
import { filterForBaseline, filterText, selectSentencesToRewrite, type FilterInput } from './filter'
import { MAX_STRUCTURAL_REWRITES } from './rewrite-span'
import { countWords, scanText } from './rules'

const base = (over: Partial<FilterInput> & { text: string }): FilterInput => ({
  surface: over.surface ?? 'written',
  config: over.config ?? FULL_AGGRESSION_CONFIG,
  language: over.language === undefined ? 'en' : over.language,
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
  /**
   * ENG-447 (R7, KTD6) TOOK EM DASHES OUT OF THIS RULE, AND NOTHING ELSE.
   *
   * R25's cost rule still governs every genuinely ambiguous instance: a word like `robust`, which
   * has no context-free replacement, is recorded and left unless its sentence is flagged for some
   * other reason. What changed is that an unrepairable em dash is no longer *ambiguous* — R7 says
   * it must go, so it is `structural` and routes by itself. These two tests keep asserting R25 on a
   * pattern R25 still owns, and the pair below asserts the carve-out, so the diff shows the policy
   * moving rather than a deleted guard.
   */
  it('routes an ambiguous instance when the sentence is itself flagged (AE9)', () => {
    const text =
      'Analysts say the robust package passed. Costs rose in a robust way, quietly, over the year.'
    const flags = scanText(text, ['banned-vocabulary', 'vague-attribution'])
    expect(flags.some((f) => f.patternId === 'banned-vocabulary' && f.disposition === 'ambiguous')).toBe(true)
    const targets = selectSentencesToRewrite(text, flags)
    // Only the first sentence qualifies: its ambiguous `robust` has company.
    expect(targets).toHaveLength(1)
    expect(targets[0]!.flags.map((f) => f.patternId).sort()).toEqual(['banned-vocabulary', 'vague-attribution'])
  })

  it('leaves a lone ambiguous instance in place, with NO model call (AE18)', async () => {
    const text = 'The robust package passed on Tuesday afternoon without a recorded vote.'
    const result = await filterText(base({ text, rewrite: neverCalled as never }))
    expect(result.text).toBe(text)
    expect(neverCalled).not.toHaveBeenCalled()
    expect(result.record.unfiltered.some((u) => u.patternId === 'banned-vocabulary')).toBe(true)
  })

  it('ENG-447: a LONE unrepairable dash now routes on its own, and costs a model call', async () => {
    // The behaviour this block used to forbid. It is the price of R7: seven of the eight em-dash
    // sub-classes reach zero only through sentence repair, so a dash with no company has to be
    // allowed to pay for one. The per-piece cap and the seam deadline are the cost bound now.
    const text = 'The budget passed — the clinics had already closed.'
    const result = await filterText(
      base({ text, rewrite: stubRewriter((s) => s.replace(' — ', '. ')) as never }),
    )
    expect(result.text).toBe('The budget passed. the clinics had already closed.')
    expect(result.record.rewrites.attempted).toBe(1)
  })

  it('ENG-447: an appositive dash is still repaired for free, never sent to a model', async () => {
    const text = 'The regulator moved first — a rare step.'
    const result = await filterText(base({ text, rewrite: neverCalled as never }))
    expect(result.text).toBe('The regulator moved first, a rare step.')
    expect(neverCalled).not.toHaveBeenCalled()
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

describe('ENG-447 U1 (KTD10) — the record carries what the tile has to count', () => {
  /**
   * `fired` counts the WRITER'S DRAFT. A post-generation filter can only ever lower the number of
   * tells a reader meets, and never lowers `fired`, so a tile built on it would show a flat line
   * through a successful switch-on. `shippedFired` is a re-scan of the text that actually ships.
   */
  it('shippedFired re-scans the FINAL text: a swapped tell is absent from it, a left-in one present', async () => {
    // `utilized` has a context-free replacement and is swapped. The lone appositive-free dash in
    // the second sentence has no mechanical repair here, so it stays and must still be counted.
    const text = 'The team utilized a tool. Analysts say the market moved.'
    // The identity rewriter stands in for the real one failing to remove the tell: the sentence
    // comes back as it went in, so the vague attribution SHIPS and must be counted as shipped.
    const result = await filterText(base({ text, rewrite: stubRewriter() as never }))

    expect(result.text).toContain('used')
    const fired = new Map(result.record.fired.map((f) => [f.patternId, f.instances]))
    const shipped = new Map((result.record.shippedFired ?? []).map((f) => [f.patternId, f.instances]))

    // The draft had the banned word; the shipped text does not.
    expect(fired.get('banned-vocabulary')).toBe(1)
    expect(shipped.get('banned-vocabulary')).toBeUndefined()
    // The vague attribution is structural with no rewriter available, so it ships and is counted.
    expect(fired.get('vague-attribution')).toBe(1)
    expect(shipped.get('vague-attribution')).toBe(1)
  })

  it('records the shipped word count, so a rate is computable without re-reading the body', async () => {
    const text = 'The team utilized a robust framework to deliver the result on time today.'
    const result = await filterText(base({ text, rewrite: neverCalled as never }))
    expect(result.record.words).toBe(countWords(result.text))
    expect(result.record.words).toBeGreaterThan(0)
  })

  it('a piece the filter left alone still carries both fields', async () => {
    const text = 'The central bank raised its policy rate by 25 basis points on Tuesday.'
    const result = await filterText(base({ text, rewrite: neverCalled as never }))
    expect(result.text).toBe(text)
    expect(result.record.words).toBe(countWords(text))
    expect(result.record.shippedFired).toEqual([])
  })

  it('a kill-switched pass reports zero words and zero shipped tells, not undefined', async () => {
    // The tile divides by words. A disabled pass that recorded `words: undefined` would either
    // crash the loader or, worse, be coerced to a rate of zero and read as a clean workspace.
    const text = 'The team utilized a robust framework — finally.'
    const result = await filterText(base({ text, declaration: { disabled: true }, rewrite: neverCalled as never }))
    expect(result.record.words).toBe(0)
    expect(result.record.shippedFired).toEqual([])
  })
})
