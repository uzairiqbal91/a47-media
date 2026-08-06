/**
 * U6 — the derived constraints block.
 *
 * WHAT SHIPS: a constant block carrying house defaults, identical for every client, claiming
 * nothing about where the numbers came from. These tests pin that — the block makes no provenance
 * claim in any format, and no extracted value reaches a prompt.
 *
 * The extraction is still tested in depth because it survives as the PRE-FILL for the operator
 * confirmation surface, where a person sees each value before it binds anything. Its defects are
 * operator-visible there rather than silent, which is the whole point of the move.
 */
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  deriveConstraintsFromLens,
  renderConstraintsBlock,
  buildLensPromptBlock,
  lensPromptWithoutConstraints,
  NO_LENS_SENTINEL,
  CONSTRAINTS_HEADING,
} from '@/lib/lens/writer-constraints'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { buildContainedBlock } from '@/lib/lens/fidelity-sample'
import { REQUIRED_H2_SECTIONS } from '@/lib/clients/master-lens-validator'

const XYZ2_PHRASING = `
## Tone & Style

Sentences are short and direct, typically 10-20 words. Paragraphs are 1-3 sentences.
No paragraph exceeds four sentences.
Rhetorical questions appear only in the closing engagement prompt, never in body text.
Exclamation points appear only in emoji-prefixed headlines.
`

/**
 * ─── The two production shapes no fixture here could express ───
 *
 * Round 8 found every fixture under 290 chars while real lenses run to thousands, so any
 * length-gated suppression walked through the suite. The >4000-char REALISTIC fixture below closed
 * the CHARACTER axis — and left the isomorphic LINE-COUNT axis wide open, because 5,280 of those
 * characters are one `.repeat(120)` on a SINGLE line: REALISTIC is 5,569 chars but only 10 lines.
 * `split('\n').length > 20 => return lensText` then survived all 61 tests.
 *
 * Closing an axis is not the same as closing the DIMENSION. Both fixtures below are therefore built
 * by calling the REAL producers rather than hand-copying their output, so they track the shipped
 * document shape instead of drifting from it, and each carries an assertion pinning the property
 * that makes it load-bearing — a fixture silently edited back under the threshold is the same hole
 * reopened.
 */

/**
 * A HALF-FILLED reconstruction — real guidance interleaved with placeholders.
 *
 * `lensDataToMarkdown` emits "(Not yet defined)" PER SECTION, so a payload with 4 of 6 fields is a
 * usable lens that also contains placeholder lines. Every placeholder fixture in this file is 100%
 * placeholder, so the MIXED case could not be expressed and `statesNoGuidance`'s `.every` -> `.some`
 * survived the whole suite — suppressing the block for a client whose lens is real and usable.
 * At 23 lines it closes the line-count axis too.
 */
const PARTIAL_RECONSTRUCTION = lensDataToMarkdown({
  brand_voice: 'Warm, plain-spoken, never breathless.',
  target_audience: 'Working parents in the Klang Valley.',
  topics_covered: '',
  tone_style: 'Sentences stay short. Paragraphs run two or three.',
  editorial_perspective: '',
  content_goals: 'Explain one thing per piece, and explain it well.',
})

/**
 * What `buildLensPromptBlock` ACTUALLY receives in production.
 *
 * The call site passes `assembleLensText(...)` -> `assembleLens(version)`, whose `contain` defaults
 * to true, so the string carries the fidelity-sample containment framing and the full master-lens
 * structure the validator requires. All four prior fixtures are raw hand-written prose, so anything
 * keyed on document STRUCTURE was invisible: `includes('###')` and `includes('<voice_fidelity_
 * sample>')` each survived at 61 passed. Built from the real `REQUIRED_H2_SECTIONS` and the real
 * `buildContainedBlock` so it cannot drift from what ships.
 */
const SHIPPED_SHAPE = [
  '# The Klang Review — Brand Voice & Editorial Profile',
  '',
  '> **Card Summary** Plain, warm and local.',
  '',
  ...REQUIRED_H2_SECTIONS.flatMap((s) => [`## ${s}`, '', `Guidance for ${s.toLowerCase()}.`, '']),
  '### House rules',
  '',
  'Sentences stay under twenty words.',
  '',
  buildContainedBlock('We went down to the market on Tuesday. It was busier than usual.'),
].join('\n')

