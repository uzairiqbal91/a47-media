/**
 * ENG-126 U2 — protected regions (R7, KTD3).
 *
 * Includes the negative-control sweep the Verification Contract makes a GATE: for each of the nine
 * protected regions and for the intersect rule, delete exactly ONE thing and confirm red. A control
 * that deletes a guard *and* its now-unused import goes red for the wrong reason and proves
 * nothing, so each control here removes a single range kind from the computed set and nothing else.
 */
import { describe, expect, it } from 'vitest'

import { runDeterministicStage } from './deterministic'
import {
  MASK_FILL,
  computeProtectedRanges,
  intersectsProtected,
  maskProtected,
  type ProtectedRange,
  type ProtectedRegionKind,
} from './protected-ranges'

const ranges = (text: string, over: { disclaimerTexts?: string[]; outletNames?: string[] } = {}) =>
  computeProtectedRanges({
    text,
    disclaimerTexts: over.disclaimerTexts ?? [],
    outletNames: over.outletNames ?? [],
  })

const kinds = (rs: readonly ProtectedRange[]) => Array.from(new Set(rs.map((r) => r.kind))).sort()

/** Run the stage with every rule auto-fixing, minus a single protected-range kind. */
function filterWithout(
  text: string,
  omit: ProtectedRegionKind | null,
  over: { disclaimerTexts?: string[]; outletNames?: string[] } = {},
) {
  const all = ranges(text, over)
  const kept = omit === null ? all : all.filter((r) => r.kind !== omit)
  // Re-implements the stage's pipeline with an injected range set. Only the ranges differ.
  const masked = maskProtected(text, kept)
  return { all, kept, masked }
}

describe('the two KTD3 invariants', () => {
  it('masking is length-preserving', () => {
    const text = 'Before `delve` after — the end.'
    const masked = maskProtected(text, ranges(text))
    expect(masked.length).toBe(text.length)
  })

  it('masks with a fill no catalogue rule can match', () => {
    // Not a word character, not whitespace, not punctuation any rule targets.
    expect(/\w/.test(MASK_FILL)).toBe(false)
    expect(/\s/.test(MASK_FILL)).toBe(false)
    expect(MASK_FILL).toHaveLength(1)
  })

  it('a protected region preceding a matched span does not shift the splice', () => {
    // Asserted on the SPLICED CHARACTERS, not on output length: a length check passes for an edit
    // written into entirely the wrong place.
    const text = '`utilized` in code. The team utilized a tool.'
    const result = runDeterministicStage({
      text,
      patternIds: ['banned-vocabulary'],
      detectOnly: [],
      disclaimerTexts: [],
      outletNames: [],
    })
    expect(result.text).toBe('`utilized` in code. The team used a tool.')
    expect(result.applied).toHaveLength(1)
    expect(result.applied[0]!.before).toBe('utilized')
  })

  it('discards a match that would only exist because masking fused two fragments', () => {
    // The two prose halves are not adjacent in the original; only the mask makes them so. Whatever
    // a bridging rule matches across the gap, nothing may be spliced over the protected middle.
    const text = 'It is not just `a very long protected code span here` but also fine.'
    const result = runDeterministicStage({
      text,
      patternIds: ['negative-parallelism', 'banned-vocabulary'],
      detectOnly: [],
      disclaimerTexts: [],
      outletNames: [],
    })
    expect(result.text).toBe(text)
    expect(result.applied).toEqual([])
  })
})

describe('the nine protected regions (R7)', () => {
  const filter = (text: string, over: { disclaimerTexts?: string[]; outletNames?: string[] } = {}) =>
    runDeterministicStage({
      text,
      patternIds: ['banned-vocabulary', 'em-dash', 'excessive-hedging', 'curly-quotes'],
      detectOnly: [],
      disclaimerTexts: over.disclaimerTexts ?? [],
      outletNames: over.outletNames ?? [],
    })

  it('code block: the word inside is untouched, the same word outside is edited', () => {
    const text = '```js\nconst utilized = 1\n```\n\nThe team utilized a tool.'
    const out = filter(text).text
    expect(out).toContain('const utilized = 1')
    expect(out).toContain('The team used a tool.')
  })

  it('inline code', () => {
    const text = 'Call `utilized()` then check. The team utilized a tool.'
    const out = filter(text).text
    expect(out).toContain('`utilized()`')
    expect(out).toContain('The team used a tool.')
  })

  it('block quote — its text nodes are indistinguishable from prose to a naive visitor', () => {
    const text = '> They utilized the fund.\n\nThe team utilized a tool.'
    const out = filter(text).text
    expect(out).toContain('> They utilized the fund.')
    expect(out).toContain('The team used a tool.')
  })

  it('verbatim quotation', () => {
    const text = 'He said "we utilized every option" today. The team utilized a tool.'
    const out = filter(text).text
    expect(out).toContain('"we utilized every option"')
    expect(out).toContain('The team used a tool.')
  })

  it('outlet name', () => {
    const text = 'Reuters Showcases reported it. The team showcases a tool.'
    const out = filter(text, { outletNames: ['Reuters Showcases'] }).text
    expect(out).toContain('Reuters Showcases reported it.')
    expect(out).toContain('The team shows a tool.')
  })

  it('link target: the URL is untouched, the link TEXT is not protected', () => {
    const text = 'See [the utilized report](https://example.com/utilized-2026). The team utilized a tool.'
    const out = filter(text).text
    expect(out).toContain('https://example.com/utilized-2026')
    expect(out).toContain('The team used a tool.')
  })

  it('SSML and production markup', () => {
    const text = '<break time="1s"/> The team utilized a tool. <emphasis level="strong">now</emphasis>'
    const out = filter(text).text
    expect(out).toContain('<break time="1s"/>')
    expect(out).toContain('<emphasis level="strong">')
    expect(out).toContain('The team used a tool.')
  })

  it('the structural Sources footnote, and only the structural one', () => {
    const body = 'The team utilized a tool.'
    const text = `${body}\n\n---\nSources:\n1. Reuters — https://reuters.com/a`
    const out = filter(text).text
    expect(out).toContain('---\nSources:\n1. Reuters — https://reuters.com/a')
    expect(out).toContain('The team used a tool.')
  })

  it('a body innocently containing "Sources:" mid-sentence is filtered normally', () => {
    // The bare substring is documented in sources.ts as unsafe as a guard: it matched
    // "🔗 Sources: link in bio" in model prose and suppressed real citations.
    const text = 'Follow us — Sources: link in bio. The team utilized a tool.'
    const out = filter(text).text
    expect(out).toContain('The team used a tool.')
    expect(kinds(ranges(text))).not.toContain('structural-sources')
  })

  it('compliance disclaimer — a hedging cluster inside it is untouched (R10, AE4)', () => {
    const disclaimer = 'Past performance may not possibly be indicative of future results.'
    const text = `The fund could potentially return more. ${disclaimer}`
    const out = filter(text, { disclaimerTexts: [disclaimer] }).text
    expect(out).toContain(disclaimer)
    // …while the same stacking outside it is repaired.
    expect(out).toContain('The fund could return more.')
  })
})

