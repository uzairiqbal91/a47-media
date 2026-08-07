/**
 * ENG-245 — the four lens-derived constraints as filter rules.
 *
 * Two tests here are load-bearing beyond the detection logic:
 *   - the `detectOnly` pair, because adding the ids without the exemption ships the whole unit
 *     doing nothing while looking done;
 *   - the CTA exemption, because a rule that flags the closing prompt points the rewriter at the
 *     newsletter call-to-action — which the spike's unguarded arm deleted 30 pieces out of 30.
 */
import { describe, it, expect } from 'vitest'
import {
  constraintFlag,
  makeLensConstraintRules,
  LENS_CONSTRAINT_PATTERN_IDS,
  LENS_CONSTRAINT_RULES,
} from './lens-constraints-rules'
import { SHIPPED_SLOP_CONFIG, enforceableIdsAt, isDetectOnly } from './config'
import { PATTERN_IDS, patternById, type PatternId } from './catalogue'
import { runDeterministicStage } from './deterministic'
import { computeProtectedRanges, maskProtected } from './protected-ranges'
import { filterText, selectSentencesToRewrite } from './filter'
import { HOUSE_DEFAULT_CONSTRAINTS, type DerivedConstraints } from '../../lens/writer-constraints'

const C: DerivedConstraints = {
  maxSentenceWords: 20,
  maxParagraphSentences: 4,
  forbidBodyQuestions: true,
  forbidBodyExclamations: true,
  questionExemption: 'the closing engagement prompt',
  exclamationExemption: 'emoji-prefixed headlines',
  derivedFields: ['max_sentence_words'],
}

const rules = (c: DerivedConstraints = C) => {
  const map = new Map(makeLensConstraintRules(c).map((r) => [r.patternId, r]))
  return (id: (typeof LENS_CONSTRAINT_PATTERN_IDS)[number], text: string) =>
    map.get(id)!.scan(text)
}

/** Body paragraph, then the two the lens exempts: closing prompt + CTA. */
const withCta = (body: string) => `${body}\n\nWhat do you think?\n\nSubscribe for more.`

describe('the exemption that protects the CTA — per rule since KTD17', () => {
  it('does not flag a question in the closing prompt', () => {
    // The lens says rhetorical questions appear ONLY in the closing engagement prompt. A rule
    // ignoring that flags the CTA on every piece, and the spike's blind arm deleted it 30/30.
    expect(rules()('lens-body-question', withCta('A short line.'))).toEqual([])
  })

  it('DOES flag a question in body copy', () => {
    const flags = rules()('lens-body-question', withCta('Is this in the body?'))
    expect(flags).toHaveLength(1)
    expect(flags[0].match).toContain('Is this in the body?')
  })

  it('a LONG SENTENCE in the closing block still flags — the carve-out is the question rule\'s, not the block\'s', () => {
    // Old KNOWN GAP 1: the carve-out used to cover all four rules, so a 27-word sentence in the
    // last two paragraphs was never flagged on any surface. The lens exempts questions in the
    // closing prompt; it does not exempt the closing paragraphs from the length rules.
    const longClose =
      'What do you think about this deliberately overlong closing question which keeps going and going well past the twenty word limit the lens sets here?'
    const text = `A short body line.\n\nAnother short line.\n\n${longClose}\n\nSubscribe for more.`
    const flags = rules()('lens-sentence-too-long', text)
    expect(flags).toHaveLength(1)
    expect(text.slice(flags[0]!.start, flags[0]!.end)).toBe(longClose)
    // …while the QUESTION rule stays quiet on that same closing sentence.
    expect(rules()('lens-body-question', text)).toEqual([])
  })

  it('a LONG PARAGRAPH in the closing block still flags too', () => {
    const busyClose = 'One. Two. Three. Four. Five. Six.'
    const text = `A short body line.\n\nAnother short line.\n\n${busyClose}\n\nSubscribe for more.`
    expect(rules()('lens-paragraph-too-long', text)).toHaveLength(1)
  })

  it('the exclamation rule shares the closing carve-out', () => {
    expect(rules()('lens-body-exclamation', withCta('A short line.') + ' Go!')).toEqual([])
    const flags = rules()('lens-body-exclamation', withCta('This is in the body!'))
    expect(flags).toHaveLength(1)
  })
})