describe('extraction against the phrasing the synthesiser actually produces', () => {
  it('reads all four limits out of a real lens', () => {
    const c = deriveConstraintsFromLens(XYZ2_PHRASING)
    expect(c.maxSentenceWords).toBe(20)
    expect(c.maxParagraphSentences).toBe(4)
    expect(c.forbidBodyQuestions).toBe(true)
    expect(c.forbidBodyExclamations).toBe(true)
    expect(c.derivedFields).toHaveLength(4)
  })

  it('takes the UPPER bound of a range — it is a limit, not a target', () => {
    expect(deriveConstraintsFromLens('typically 10-20 words').maxSentenceWords).toBe(20)
    expect(deriveConstraintsFromLens('paragraphs are 1-3 sentences').maxParagraphSentences).toBe(3)
  })

  it('reads number words, which is how the synthesiser writes paragraph limits', () => {
    expect(deriveConstraintsFromLens('No paragraph exceeds four sentences.').maxParagraphSentences).toBe(4)
  })
})

describe('the honesty condition — the block never claims a provenance it cannot back', () => {
  it('makes NO derivation claim, even when extraction matched every field', () => {
    // This is the assertion that changed, and it is the point of the change. The heading used to
    // claim the client's own lens whenever extraction had matched anything — and extraction is
    // wrong on 24 of 45 realistic lens lines, five of them inventing a limit the client never
    // stated. The claim is withdrawn until an operator confirms the values; then it keys on
    // CONFIRMATION rather than on whether a regex matched.
    const c = deriveConstraintsFromLens(XYZ2_PHRASING)
    expect(c.derivedFields).toHaveLength(4) // extraction did match — and it still must not claim
    const block = renderConstraintsBlock(c)
    expect(block).not.toContain('derived from')
    expect(block).toContain('apply to every publication')
  })

  it('makes no derivation claim for a lens that states no limits either', () => {
    const c = deriveConstraintsFromLens('## Tone & Style\n\nWrite with warmth and clarity.')
    expect(c.derivedFields).toEqual([])
    const block = renderConstraintsBlock(c)
    expect(block).not.toContain('derived from')
    expect(block).toContain('apply to every publication')
  })

  it('the block the PROMPT SITES receive is pinned whole — every line, every format', () => {
    // ONE total pin, replacing a frame-comparison plus a key-list. Each earlier shape leaked:
    //   - comparing two frames caught a CONDITIONAL claim and missed an unconditional one
    //   - stripping `- key:` lines let a provenance BULLET through
    //   - reading only the substring before the colon let a claim ride in a pinned key's VALUE
    //   - pinning `renderConstraintsBlock` missed `buildLensPromptBlock`, which is what the prompt
    //     sites actually call, so a claim injected at the assembly seam passed everything
    // The block is constant, so a total pin is possible — and it subsumes all four.
    const BLOCK = [
      CONSTRAINTS_HEADING,
      '',
      '- max_sentence_words: 20',
      '- max_paragraph_sentences: 4',
      '',
      'Every sentence and paragraph you write must satisfy these before you consider the piece done.',
      '',
      '',
    ].join('\n')

    // A REALISTIC-LENGTH fixture is load-bearing. Every fixture here was under 290 characters while
    // real approved lenses run to thousands, so anything gated on length walked through all 61
    // tests. Review proved two: a claim emitted only above 400 chars, and — the serious one —
    // `lensText.length > 400 => return lensText`, which silently drops the block for every real
    // client, shipping the worst measured arm with the whole suite green.
    const REALISTIC = XYZ2_PHRASING + '\n\n' + 'Write plainly and keep the reader with you. '.repeat(120)
    expect(REALISTIC.length).toBeGreaterThan(4000)

    // Each fixture's load-bearing property, pinned. Without these a later edit can shrink one back
    // under a threshold and silently reopen the axis it was added to close — which is exactly how
    // REALISTIC came to close characters while leaving lines open.
    expect(PARTIAL_RECONSTRUCTION.split('\n').length).toBeGreaterThan(20)
    expect(PARTIAL_RECONSTRUCTION).toContain('(Not yet defined)')
    expect(PARTIAL_RECONSTRUCTION).toContain('Sentences stay short.') // …and real guidance beside it
    expect(SHIPPED_SHAPE).toContain('###')
    expect(SHIPPED_SHAPE).toContain('<voice_fidelity_sample>')

    for (const lens of [
      XYZ2_PHRASING,
      'Write with warmth.',
      'Sentences run no more than 12 words.',
      REALISTIC,
      PARTIAL_RECONSTRUCTION,
      SHIPPED_SHAPE,
    ]) {
      expect(buildLensPromptBlock(lens)).toBe(BLOCK + lens)
    }

    // The sentinel is matched by EQUALITY, not containment. `=== NO_LENS_SENTINEL` ->
    // `.includes(NO_LENS_SENTINEL)` survived the whole suite: a lens that QUOTES the sentinel in its
    // own prose is still a lens, and would have lost its block.
    const quotesSentinel = `## Tone & Style\n\nNever write the words "${NO_LENS_SENTINEL}" in a piece.`
    expect(buildLensPromptBlock(quotesSentinel)).toBe(BLOCK + quotesSentinel)
  })

  it('the heading is the MEASURED wording, byte-for-byte', () => {
    // The ONE place this file spells the heading out, and it is deliberate.
    //
    // Every other needle now imports CONSTRAINTS_HEADING, because a re-spelled needle goes stale on
    // a rename: that is how the ordering guard's `indexOf` became `-1 < 232`, and how three
    // `.not.toContain` guards came to hold no matter what was emitted. Deriving them fixes that.
    //
    // But deriving them ALL would mean a rename sails through the whole suite — and the wording is
    // load-bearing, not cosmetic. It is arm C/D's, the only measured wording that is also TRUE of a
    // house value. So the literal lives here, once. Changing the heading must come to this line and
    // argue with this comment, instead of quietly passing 61 tests.
    expect(CONSTRAINTS_HEADING).toBe(
      '### HOUSE STYLE CONSTRAINTS (apply to every publication — these are hard limits)',
    )
  })

  it('lensPromptWithoutConstraints returns its argument and nothing else', () => {
    // Six of the eight prompt sites call this. It had NO behavioural test: it could be made to
    // prepend a claim, or to return the full constraints block — putting limits on the angle stage
    // whose key_quote must stay verbatim, and on both audio stages. The site-count guard reads
    // source text and is blind to a behavioural change inside the helper.
    expect(lensPromptWithoutConstraints(XYZ2_PHRASING)).toBe(XYZ2_PHRASING)
    expect(lensPromptWithoutConstraints(XYZ2_PHRASING)).not.toContain('CONSTRAINTS')
  })

  it('the writer receives HOUSE DEFAULTS — no extracted value reaches the prompt', () => {
    // The structural fact the harmlessness of the open extraction defects now rests on. It used to
    // rest on a measurement that cannot see the failure mode: the null compared correct values to
    // LOOSER ones, never to tighter ones, and the scorer counts violations of the true ceiling — so
    // a model obeying a wrongly-tight cap of six scores ZERO and rates better than correct.
    //
    // A lens stating limits far from the house numbers must still produce the house numbers.
    const tight = buildLensPromptBlock(
      'Sentences are 6-8 words. No paragraph exceeds two sentences.\nRhetorical questions appear only in the closing prompt.',
    )
    expect(tight).toContain('max_sentence_words: 20')
    expect(tight).toContain('max_paragraph_sentences: 4')
    expect(tight).not.toContain('max_sentence_words: 8')
    // …and NO prohibition line at all. It used to say `allowed`, which asserted a permission
    // contradicting the very lens printed beneath it — a false permission is the mirror of the
    // false limit this whole change removed.
    expect(tight).not.toContain('rhetorical_questions_in_body')
    expect(tight).not.toContain('exclamation_points_in_body')
    expect(tight).not.toContain('allowed')

    // …and two maximally-different lenses produce a byte-identical block.
    const blockOf = (lens: string) => buildLensPromptBlock(lens).replace(lens, '')
    expect(blockOf('Sentences are 6-8 words.')).toBe(blockOf('Sentences run 40-55 words.'))
  })

  it('still records WHICH values came from the lens, for the confirmation surface', () => {
    // `derivedFields` outlives the heading it used to drive: it is what tells an operator which
    // pre-filled numbers came from their lens and which are house defaults.
    const c = deriveConstraintsFromLens('No paragraph exceeds four sentences.')
    expect(c.derivedFields).toEqual(['max_paragraph_sentences'])
    expect(c.maxSentenceWords).toBe(20) // house default
  })
})