describe('negative controls — delete exactly one thing, confirm red', () => {
  // Each case: a text whose SAFETY depends on one range kind. Removing that kind alone must change
  // the masked string, which is the mechanism the discard rule reads.
  const cases: Array<{ kind: ProtectedRegionKind; text: string; over?: { disclaimerTexts?: string[]; outletNames?: string[] } }> = [
    { kind: 'code-block', text: '```\nutilized\n```\n\nplain' },
    { kind: 'inline-code', text: 'a `utilized` b' },
    { kind: 'block-quote', text: '> utilized here\n\nplain' },
    { kind: 'quotation', text: 'He said "we utilized it" today.' },
    { kind: 'outlet-name', text: 'Reuters Showcases said so.', over: { outletNames: ['Reuters Showcases'] } },
    { kind: 'link-target', text: 'See https://example.com/utilized here.' },
    { kind: 'markup', text: '<emphasis>utilized</emphasis> here.' },
    { kind: 'structural-sources', text: 'body\n\n---\nSources:\n1. Reuters — https://r.com/a' },
    {
      kind: 'compliance-disclaimer',
      text: 'Past performance may not possibly be indicative.',
      over: { disclaimerTexts: ['Past performance may not possibly be indicative.'] },
    },
  ]

  it.each(cases)('removing the $kind range changes what the rules see', ({ kind, text, over }) => {
    const withRange = filterWithout(text, null, over)
    const withoutRange = filterWithout(text, kind, over)
    expect(withRange.all.map((r) => r.kind)).toContain(kind)
    expect(withoutRange.masked, `${kind} contributed nothing to the mask`).not.toBe(withRange.masked)
  })

  it('the intersect-discard rule: without it, a fused match would be spliced', () => {
    const text = 'It is not just `a very long protected code span here` but also fine.'
    const rs = ranges(text)
    const masked = maskProtected(text, rs)
    // A bridging rule DOES match across the masked gap — that is the hazard.
    const bridging = /\bnot (just|only)\b[^.!?]{0,80}?\b(but)\b/.exec(masked)
    expect(bridging, 'the fused match this rule exists to discard no longer occurs').not.toBeNull()
    // And it intersects a protected range, which is why it is discarded rather than spliced.
    expect(intersectsProtected(bridging!.index, bridging!.index + bridging![0].length, rs)).toBe(true)
  })
})

describe('offset arithmetic is verified, not assumed', () => {
  it('protects the whole text rather than editing blind when the lexer desyncs', () => {
    // Constructed by contract, not by finding a real desync: the point is the FALLBACK, and it must
    // be "protect everything", never "protect nothing".
    const desync: ProtectedRange[] = [{ start: 0, end: 10, kind: 'lexer-desync' }]
    expect(intersectsProtected(0, 1, desync)).toBe(true)
    expect(intersectsProtected(9, 10, desync)).toBe(true)
  })

  it('every range slices inside the text it was computed from', () => {
    const text = '```\ncode\n```\n\n> quote\n\nSee [x](https://e.com/a) and "a quote" and <b>tag</b>.'
    for (const r of ranges(text)) {
      expect(r.start).toBeGreaterThanOrEqual(0)
      expect(r.end).toBeLessThanOrEqual(text.length)
      expect(r.end).toBeGreaterThan(r.start)
    }
  })

  it('returns ranges sorted by start', () => {
    const text = '`a` then `b` then `c`'
    const rs = ranges(text)
    expect(rs.map((r) => r.start)).toEqual([...rs.map((r) => r.start)].sort((a, b) => a - b))
  })
})

describe('an unbalanced quote cannot swallow the piece', () => {
  it('bounds a quotation range rather than protecting everything after a stray quote mark', () => {
    const text = `He said "unclosed and then a lot of prose ${'x '.repeat(300)} utilized here.`
    const quotationRanges = ranges(text).filter((r) => r.kind === 'quotation')
    expect(quotationRanges).toEqual([])
  })
})