describe('detection', () => {
  it('flags a sentence over the lens limit and leaves a short one alone', () => {
    const long = 'This sentence is deliberately far longer than twenty words because it keeps going and going well past the limit the lens sets.'
    expect(rules()('lens-sentence-too-long', withCta(long))).toHaveLength(1)
    expect(rules()('lens-sentence-too-long', withCta('Short line here.'))).toEqual([])
  })

  it('honours a client whose lens sets a different threshold', () => {
    const s = 'One two three four five six seven eight nine ten eleven twelve.'
    expect(rules({ ...C, maxSentenceWords: 20 })('lens-sentence-too-long', withCta(s))).toEqual([])
    expect(rules({ ...C, maxSentenceWords: 5 })('lens-sentence-too-long', withCta(s))).toHaveLength(1)
  })

  it('flags a paragraph over the sentence-count limit', () => {
    expect(rules()('lens-paragraph-too-long', withCta('One. Two. Three. Four. Five.'))).toHaveLength(1)
    expect(rules()('lens-paragraph-too-long', withCta('One. Two. Three.'))).toEqual([])
  })

  it('never flags headings or list items — they are not paragraphs', () => {
    const md = '# A heading that runs on well past twenty words in total, easily, by any count at all here\n\n- a list item that also runs on well past twenty words in total by any reasonable count\n\nShort.'
    expect(rules()('lens-sentence-too-long', withCta(md))).toEqual([])
  })

  it('goes silent when the lens does not forbid the thing', () => {
    expect(rules({ ...C, forbidBodyQuestions: false })('lens-body-question', withCta('Really?'))).toEqual([])
    expect(rules({ ...C, forbidBodyExclamations: false })('lens-body-exclamation', withCta('Wow!'))).toEqual([])
  })

  it('reports offsets that actually point at the offending text', () => {
    // A rewriter splices on these. An offset that is merely plausible produces a corrupted piece.
    const long = 'This sentence is deliberately far longer than twenty words because it keeps going and going well past the limit the lens sets.'
    const text = withCta(`Lead in.\n\n${long}`)
    const [flag] = rules()('lens-sentence-too-long', text)
    expect(text.slice(flag.start, flag.end)).toBe(long)
  })
})

describe('all four are structural — no deterministic replacement exists', () => {
  it('carries no replacement, so nothing splices them blindly', () => {
    const long = 'This sentence is deliberately far longer than twenty words because it keeps going and going well past the limit the lens sets.'
    const [flag] = rules()('lens-sentence-too-long', withCta(long))
    expect(flag.disposition).toBe('structural')
    expect(flag.replacement).toBeUndefined()
  })

  it('REFUSES to build a flag for a pattern the catalogue calls mechanical', () => {
    // This is what makes the catalogue read load-bearing. Without it, replacing the read with a
    // hardcoded 'structural' left the entire suite green — every id `constraintFlag` is called with
    // is structural today, so the guard held only while nothing had changed. `em-dash` is a real
    // mechanical pattern, so this exercises the branch rather than a fabricated one.
    expect(patternById('em-dash').repair).toBe('mechanical')
    expect(() => constraintFlag('em-dash', 'some text here', 0, 4)).toThrow(/structural/)
  })

  it('the catalogue agrees, and the flag DERIVES its disposition from it', () => {
    // Not decoration. `constraintFlag` used to hardcode `disposition: 'structural'` and build the
    // flag literal by hand, bypassing `makeFlag`'s invariant. A one-word edit to `'mechanical'`
    // plus a `replacement` would have made the deterministic stage DELETE every over-limit
    // sentence, with the whole suite green. Deriving from the catalogue means the mutation now has
    // to change the catalogue, which `catalogue.test.ts` and the frozen fixture both pin.
    for (const id of LENS_CONSTRAINT_PATTERN_IDS) {
      expect(patternById(id).repair, id).toBe('structural')
    }
  })
})