describe('conservative by design', () => {
  it('does not forbid rhetorical questions merely because the lens mentions them', () => {
    // A lens that PERMITS them says so. Only the "only in X" / "never in body" shape is a prohibition.
    expect(
      deriveConstraintsFromLens('Rhetorical questions are a signature device here.')
        .forbidBodyQuestions,
    ).toBe(false)
  })

  it('does not forbid exclamation points merely because the lens mentions them', () => {
    // The sibling of the case above. Its absence was an asymmetry, not a judgement: the two
    // prohibitions run through the same code, so one of them was covered by accident.
    expect(
      deriveConstraintsFromLens('Exclamation points give the brand its energy.')
        .forbidBodyExclamations,
    ).toBe(false)
  })
})

/**
 * THE FALSE-POSITIVE DIRECTION.
 *
 * The module's contract: "a missed limit falls back to a house default and the block is still
 * correct; a wrongly-parsed one puts a number in front of the writer that the client never asked
 * for." Every original test probed the direction that fails SAFE. These probe the one that does not
 * — and each was a real, reproduced defect before the fix, not a hypothetical.
 *
 * A false positive is worse than a miss twice over: it ships a wrong number, and because it pushes
 * to `derivedFields` it also flips the heading to "derived from this publication's lens" — the
 * provenance claim this module exists to keep honest.
 */
describe('the derivation cannot invent a limit the lens never stated', () => {
  it('a headline word-range does not become the sentence cap', () => {
    // Reproduced: "Headlines are 3-8 words" derived max_sentence_words: 8 and BEAT the real
    // sentence rule below it, because the pattern matched a bare `words` anywhere in the flattened
    // document and took the first hit. Every sentence in every piece was capped at eight words.
    const lens = `## Headlines

Headlines are 3-8 words, punchy and scannable.

## Sentences

Sentences are short and direct, typically 10-20 words.
`
    expect(deriveConstraintsFromLens(lens).maxSentenceWords).toBe(20)
  })

  it('a caption or post-length rule does not become the sentence cap', () => {
    const c = deriveConstraintsFromLens('Captions run 30-45 words with a hook up front.')
    expect(c.maxSentenceWords).toBe(20) // house default
    expect(c.derivedFields).not.toContain('max_sentence_words')
  })

  it('a rule the lens REJECTS is not derived from', () => {
    // Reproduced: this derived 15 and then claimed the client's lens asked for it.
    const c = deriveConstraintsFromLens(
      'We avoid rigid rules like "sentences of no more than 15 words" — they flatten the voice.',
    )
    expect(c.maxSentenceWords).toBe(20)
    expect(c.derivedFields).not.toContain('max_sentence_words')
  })

  it('a neighbouring bullet cannot supply the other half of a prohibition', () => {
    // Reproduced, and the sharpest of the set: a lens that WELCOMES rhetorical questions had them
    // rendered `forbidden`, because the `only in` belonged to the NEXT bullet. Markdown bullets do
    // not end in a period, and the match window is bounded by one.
    const lens = `## Voice

- Rhetorical questions are welcome and keep the piece conversational
- Exclamation points appear only in emoji-prefixed headlines
`
    const c = deriveConstraintsFromLens(lens)
    expect(c.forbidBodyQuestions).toBe(false)
    expect(c.forbidBodyExclamations).toBe(true) // its own line really does state the limit
  })

  it('rejects an implausible value rather than asserting it as a hard limit', () => {
    // `\d{1,3}` admits 999. The band is the backstop behind the anchoring, because a number this
    // wrong is indistinguishable from no limit at all and would be printed as binding.
    //
    // The fixture MUST match a pattern and be rejected by the band. An earlier version used
    // "Sentences may run to 400 words", which matches nothing (the range form needs two numbers,
    // the max form needs a cue word) — so it passed with the band disabled and proved nothing.
    // Mutation-checked: disabling `inBand` turns both assertions below red.
    const c = deriveConstraintsFromLens('Sentences run 200-400 words in the essay format.')
    expect(c.maxSentenceWords).toBe(20)
    expect(c.derivedFields).not.toContain('max_sentence_words')

    // The low end too — a 2-word sentence cap is a misparse, not a house style.
    const low = deriveConstraintsFromLens('Sentences are 2-3 words.')
    expect(low.maxSentenceWords).toBe(20)
    expect(low.derivedFields).not.toContain('max_sentence_words')
  })
})