describe('end to end, through the path production actually takes', () => {
  // Nothing used to cross the rule/filter boundary: every test above calls `rule.scan()` directly.
  // That is how `lens-paragraph-too-long` reached review as an "editing" rule while being incapable
  // of producing an edit, and how the drifted offsets stayed invisible.
  const BODY = [
    'The central bank said on Tuesday that the revised capital framework would require every licensed institution operating in the domestic market to hold substantially more capital against its riskiest exposures beginning next year.',
    'One. Two. Three. Four. Five. Six.',
    'What do you think?',
    'Subscribe for more.',
  ].join('\n\n')

  const deterministic = (detectOnly: readonly PatternId[]) =>
    runDeterministicStage({
      text: BODY,
      patternIds: SHIPPED_SLOP_CONFIG.patternIds,
      detectOnly,
      disclaimerTexts: [],
      outletNames: [],
    })

  it('detects both length rules at the shipped config', () => {
    const fired = new Set(deterministic(SHIPPED_SLOP_CONFIG.detectOnly).skipped.map((s) => s.patternId))
    expect(fired.has('lens-sentence-too-long')).toBe(true)
    expect(fired.has('lens-paragraph-too-long')).toBe(true)
  })

  it('and edits nothing, because all 31 are detect-only', () => {
    const result = deterministic(SHIPPED_SLOP_CONFIG.detectOnly)
    expect(result.text).toBe(BODY)
    expect(result.applied).toEqual([])
    expect(result.structuralCandidates).toEqual([])
    for (const s of result.skipped.filter((s) => s.patternId.startsWith('lens-'))) {
      expect(s.reason, s.patternId).toBe('detect-only')
    }
  })

  it('records WHY the exemption was withdrawn: the paragraph rule has no repair path', () => {
    // Lift detect-only for the four and ask the filter what it could actually rewrite. The sentence
    // rule yields a target; the paragraph rule yields none, because its whole-paragraph span is not
    // contained in any single `splitSentences` span. This is the finding, pinned — if a later change
    // gives the paragraph rule a routable flag, this test tells whoever does it that the reason for
    // keeping it detect-only has gone away.
    const candidates = deterministic([]).structuralCandidates
    expect(candidates.map((f) => f.patternId)).toContain('lens-paragraph-too-long')

    const targets = selectSentencesToRewrite(BODY, candidates)
    const routed = new Set(targets.flatMap((t) => t.flags.map((f) => f.patternId)))
    expect(routed.has('lens-sentence-too-long')).toBe(true)
    expect(routed.has('lens-paragraph-too-long')).toBe(false)
  })

  it('the two forbid-rules are inert at HOUSE defaults, which is the on-switch not the numbers', () => {
    // `LENS_CONSTRAINT_RULES` is what `RULES` registers and what every production call uses, since
    // nothing passes `lensConstraints`. Asserted against the constant, not a literal `false`, so it
    // tracks the house defaults rather than restating them.
    expect(HOUSE_DEFAULT_CONSTRAINTS.forbidBodyQuestions).toBe(false)
    expect(HOUSE_DEFAULT_CONSTRAINTS.forbidBodyExclamations).toBe(false)
    const byId = new Map(LENS_CONSTRAINT_RULES.map((r) => [r.patternId, r]))
    const text = withCta('Really? Wow! And this sentence is short.')
    expect(byId.get('lens-body-question')!.scan(text)).toEqual([])
    expect(byId.get('lens-body-exclamation')!.scan(text)).toEqual([])
  })

  it('a caller-supplied lens moves the thresholds, through filterText itself', async () => {
    // The whole `lensConstraints` -> `ruleOverrides` -> `scanText(overrides)` path had no consumer
    // and no test, so the client's lens could have been dropped anywhere along it and nothing would
    // fail. Driven through `filterText` on purpose: asserting on `runDeterministicStage` would skip
    // the map construction in `filter.ts`, which is exactly where a discarded lens would hide.
    const short = 'One two three four five six seven eight nine ten.'
    const text = withCta(`Lead in.\n\n${short}`)
    const fired = async (lensConstraints?: DerivedConstraints) => {
      const result = await filterText({
        text,
        surface: 'written',
        config: SHIPPED_SLOP_CONFIG,
        disclaimerTexts: [],
        outletNames: [],
        ...(lensConstraints === undefined ? {} : { lensConstraints }),
      })
      return result.record.fired.some((f) => f.patternId === 'lens-sentence-too-long')
    }

    expect(await fired()).toBe(false)
    expect(await fired({ ...C, maxSentenceWords: 5 })).toBe(true)
  })
})

describe('all 31 stay detect-only IN THE FILTER; the four edit at the text seam via the loop (U14)', () => {
  it('keeps the four in the filter\'s detect-only — the loop, not the span-rewriter, is their editor', () => {
    // ENG-245's withdrawn exemption would have routed them to `rewriteSentence` (Haiku, no limit
    // in the prompt, no re-score, right-to-left budget) — every reason it was withdrawn still
    // stands. ENG-250 enables them through `enforce-constraints.ts` instead (KD15: the measured
    // whole-piece annotation loop), so `detectOnly` here is load-bearing: it is what keeps the
    // four OUT of the structural stage while the loop edits beside it.
    for (const id of LENS_CONSTRAINT_PATTERN_IDS) {
      expect(isDetectOnly(SHIPPED_SLOP_CONFIG, id), id).toBe(true)
    }
    // And the loop's licence is scoped: the text seam, these four ids, nothing else (R44).
    expect(enforceableIdsAt('pipeline-text')).toEqual(LENS_CONSTRAINT_PATTERN_IDS)
    expect(enforceableIdsAt('pipeline-audio')).toEqual([])
  })

  it('leaves every other pattern detect-only too', () => {
    const others = PATTERN_IDS.filter(
      (id) => !(LENS_CONSTRAINT_PATTERN_IDS as readonly string[]).includes(id),
    )
    expect(others.length).toBe(27)
    for (const id of others) {
      expect(isDetectOnly(SHIPPED_SLOP_CONFIG, id), id).toBe(true)
    }
  })
})