describe('defects found by re-reviewing the first round of fixes', () => {
  it('a rejection cue does not discard a real limit sharing its line', () => {
    // The first fix filtered whole LINES on a rejection cue, which was worse than the defect it
    // replaced: this line lost the client's stated 18 and printed the house default of 20 —
    // LOOSER than their own rule — under a heading claiming it came from their lens.
    const c = deriveConstraintsFromLens('Avoid long, winding sentences; keep sentences to no more than 18 words.')
    expect(c.maxSentenceWords).toBe(18)
    expect(c.derivedFields).toContain('max_sentence_words')
  })

  it('a trailing rejection clause does not discard the prohibition it qualifies', () => {
    const c = deriveConstraintsFromLens(
      "Rhetorical questions appear only in the closing engagement prompt, never in body text — don't scatter them through the piece.",
    )
    expect(c.forbidBodyQuestions).toBe(true)
    expect(c.questionExemption).toBe('the closing engagement prompt')
  })

  it('“do not exceed” and “never use more than” are RULES, not rejections of rules', () => {
    expect(deriveConstraintsFromLens('Do not exceed 15 words per sentence.').maxSentenceWords).toBe(15)
    expect(deriveConstraintsFromLens('Never use more than 22 words in a sentence.').maxSentenceWords).toBe(22)
  })

  it('a TYPOGRAPHIC apostrophe does not defeat the rejection guard', () => {
    // The cue list spelled don't with U+0027 only, and lens documents are LLM-synthesised prose
    // that routinely carries U+2019 — so the very defect the first fix closed reopened on a
    // character substitution.
    const c = deriveConstraintsFromLens(
      'We don’t use rigid rules like "sentences of no more than 15 words" — they flatten the voice.',
    )
    expect(c.maxSentenceWords).toBe(20)
    expect(c.derivedFields).not.toContain('max_sentence_words')
  })

  it('a number inside quotation marks is an example, never this lens’s limit', () => {
    const c = deriveConstraintsFromLens('Forget prescriptions like "sentences under 12 words" and write naturally.')
    expect(c.maxSentenceWords).toBe(20)
    expect(c.derivedFields).not.toContain('max_sentence_words')
  })

  it('a caption or slide rule does not become the PARAGRAPH cap', () => {
    // The paragraph pattern's `no more than` / `nothing over` alternatives carried no `paragraph`
    // anchor at all — the same defect as "Headlines are 3-8 words", surviving on the other axis
    // through the round that claimed to fix it.
    const c = deriveConstraintsFromLens('Each carousel slide body is no more than 2 sentences.')
    expect(c.maxParagraphSentences).toBe(4)
    expect(c.derivedFields).not.toContain('max_paragraph_sentences')
  })

  it('an intro rule does not beat the client’s stated paragraph ceiling', () => {
    const c = deriveConstraintsFromLens('The intro is no more than two sentences. No paragraph exceeds four sentences.')
    expect(c.maxParagraphSentences).toBe(4)
  })

  it('a multi-part carve-out is not truncated to its first item', () => {
    // `[^.;,]` stopped at the first comma, so a three-part permission was rendered as a one-part
    // one — telling the writer two of the client's own carve-outs were forbidden.
    const c = deriveConstraintsFromLens('Exclamation points appear only in headlines, pull-quotes and captions.')
    expect(c.exclamationExemption).toBe('headlines, pull-quotes and captions')
  })

  it('an over-long carve-out falls back to a bare prohibition rather than shipping a fragment', () => {
    // A mid-word truncation printed as a binding rule is worse than no carve-out at all.
    const c = deriveConstraintsFromLens(
      'Rhetorical questions appear only in the closing engagement prompt at the very end of the piece and nowhere else in the body copy whatsoever.',
    )
    expect(c.forbidBodyQuestions).toBe(true)
    expect(renderConstraintsBlock(c)).toContain('rhetorical_questions_in_body: forbidden in body')
  })

  it('an empty reconstruction is as lens-less as the sentinel', () => {
    // The sentinel check guarded ONE spelling of absence. A row whose json_payload is `{}` is
    // truthy, so it reconstructs into six headings each reading "(Not yet defined)" — a document
    // just as empty, which still received the full "hard limits for this publication" block.
    const reconstructed = [
      '# Brand Voice & Personality',
      '',
      '(Not yet defined)',
      '',
      '# Target Audience',
      '',
      '(Not yet defined)',
      '',
    ].join('\n')
    expect(buildLensPromptBlock(reconstructed)).not.toContain(CONSTRAINTS_HEADING)
  })
})

/**
 * Round 3's findings. Every one was found by varying the DASH or the RULE-NOUN, because the suite
 * up to that point used ASCII hyphens and the literal word "rules" exclusively — systematically
 * blind on exactly the two axes the previous round had changed.
 */
describe('typographic dashes are punctuation the synthesiser actually emits', () => {
  it.each([
    ['en dash', 'Sentences are short and direct, typically 10–15 words.', 15],
    ['em dash', 'Sentences run 12—18 words.', 18],
    ['ascii hyphen', 'Sentences are typically 10-20 words.', 20],
    ['spaced hyphen', 'Sentences are 10 - 20 words.', 20],
  ])('%s ranges survive extraction', (_label, lens, expected) => {
    // A clause split with `\s*` on both sides of the dash cut `10–20` MID-TOKEN, so the limit
    // vanished and the LOOSER house default shipped — the exact harm the round it belonged to was
    // written to fix. The `–|—` alternatives in the range patterns were dead code for a whole round.
    expect(deriveConstraintsFromLens(lens).maxSentenceWords).toBe(expected)
  })

  it('a parenthetical does not sever a subject from its limit', () => {
    expect(
      deriveConstraintsFromLens('Sentences — short, declarative — run no more than 18 words.')
        .maxSentenceWords,
    ).toBe(18)
  })

  it('a parenthetical does not sever a prohibition from its carve-out', () => {
    const c = deriveConstraintsFromLens(
      'Rhetorical questions — a signature device — appear only in the closing prompt.',
    )
    expect(c.forbidBodyQuestions).toBe(true)
    expect(c.questionExemption).toBe('the closing prompt')
  })
})

describe('a rejection needs an OBJECT, and a prohibition is not a rejection', () => {
  it('rejects a rule stated across a dash', () => {
    // Clause-scoped vetoing put the cue and its object in different clauses BY CONSTRUCTION, so
    // this derived 15 and claimed the client's lens asked for it.
    const c = deriveConstraintsFromLens(
      'We reject rigid formulas — sentences of no more than 15 words — and write to the ear.',
    )
    expect(c.maxSentenceWords).toBe(20)
    expect(c.derivedFields).not.toContain('max_sentence_words')
  })

  it.each(['word counts', 'word limits', 'caps', 'ceilings', 'quotas'])(
    'recognises a rejection phrased with "%s"',
    (noun) => {
      // The noun list was `rules|formula|prescriptions|guidelines|templates|checklists`, and every
      // rejection fixture in the suite happened to contain "rules" — so the list looked complete.
      const c = deriveConstraintsFromLens(`We don't do rigid ${noun} like no more than 15 words per sentence.`)
      expect(c.derivedFields).not.toContain('max_sentence_words')
    },
  )

  it('a limit beside a rejected STYLE still derives — the cue must reject a RULE', () => {
    // The counterweight. Vetoing on a bare negation discarded this line's real 18.
    expect(
      deriveConstraintsFromLens('Avoid long, winding sentences; keep sentences to no more than 18 words.')
        .maxSentenceWords,
    ).toBe(18)
  })

  it('“never … in body text, per house rules” is a PROHIBITION, not a rejection of one', () => {
    // `never` is both a rejection word and this module's own prohibition verb. Vetoing on it
    // rendered `allowed` for a lens that forbids — a false PERMISSION, the mirror of the false
    // limit the whole module exists to prevent.
    expect(
      deriveConstraintsFromLens('Exclamation points never appear in body text, per house rules.')
        .forbidBodyExclamations,
    ).toBe(true)
    expect(
      deriveConstraintsFromLens('Rhetorical questions never appear in body text under our rules.')
        .forbidBodyQuestions,
    ).toBe(true)
  })
})

describe('a quoted number is an example (the guard that was written but never called)', () => {
  it.each([
    'Consider "keep sentences under 7 words" as one option.',
    'Some editors say "sentences under 8 words" but we do our own thing.',
    'House style is "sentences of no more than 9 words" in the abstract.',
  ])('does not derive from %s', (lens) => {
    // `isInsideQuotes` existed for a full round without a single call site, while both the source
    // comment and the commit message asserted the protection. None of these carries a rule-noun,
    // so the cue could not save them — the quote check is the only thing that does.
    const c = deriveConstraintsFromLens(lens)
    expect(c.maxSentenceWords).toBe(20)
    expect(c.derivedFields).not.toContain('max_sentence_words')
  })
})

describe('a permission is not a limit', () => {
  it.each([
    'Sentences of more than 30 words are welcome when the rhythm calls for it.',
    'Sentences occasionally run over 35 words for rhythm.',
    'A sentence over 40 words is fine in a feature.',
  ])('does not read %s as a cap', (lens) => {
    // Bare `over` / `more than` carry no bound, so a lens PERMITTING long sentences was read as
    // capping them — and the derived cap was LOOSER than the house default while the heading
    // claimed the lens stated it.
    const c = deriveConstraintsFromLens(lens)
    expect(c.maxSentenceWords).toBe(20)
    expect(c.derivedFields).not.toContain('max_sentence_words')
  })

  it('still reads a NEGATED "more than" as the limit it is', () => {
    expect(deriveConstraintsFromLens('Never use more than 22 words in a sentence.').maxSentenceWords).toBe(22)
    expect(deriveConstraintsFromLens('Sentences of no more than 16 words.').maxSentenceWords).toBe(16)
  })
})