describe('offsets survive every paragraph separator, not just "\\n\\n"', () => {
  // The regression this table exists for: `paragraphsOf` used to advance a cursor by
  // `raw.length + 2` while splitting on `/\n\s*\n/`, which also matches `\n\n\n`, `\n \n`, `\n\t\n`
  // and `\r\n\r\n`. Every later flag was shifted, cumulatively. The flag's own `match` was sliced
  // from the same wrong offsets, so it was self-consistent and nothing downstream could notice —
  // the drifted span simply failed `sentenceFor`'s containment check and the rule went silent for
  // the rest of the body. The single-`\n\n` fixture that used to guard offsets could not see it.
  const LONG =
    'This sentence is deliberately far longer than twenty words because it keeps going and going well past the limit the lens sets.'

  it.each([
    ['\\n\\n', '\n\n'],
    ['\\n\\n\\n', '\n\n\n'],
    ['\\n \\n (trailing space on the blank line)', '\n \n'],
    ['\\n\\t\\n', '\n\t\n'],
    ['\\r\\n\\r\\n (CRLF)', '\r\n\r\n'],
    ['four newlines', '\n\n\n\n'],
  ])('points at the offending text across %s', (_label, sep) => {
    const text = ['Lead in.', LONG, 'What do you think?', 'Subscribe for more.'].join(sep)
    const flags = rules()('lens-sentence-too-long', text)
    expect(flags).toHaveLength(1)
    expect(text.slice(flags[0]!.start, flags[0]!.end)).toBe(LONG)
  })

  it('holds for every flag from every rule, on a body mixing separator widths', () => {
    // `text.slice(flag.start, flag.end) === flag.match` would be a TAUTOLOGY — `constraintFlag`
    // builds `match` from exactly that slice, so it holds for correct and drifted offsets alike.
    // That self-consistency is why the original bug was invisible. Assert against independently
    // known literals instead.
    const PARA = 'One. Two. Three. Four. Five.'
    const QUESTION = 'Is this a question?'
    const text = `Lead in.\n\n\n${LONG}\n \n${PARA}\n\n${QUESTION}\n\nWhat do you think?\n\nSubscribe.`
    const expected: Record<string, string> = {
      'lens-sentence-too-long': LONG,
      'lens-paragraph-too-long': PARA,
      'lens-body-question': QUESTION,
    }
    for (const [id, want] of Object.entries(expected)) {
      const flags = rules()(id as (typeof LENS_CONSTRAINT_PATTERN_IDS)[number], text)
      expect(flags.map((f) => text.slice(f.start, f.end)), id).toContain(want)
    }
    // And no flag may carry surrounding whitespace, which a left-shifted start produces.
    for (const id of LENS_CONSTRAINT_PATTERN_IDS) {
      for (const flag of rules()(id, text)) {
        expect(flag.match.trim(), `${id} @${flag.start}`).toBe(flag.match)
      }
    }
  })
})

describe('sentence boundaries come from the canonical splitter', () => {
  // Before this, the module hand-rolled `/[^.!?]+[.!?]+(?:\s+|$)/g`. Each of these was a silent
  // false negative or a spurious flag, and the finance corpus this ships against is full of them.
  it('counts a sentence containing a decimal figure', () => {
    const s =
      'The lender said on Tuesday that revenue rose 3.5 percent last quarter as fee income climbed and provisions fell sharply across the whole group.'
    // The old regex could not match across "3.5", so the leading clause was discarded entirely and
    // this measured 16 words instead of 24 — unflagged at ANY length.
    expect(rules()('lens-sentence-too-long', withCta(`Lead in.\n\n${s}`))).toHaveLength(1)
  })

  it('does not treat an honorific or a company suffix as a sentence end', () => {
    // Counted 5 "sentences" before, so a single clean sentence tripped the paragraph rule and would
    // have been sent to a paid rewrite to be "re-divided".
    const s = 'Dr. Ali met Mr. Bakar and Mrs. Chan at St. Mary Hospital.'
    expect(rules()('lens-paragraph-too-long', withCta(`Lead in.\n\n${s}`))).toEqual([])
  })

  it('counts a sentence whose terminator is followed by a closing delimiter', () => {
    const bare =
      'This sentence is deliberately far longer than twenty words because it keeps going and going well past the limit the lens sets.'
    // The old `(?:\s+|$)` assertion could not clear `**`, `)` or `"`, so the match restarted AFTER
    // the terminator and the whole sentence was dropped. A TRAILING sentence is required to expose
    // it: without one the old code's `tail` fallback silently re-emitted the paragraph as a single
    // sentence and the count came out right by accident, which is why the first version of this
    // test stayed green under the reverted splitter.
    for (const wrapped of [`**${bare}**`, `(${bare})`, `"${bare}"`]) {
      const text = withCta(`Lead in.\n\n${wrapped} A second short line.`)
      expect(rules()('lens-sentence-too-long', text), wrapped).toHaveLength(1)
    }
  })
})

describe('what the scanner does and does not look at', () => {
  const LONG =
    'This sentence is deliberately far longer than twenty words because it keeps going and going well past the limit the lens sets.'

  it('scans a single-paragraph field — the shape every field-level seam passes', () => {
    // An early revision's carve-out covered all four rules and floored at zero, so a 1- or
    // 2-paragraph text was scanned not at all — a carousel slide, a storyboard headline, a podcast
    // dialogue turn, a scene narration: six of the eight live seams. Since KTD17 the LENGTH rules
    // scan every paragraph, so field-level seams are covered by construction; the zero-floor
    // window now belongs to the question/exclamation rules alone (GAP 5's closure).
    expect(rules()('lens-sentence-too-long', LONG)).toHaveLength(1)
    expect(rules()('lens-sentence-too-long', `${LONG}\n\nShort close.`)).toHaveLength(1)
  })

  it('exempts the closing prompt from the question rule, with or without a body above it', () => {
    expect(rules()('lens-body-question', withCta('A short line.'))).toEqual([])
    expect(rules()('lens-body-question', 'What do you think?\n\nSubscribe for more.')).toEqual([])
  })

  it('counts a masked span as ONE token — KNOWN GAP 3, pinned in the safe direction', () => {
    // Production scans the MASKED copy. Re-expanding a NUL run at an assumed chars-per-word rate
    // was tried and reverted: a link TARGET is one token in the prose but 60-90 characters of mask,
    // so an 8-word sentence carrying a URL expanded past the limit and flagged. Under-counting is
    // the safe direction. Both halves are asserted so neither can drift silently.
    const withUrl =
      'The regulator published the notice at https://www.bnm.gov.my/-/policy-document-capital-adequacy-framework-2026-revision today.'
    const ranges = computeProtectedRanges({ text: withUrl, disclaimerTexts: [], outletNames: [] })
    expect(ranges.length, 'fixture must actually produce a protected range').toBeGreaterThan(0)
    // 8 real words: must not flag on the raw text NOR on the masked copy.
    expect(rules()('lens-sentence-too-long', withUrl)).toEqual([])
    expect(rules()('lens-sentence-too-long', maskProtected(withUrl, ranges))).toEqual([])
  })

  it('an unterminated fence silences the rest — KNOWN GAP 4, deliberate, not incidental', () => {
    expect(rules()('lens-sentence-too-long', withCta(`\`\`\`\n${LONG}`))).toEqual([])
    // The control: the identical body without the stray fence DOES flag, so the silence above is
    // the fence and not the fixture.
    expect(rules()('lens-sentence-too-long', withCta(LONG))).toHaveLength(1)
  })

  it('a one-paragraph CTA field is EXEMPT from the question rule — GAP 5 closed (KTD17)', () => {
    // The old floor-at-one behaviour scanned a single-paragraph field that IS the closing
    // engagement prompt, and pointing the rewriter at the CTA is exactly what the spike's blind
    // arm did, 30 pieces out of 30. The carve-out now floors at zero for the question and
    // exclamation rules: a one- or two-paragraph field sits entirely inside the closing window.
    const cta = 'Ready to start?'
    expect(rules({ ...C, forbidBodyQuestions: true })('lens-body-question', cta)).toEqual([])
    expect(rules({ ...C, forbidBodyExclamations: true })('lens-body-exclamation', 'Subscribe today!')).toEqual([])
    // The LENGTH rules still scan that same field in full — the carve-out is per rule, so the
    // exemption above is the question rule's, not the field's.
    const LONG_CTA =
      'Ready to start your journey with our newsletter which is deliberately far longer than twenty words so the sentence rule must flag it here?'
    expect(rules()('lens-sentence-too-long', LONG_CTA)).toHaveLength(1)
  })

  it('never scans a blockquote or fenced code, including a fence containing a blank line', () => {
    expect(rules()('lens-sentence-too-long', withCta(`> ${LONG}`))).toEqual([])
    expect(rules()('lens-sentence-too-long', withCta('```\ncode\n```'))).toEqual([])
    // The fence is split on the blank line inside it, so the second half used to arrive as an
    // ordinary paragraph and source code was flagged as prose.
    expect(rules()('lens-sentence-too-long', withCta(`\`\`\`js\nconst a = 1;\n\n${LONG}\n\`\`\``))).toEqual([])
  })
})