describe('a lens whose guidance lives in its headings still gets a block', () => {
  it('does not suppress a heading-only lens', () => {
    // Stripping whole heading LINES made this read as empty, and empty means NO BLOCK — the
    // measured worst arm (7.60 vs the nearest measured arm). Failing toward the worst outcome is the wrong direction.
    const lens = '# Sentences: never over 18 words\n# Paragraphs: at most three sentences'
    expect(buildLensPromptBlock(lens)).toContain(CONSTRAINTS_HEADING)
  })

  it('still suppresses a reconstruction whose every body is a placeholder', () => {
    const reconstructed = '# Brand Voice & Personality\n\n(Not yet defined)\n\n# Target Audience\n\n(Not yet defined)\n'
    expect(buildLensPromptBlock(reconstructed)).not.toContain(CONSTRAINTS_HEADING)
  })
})

describe('the carve-out ceiling applies to what is PRINTED', () => {
  it('keeps a short carve-out even when a long "never" tail follows it', () => {
    // The greedy capture swallowed the tail, `raw` stripped it, and the ceiling then re-read the
    // pre-strip capture — throwing away a clean 29-character carve-out and telling the writer
    // "forbidden in body" for a lens that plainly stated where it was allowed.
    const c = deriveConstraintsFromLens(
      'Rhetorical questions appear only in the closing engagement prompt, never in body text or in the standfirst or the deck.',
    )
    expect(c.questionExemption).toBe('the closing engagement prompt')
  })
})

describe('extraction branches that had no test', () => {
  it('reads the "no more than N words" phrasing, not only ranges', () => {
    const c = deriveConstraintsFromLens('Keep sentences to no more than 25 words.')
    expect(c.maxSentenceWords).toBe(25)
    expect(c.derivedFields).toContain('max_sentence_words')
  })

  it('an unparseable paragraph limit falls through to a range stated elsewhere', () => {
    // `hard` captures `(\w+)`, so this MATCHES and then parses to null. The old `else if` chain
    // treated a matched-but-unparseable hit as handled and discarded the usable range below it.
    const lens = `No paragraph exceeds several sentences.
Paragraphs are 1-3 sentences.
`
    const c = deriveConstraintsFromLens(lens)
    expect(c.maxParagraphSentences).toBe(3)
    expect(c.derivedFields).toContain('max_paragraph_sentences')
  })

  it('proves derivation happened, not just that the value matches the house default', () => {
    // `maxParagraphSentences` is 4 and so is the house default, so asserting the value alone cannot
    // distinguish "read it from the lens" from "NUMBER_WORDS silently broke and we defaulted".
    const c = deriveConstraintsFromLens('No paragraph exceeds four sentences.')
    expect(c.maxParagraphSentences).toBe(4)
    expect(c.derivedFields).toContain('max_paragraph_sentences')
  })
})

describe('the rendered carve-out is the lens’s own', () => {
  it('renders the exemption the lens stated, not another client’s', () => {
    // The block hardcoded "allowed only in headlines" and "allowed only in a closing prompt to the
    // reader" — xyz-2's exemptions, printed for every client. Telling a client their rule is
    // something they did not write is the same provenance lie as a false heading, one line lower.
    const c = deriveConstraintsFromLens(
      'Exclamation points appear only in pull-quotes.\nRhetorical questions appear only in the closing engagement prompt, never in body text.',
    )
    const block = renderConstraintsBlock(c)
    expect(block).toContain('exclamation_points_in_body: forbidden (allowed only in pull-quotes)')
    expect(block).toContain('rhetorical_questions_in_body: forbidden (allowed only in the closing engagement prompt)')
    expect(block).not.toContain('allowed only in headlines')
  })

  it('states a bare prohibition when the lens names no carve-out', () => {
    const c = deriveConstraintsFromLens('Rhetorical questions never appear in body text.')
    expect(renderConstraintsBlock(c)).toContain('rhetorical_questions_in_body: forbidden in body')
  })
})

describe('a workspace with no lens is not told it has a publication standard', () => {
  it('emits NO block for the no-lens sentinel', () => {
    // "hard limits for this publication" printed above the literal words "(No creator lens
    // defined)" asserts a standard for a client who has set none. Every lens-less run sent this.
    const out = buildLensPromptBlock(NO_LENS_SENTINEL)
    expect(out).not.toContain(CONSTRAINTS_HEADING)
    expect(out).toBe(NO_LENS_SENTINEL)
  })

  it('the sentinel is the one every production call site actually passes', () => {
    // Pins the constant to its call sites: a drifted string would silently restore the block.
    // BOTH files — the first round wired pipeline.ts and claimed the sentinel "cannot drift back",
    // while orchestrator.ts still carried the literal and no guard covered it.
    for (const file of ['src/lib/automation/pipeline.ts', 'src/lib/automation/orchestrator.ts']) {
      const src = readFileSync(join(process.cwd(), file), 'utf8')
      expect(src, file).toContain('assembleLensText(lensVersion, NO_LENS_SENTINEL)')
      expect(src, file).not.toMatch(/assembleLensText\(lensVersion, '\(No creator lens defined\)'\)/)
    }
  })
})

describe('every CREATOR LENS site makes a deliberate choice (structural)', () => {
  it('no prompt site interpolates the lens bare', () => {
    // KTD10 argued one helper beats eight edits. True — but nothing stopped a NINTH site being
    // added with a raw `${lensMarkdown}`, which is indistinguishable from a site that forgot. Two
    // named helpers plus this guard make the choice explicit and unskippable.
    const src = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')

    const sites = src.split('## CREATOR LENS').slice(1)
    // Non-vacuity: an empty split would make the loop below assert nothing at all.
    expect(sites.length, 'no ## CREATOR LENS sites found — this guard is asserting nothing').toBe(8)

    for (const [i, site] of sites.entries()) {
      const firstLine = site.split('\n')[1] ?? ''
      expect(
        /\$\{(?:buildLensPromptBlock|lensPromptWithoutConstraints)\(lensMarkdown\)\}/.test(firstLine),
        `CREATOR LENS site ${i + 1} interpolates the lens without choosing a helper: ${firstLine}`,
      ).toBe(true)
    }
  })

  it('NO file under src/lib/automation interpolates the lens bare', () => {
    // The guard used to read one file and split on one heading, so it could not see
    // `angle-selector.ts` (`Creator Lens:`) or `article-selector.ts` (`## Publisher Brand Voice`),
    // both of which interpolated `${lensMarkdown}` bare — and both fed from the very
    // `orchestrator.ts` call site a previous round had just wired. Its docblock claimed "a ninth
    // site added with a raw ${lensMarkdown} fails the suite", which was true only inside
    // pipeline.ts. Scanning by SYMBOL rather than by heading is what makes that claim true.
    const dir = join(process.cwd(), 'src/lib/automation')
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.includes('.test.'))
    expect(files.length, 'no automation files scanned — this guard would assert nothing').toBeGreaterThan(3)

    const offenders: string[] = []
    let interpolations = 0
    for (const file of files) {
      const src = readFileSync(join(dir, file), 'utf8')
      // EVERY template interpolation mentioning the lens, wrapped or not — matching only the bare
      // form counts the wrapped sites as zero and the non-vacuity check then fires on a scan that
      // was working perfectly.
      for (const m of src.matchAll(/\$\{([^{}]*lensMarkdown[^{}]*)\}/g)) {
        interpolations += 1
        if (!/^(?:buildLensPromptBlock|lensPromptWithoutConstraints)\(/.test(m[1].trim())) {
          offenders.push(`${file}: \${${m[1].trim()}}`)
        }
      }
    }
    // Non-vacuity: the scan must actually have found interpolations to judge.
    expect(interpolations, 'found no lensMarkdown interpolations at all').toBeGreaterThan(8)
    expect(offenders).toEqual([])
  })

  it('only the two PROSE branches carry the constraints block', () => {
    // The spike scored the free-form text writer branch and nothing else. The angle
    // stage emits a VERBATIM key_quote a word cap would corrupt; the audio stages emit spoken
    // broadcast scripts where a paragraph-sentence cap is a category error. Applying the block to
    // all eight generalised past the evidence, so the count is pinned here — raising it is a
    // deliberate act that must come with a measurement.
    const src = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')
    const constrained = src.match(/\$\{buildLensPromptBlock\(lensMarkdown\)\}/g) ?? []
    const plain = src.match(/\$\{lensPromptWithoutConstraints\(lensMarkdown\)\}/g) ?? []
    expect(constrained).toHaveLength(2)
    expect(plain).toHaveLength(6)
  })
})

describe('the block sits ABOVE the prose (R11)', () => {
  it('puts constraints first and the lens second', () => {
    const out = buildLensPromptBlock(XYZ2_PHRASING)
    // FOUND-AT-ALL FIRST. This read `indexOf('STRUCTURED CONSTRAINTS')` until the heading changed,
    // at which point it returned -1 and the assertion became `-1 < 232` — true for every possible
    // output, including the block emitted AFTER the prose. Review proved it by inverting the order:
    // green. The heading rename converted five `toContain` assertions, which fail loudly, and missed
    // this one `indexOf`, which fails green. A bare index comparison needs a found-at-all assertion
    // or it is not a guard.
    const at = out.indexOf(CONSTRAINTS_HEADING)
    expect(at, 'the block is not in the output at all').toBeGreaterThanOrEqual(0)
    expect(at).toBeLessThan(out.indexOf('## Tone & Style'))
    expect(out).toContain(XYZ2_PHRASING)
  })
})
