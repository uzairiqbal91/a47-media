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
  graphicStoryboardLensPrompt,
  INFOGRAPHIC_QUESTION_COPY_RULE,
  lensPromptWithoutConstraints,
  HOUSE_RESOLVED_CONSTRAINTS,
  NO_LENS_SENTINEL,
  CONSTRAINTS_HEADING,
  CONFIRMED_HEADING,
  type DerivedConstraints,
} from '@/lib/lens/writer-constraints'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { buildContainedBlock } from '@/lib/lens/fidelity-sample'
import { readApprovedLensVersionColumns } from './version-columns-helper'
import { REQUIRED_H2_SECTIONS } from '@/lib/clients/master-lens-validator'
import { WRITER_CONSTRAINT_COLUMNS } from '@/lib/clients/lens-writer-constraints'

/**
 * Wrap a bare `DerivedConstraints` for the renderer, on the UNCONFIRMED branch.
 *
 * Extraction's output can only ever reach the renderer this way — it is a pre-fill and never a
 * resolution (R5) — so handing it to the confirmed branch would be testing a state the system
 * cannot produce. `confirmed()` exists for values a person actually accepted.
 */
const asHouse = (constraints: DerivedConstraints) => ({
  constraints,
  provenance: 'house' as const,
  confirmationCoverage: null,
  confirmedForVersionId: null,
})

/** The shape a version row carrying a confirmation resolves to. */
const confirmed = (constraints: DerivedConstraints) => ({
  constraints,
  provenance: 'confirmed' as const,
  confirmationCoverage: 'complete' as const,
  confirmedForVersionId: 'ffffffff-ffff-ffff-ffff-ffffffffffff',
})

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

describe('the honesty condition — the block claims provenance only when a person supplied it', () => {
  it('makes NO derivation claim, even when extraction matched every field', () => {
    // AE1, and THE scenario that must survive the claim's re-introduction. The heading used to
    // claim the client's own lens whenever extraction had matched anything — and extraction is
    // wrong on 24 of 45 realistic lens lines, five of them inventing a limit the client never
    // stated. A lens whose every field extracts cleanly is precisely the input that used to flip
    // the claim on, so it is the input that proves the key has genuinely moved. It now keys on
    // CONFIRMATION rather than on whether a regex matched.
    const c = deriveConstraintsFromLens(XYZ2_PHRASING)
    expect(c.derivedFields).toHaveLength(4) // extraction did match — and it still must not claim
    const block = renderConstraintsBlock(asHouse(c))
    expect(block).not.toContain('derived from')
    expect(block).toContain('apply to every publication')
  })

  it('makes no derivation claim for a lens that states no limits either', () => {
    const c = deriveConstraintsFromLens('## Tone & Style\n\nWrite with warmth and clarity.')
    expect(c.derivedFields).toEqual([])
    const block = renderConstraintsBlock(asHouse(c))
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

  it('both headings are the MEASURED wording, byte-for-byte', () => {
    // The ONE place this file spells either heading out, and it is deliberate.
    //
    // Every other needle imports CONSTRAINTS_HEADING or CONFIRMED_HEADING, because a re-spelled
    // needle goes stale on a rename: that is how the ordering guard's `indexOf` became `-1 < 232`,
    // and how three `.not.toContain` guards came to hold no matter what was emitted. Deriving them
    // fixes that.
    //
    // But deriving them ALL would mean a rename sails through the whole suite — and both wordings
    // are load-bearing, not cosmetic. They are arm D's and arm E's, and the D → E step is the only
    // heading contrast the spike found significant. So the literals live here, once each. Changing
    // either heading must come to this line and argue with this comment, instead of quietly passing
    // the suite.
    expect(CONSTRAINTS_HEADING).toBe(
      '### HOUSE STYLE CONSTRAINTS (apply to every publication — these are hard limits)',
    )
    expect(CONFIRMED_HEADING).toBe(
      '### STRUCTURED CONSTRAINTS (derived from this lens — these are hard limits)',
    )
  })

  it('the CONFIRMED block is pinned whole too — the claim rides one heading and nothing else', () => {
    // The confirmed twin of the pin above, and it is not optional. One pin leaves the OTHER branch's
    // body free to grow a provenance sentence, and a claim is a claim wherever it sits. Pinning both
    // means the two blocks differ by exactly one line — the heading — which is the whole design.
    const CONFIRMED_BLOCK = [
      CONFIRMED_HEADING,
      '',
      '- max_sentence_words: 12',
      '- max_paragraph_sentences: 2',
      '- rhetorical_questions_in_body: forbidden in body',
      '',
      'Every sentence and paragraph you write must satisfy these before you consider the piece done.',
      '',
      '',
    ].join('\n')

    const values = {
      maxSentenceWords: 12,
      maxParagraphSentences: 2,
      forbidBodyQuestions: true,
      forbidBodyExclamations: false,
      questionExemption: null,
      exclamationExemption: null,
      derivedFields: [],
    }

    const REALISTIC = XYZ2_PHRASING + '\n\n' + 'Write plainly and keep the reader with you. '.repeat(120)
    for (const lens of [XYZ2_PHRASING, 'Write with warmth.', REALISTIC]) {
      expect(buildLensPromptBlock(lens, confirmed(values))).toBe(CONFIRMED_BLOCK + lens)
    }

    // The two blocks differ by the heading LINE and nothing else — asserted by construction rather
    // than by eye, so a body sentence added to either one fails here as well as in its own pin.
    const houseLines = buildLensPromptBlock('x', asHouse(values)).split('\n')
    const confirmedLines = buildLensPromptBlock('x', confirmed(values)).split('\n')
    expect(houseLines.length).toBe(confirmedLines.length)
    expect(houseLines.filter((l, i) => l !== confirmedLines[i])).toEqual([CONSTRAINTS_HEADING])
  })

  it('DOES claim this publication’s lens once a person confirmed the values (AE2)', () => {
    // The other branch. Confirmation is what makes the sentence true, so it is what turns it on —
    // and this is the spike's own open question taken up: a TRUTHFUL "derived from this lens".
    const block = renderConstraintsBlock(
      confirmed({ ...HOUSE_RESOLVED_CONSTRAINTS.constraints, maxSentenceWords: 18 }),
    )
    expect(block).toContain('derived from this lens')
    expect(block).not.toContain('apply to every publication')
    expect(block).toContain('max_sentence_words: 18')
  })

  it('renders confirmed article requirements only with a confirmed version', () => {
    const block = renderConstraintsBlock({
      ...confirmed(HOUSE_RESOLVED_CONSTRAINTS.constraints),
      articleRequirements: {
        maxParagraphWords: 45,
        openingSummary: { enabled: true, bulletCount: 3, maxWordsPerBullet: 35 },
      },
      researchPosture: 'evergreen',
    })

    expect(block).toContain(`## CONFIRMED ARTICLE REQUIREMENTS
- Each prose paragraph is at most 45 words.
- Begin with exactly 3 top-level summary bullets before the first prose paragraph.
- Each opening-summary bullet is at most 35 words.`)
    expect(
      renderConstraintsBlock({
        ...asHouse(HOUSE_RESOLVED_CONSTRAINTS.constraints),
        articleRequirements: {
          maxParagraphWords: 45,
          openingSummary: { enabled: true, bulletCount: 3, maxWordsPerBullet: 35 },
        },
      }),
    ).not.toContain('CONFIRMED ARTICLE REQUIREMENTS')
  })

  it('each branch emits its OWN heading — the two are not interchangeable', () => {
    // Which heading each branch reaches for. The wordings themselves are pinned once, above; this
    // pins the ROUTING, so swapping the two consts in the ternary fails here even though both
    // strings are still byte-correct.
    const headingOf = (block: string) => block.split('\n')[0]
    expect(headingOf(renderConstraintsBlock(asHouse(HOUSE_RESOLVED_CONSTRAINTS.constraints)))).toBe(
      CONSTRAINTS_HEADING,
    )
    expect(
      headingOf(renderConstraintsBlock(confirmed(HOUSE_RESOLVED_CONSTRAINTS.constraints))),
    ).toBe(CONFIRMED_HEADING)
  })

  it('defaults to the house branch when a caller passes no resolution', () => {
    // The safe arm. A new call site that forgets the second argument must make NO claim, not the
    // strongest one available.
    expect(buildLensPromptBlock('Write with warmth.')).toContain('apply to every publication')
    expect(buildLensPromptBlock('Write with warmth.')).not.toContain('derived from this lens')
  })

  it('a confirmed client’s values beat what the prose appears to say', () => {
    const lens = 'Sentences are 6-8 words.'
    const out = buildLensPromptBlock(
      lens,
      confirmed({ ...HOUSE_RESOLVED_CONSTRAINTS.constraints, maxSentenceWords: 12 }),
    )
    expect(out).toContain('max_sentence_words: 12')
    // NOT 8. What a person confirmed wins over what a regex reads, which is the point of confirming.
    expect(out).not.toContain('max_sentence_words: 8')
    expect(out.indexOf(CONFIRMED_HEADING)).toBeGreaterThanOrEqual(0)
    expect(out.indexOf(CONFIRMED_HEADING)).toBeLessThan(out.indexOf(lens))
  })

  it('graphic storyboard prompt includes the confirmed constraints block when one exists', () => {
    const lens = '## Voice\nWrite short sentences. Never ask a question.'
    const resolved = confirmed({
      ...HOUSE_RESOLVED_CONSTRAINTS.constraints,
      forbidBodyQuestions: true,
    })
    const prompt = graphicStoryboardLensPrompt(lens, resolved, true)
    expect(prompt).toContain(CONFIRMED_HEADING)
    expect(prompt).toContain('rhetorical_questions_in_body: forbidden in body')
    expect(prompt).toContain(INFOGRAPHIC_QUESTION_COPY_RULE)
    expect(prompt).toContain(lens)
    expect(prompt.indexOf(CONFIRMED_HEADING)).toBeLessThan(prompt.indexOf(lens))
    expect(prompt.indexOf('rhetorical_questions_in_body')).toBeLessThan(
      prompt.indexOf(INFOGRAPHIC_QUESTION_COPY_RULE),
    )
  })

  it('graphic storyboard prompt does not add the question-copy rule unless questions are forbidden', () => {
    const lens = '## Voice\nWrite short sentences.'
    const resolved = confirmed({
      ...HOUSE_RESOLVED_CONSTRAINTS.constraints,
      forbidBodyQuestions: false,
    })
    const prompt = graphicStoryboardLensPrompt(lens, resolved, true)
    expect(prompt).toContain(CONFIRMED_HEADING)
    expect(prompt).not.toContain(INFOGRAPHIC_QUESTION_COPY_RULE)
  })

  it('graphic storyboard prompt omits the block when constraints are unconfirmed or the seam is not infographic', () => {
    const lens = '## Voice\nWrite short sentences.'
    const confirmedRules = confirmed({
      ...HOUSE_RESOLVED_CONSTRAINTS.constraints,
      forbidBodyQuestions: true,
    })
    expect(graphicStoryboardLensPrompt(lens, confirmedRules, false)).toBe(lens)
    expect(graphicStoryboardLensPrompt(lens, confirmedRules, false)).not.toContain(INFOGRAPHIC_QUESTION_COPY_RULE)
    expect(graphicStoryboardLensPrompt(lens, asHouse(HOUSE_RESOLVED_CONSTRAINTS.constraints), true)).toBe(lens)
    expect(graphicStoryboardLensPrompt(lens, asHouse(HOUSE_RESOLVED_CONSTRAINTS.constraints), true)).not.toContain('CONSTRAINTS')
    expect(graphicStoryboardLensPrompt(lens, asHouse(HOUSE_RESOLVED_CONSTRAINTS.constraints), true)).not.toContain(INFOGRAPHIC_QUESTION_COPY_RULE)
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
    expect(renderConstraintsBlock(asHouse(c))).toContain('rhetorical_questions_in_body: forbidden in body')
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
    const block = renderConstraintsBlock(asHouse(c))
    expect(block).toContain('exclamation_points_in_body: forbidden (allowed only in pull-quotes)')
    expect(block).toContain('rhetorical_questions_in_body: forbidden (allowed only in the closing engagement prompt)')
    expect(block).not.toContain('allowed only in headlines')
  })

  it('states a bare prohibition when the lens names no carve-out', () => {
    const c = deriveConstraintsFromLens('Rhetorical questions never appear in body text.')
    expect(renderConstraintsBlock(asHouse(c))).toContain('rhetorical_questions_in_body: forbidden in body')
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
    // ENG-549 — BOTH files, because the two prose sites moved into the shared spine. Scanning only
    // pipeline.ts would leave the spine's site unchecked, which is the one every chat article now
    // goes through.
    const src = [
      'src/lib/automation/pipeline.ts',
      'src/lib/content/writer-prompt-spine.ts',
    ].map((rel) => readFileSync(join(process.cwd(), rel), 'utf8')).join('\n')

    const sites = src.split('## CREATOR LENS').slice(1)
    // Non-vacuity: an empty split would make the loop below assert nothing at all.
    //
    // SEVEN, not eight, and the drop is the point: the two prose branches used to interpolate the
    // lens each, and now share ONE site in the spine. Six non-prose sites + one shared prose site.
    // A count that stayed at eight after this refactor would mean a site escaped the spine.
    expect(sites.length, 'no ## CREATOR LENS sites found — this guard is asserting nothing').toBe(7)

    for (const [i, site] of sites.entries()) {
      const firstLine = site.split('\n')[1] ?? ''
      expect(
        // The constrained form takes the RESOLVED constraints as a second argument, and the
        // argument NAME is pinned with the helper name. A site passing something else — a freshly
        // derived value, say — is a site that stopped sharing the one resolution KTD4 requires, and
        // must not read as compliant here.
        /\$\{(?:buildLensPromptBlock\(lensMarkdown, writerConstraints\)|lensPromptWithoutConstraints\(lensMarkdown\)|graphicStoryboardLensPrompt\(lensMarkdown, storyboardConstraints, isInfographicStoryboard\))\}/.test(
          firstLine,
        ),
        `CREATOR LENS site ${i + 1} interpolates the lens without choosing a helper: ${firstLine}`,
      ).toBe(true)
    }
  })

  /**
   * A slot is compliant ONLY when the ENTIRE interpolation expression is one helper call.
   *
   * The first version prefix-anchored the check (`^helper\(`), which classified
   * `${lensPromptWithoutConstraints(x) + lensMarkdown}` as compliant — the helper call was real,
   * and the bare lens rode out of the slot BESIDE it. So beyond the prefix, the opening paren's
   * balance may only return to zero at the expression's very last character: any trailing
   * operator, operand, or method chain fails here.
   */
  const isSingleCompliantCall = (expr: string): boolean => {
    const prefix = expr.match(/^(?:buildLensPromptBlock|lensPromptWithoutConstraints|graphicStoryboardLensPrompt)\(/)
    if (!prefix) return false
    let depth = 0
    for (let i = prefix[0].length - 1; i < expr.length; i++) {
      if (expr[i] === '(') depth += 1
      else if (expr[i] === ')') {
        depth -= 1
        if (depth === 0) return i === expr.length - 1
      }
    }
    return false
  }

  /**
   * EVERY template interpolation mentioning the lens, wrapped or not — matching only the bare
   * form counts the wrapped sites as zero and the non-vacuity checks then fire on a scan that
   * was working perfectly.
   */
  const scanForBareLensInterpolations = (src: string) => {
    const offenders: string[] = []
    let interpolations = 0
    for (const m of src.matchAll(/\$\{([^{}]*lensMarkdown[^{}]*)\}/g)) {
      interpolations += 1
      if (!isSingleCompliantCall(m[1].trim())) {
        offenders.push(`\${${m[1].trim()}}`)
      }
    }
    return { interpolations, offenders }
  }

  /** All non-test .ts/.tsx files under `dir`, recursively (route files nest under segment dirs). */
  const walkTsFiles = (dir: string): string[] => {
    const out: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) {
        out.push(...walkTsFiles(full))
        continue
      }
      if (/\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) out.push(full)
    }
    return out
  }

  it('NO file under the scanned prompt roots interpolates the lens bare', () => {
    // The guard used to read one file and split on one heading, so it could not see
    // `angle-selector.ts` (`Creator Lens:`) or `article-selector.ts` (`## Publisher Brand Voice`),
    // both of which interpolated `${lensMarkdown}` bare — and both fed from the very
    // `orchestrator.ts` call site a previous round had just wired. Its docblock claimed "a ninth
    // site added with a raw ${lensMarkdown} fails the suite", which was true only inside
    // pipeline.ts. Scanning by SYMBOL rather than by heading is what makes that claim true.
    //
    // And the scan is ROOTED, not single-directory (U12 · ENG-256, audit D9 / KTD20): the podcast
    // route interpolated `${lensMarkdown}` bare in `src/app/api/podcasts/generate/route.ts` — one
    // directory tree over — for as long as this guard scanned only `src/lib/automation`.
    // ENG-549 — `src/lib/content` joins the roots because the prose branches' lens interpolation
    // moved there with the spine. Without it, two of the sites this guard exists to cover would sit
    // outside every scanned root, and the per-root non-vacuity below is exactly what caught that.
    const roots = ['src/lib/automation', 'src/app/api/podcasts', 'src/lib/content']
    const offenders: string[] = []
    const interpolationsPerRoot = new Map<string, number>()
    for (const root of roots) {
      let interpolations = 0
      const files = walkTsFiles(join(process.cwd(), root))
      expect(files.length, `no files scanned under ${root} — this guard would assert nothing`).toBeGreaterThan(0)
      for (const file of files) {
        const scanned = scanForBareLensInterpolations(readFileSync(file, 'utf8'))
        interpolations += scanned.interpolations
        offenders.push(...scanned.offenders.map((o) => `${file.slice(process.cwd().length + 1)}: ${o}`))
      }
      interpolationsPerRoot.set(root, interpolations)
    }
    // Non-vacuity PER ROOT, not in aggregate — a moved route or renamed variable would otherwise
    // turn one root's coverage into a silent no-op while the other root kept the total green.
    expect(
      interpolationsPerRoot.get('src/lib/automation'),
      'found no lensMarkdown interpolations under src/lib/automation at all',
      // ENG-549: was >8. Two moved to the spine under src/lib/content, asserted separately below.
    ).toBeGreaterThanOrEqual(8)
    expect(
      interpolationsPerRoot.get('src/app/api/podcasts'),
      'the podcast root contributed no lensMarkdown interpolations — the guard no longer covers the route',
    ).toBeGreaterThan(0)
    expect(
      interpolationsPerRoot.get('src/lib/content'),
      'the spine root contributed none — the prose branches\' lens interpolation is no longer covered',
    ).toBeGreaterThan(0)
    expect(offenders).toEqual([])
  })

  it('the detector reds on a bare interpolation (positive control, one fixture per form)', () => {
    // The scan above can only prove the ABSENCE of offenders; nothing in it proves the detector
    // still detects. Three fixtures, one per conjunct of the compliant-form alternation: a bare
    // interpolation must flag, and EACH named helper must clear it — a compound fixture would let
    // a mutation that broke one alternation arm survive behind the other.
    const bare = scanForBareLensInterpolations('const p = `x ${lensMarkdown} y`')
    expect(bare.interpolations).toBe(1)
    expect(bare.offenders).toHaveLength(1)

    const plain = scanForBareLensInterpolations(
      'const p = `x ${lensPromptWithoutConstraints(lensMarkdown)} y`',
    )
    expect(plain.interpolations).toBe(1)
    expect(plain.offenders).toEqual([])

    const constrained = scanForBareLensInterpolations(
      'const p = `x ${buildLensPromptBlock(lensMarkdown, writerConstraints)} y`',
    )
    expect(constrained.interpolations).toBe(1)
    expect(constrained.offenders).toEqual([])

    const graphic = scanForBareLensInterpolations(
      'const p = `x ${graphicStoryboardLensPrompt(lensMarkdown, storyboardConstraints, isInfographicStoryboard)} y`',
    )
    expect(graphic.interpolations).toBe(1)
    expect(graphic.offenders).toEqual([])
  })

  it('a compliant PREFIX does not clear the slot — the whole expression must be the call', () => {
    // The prefix-anchored first version passed both of these: the helper call is genuinely there,
    // and the bare lens rides out of the slot beside it. One fixture per escape shape.
    const trailingOperand = scanForBareLensInterpolations(
      'const p = `x ${lensPromptWithoutConstraints(header) + lensMarkdown} y`',
    )
    expect(trailingOperand.interpolations).toBe(1)
    expect(trailingOperand.offenders).toHaveLength(1)

    const trailingChain = scanForBareLensInterpolations(
      'const p = `x ${lensPromptWithoutConstraints(lensMarkdown).slice(0, 800)} y`',
    )
    expect(trailingChain.interpolations).toBe(1)
    expect(trailingChain.offenders).toHaveLength(1)
  })

  it('only the two PROSE branches plus the infographic storyboard carry the constraints block', () => {
    // The spike scored the free-form text writer branch and nothing else. The angle
    // stage emits a VERBATIM key_quote a word cap would corrupt; the audio stages emit spoken
    // broadcast scripts where a paragraph-sentence cap is a category error.
    //
    // ENG-636 — infographic headlines are the on-image copy, written once at storyboard time.
    // That seam uses `graphicStoryboardLensPrompt`, which prepends the confirmed block and
    // leaves enforcement off. Carousel and the other storyboards stay unconstrained.
    //
    // ENG-549 — the two prose sites now reach the block through `buildWriterPromptSpine` instead of
    // interpolating it themselves, so the count moved rather than changed. The invariant is
    // STRONGER for it: the block is built in exactly ONE place, so "how many sites carry it" is the
    // number of spine callers and cannot drift from what the block actually contains.
    const src = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')
    const spine = readFileSync(join(process.cwd(), 'src/lib/content/writer-prompt-spine.ts'), 'utf8')

    // Nothing in the pipeline may interpolate the constrained block directly any more — that is the
    // route by which a third prose site would appear without going through the spine.
    const inlined = src.match(/\$\{buildLensPromptBlock\(lensMarkdown, writerConstraints\)\}/g) ?? []
    expect(inlined).toHaveLength(0)

    const prose = src.match(/buildWriterPromptSpine\(\{/g) ?? []
    expect(prose, 'exactly two prose writer sites').toHaveLength(2)

    const plain = src.match(/\$\{lensPromptWithoutConstraints\(lensMarkdown\)\}/g) ?? []
    expect(plain, 'five non-prose sites stay unconstrained').toHaveLength(5)

    const graphic = src.match(
      /\$\{graphicStoryboardLensPrompt\(lensMarkdown, storyboardConstraints, isInfographicStoryboard\)\}/g,
    ) ?? []
    expect(graphic, 'one infographic-gated storyboard site').toHaveLength(1)
    expect(src).toMatch(/isInfographicStoryboard\s*=/)
    expect(src).toMatch(/storyboardModality === 'image'/)
    expect(src).toContain("format.spec_name === 'Infographic'")

    const builtOnce = spine.match(/buildLensPromptBlock\(lensMarkdown, writerConstraints\)/g) ?? []
    expect(builtOnce, 'the spine builds the block exactly once').toHaveLength(1)
  })

  it('graphic-storyboard filter does not receive lensConstraints', () => {
    const src = readFileSync(join(process.cwd(), 'src/lib/automation/pipeline.ts'), 'utf8')
    const seamAt = src.indexOf("seam: 'graphic-storyboard'")
    expect(seamAt, 'graphic-storyboard seam missing').toBeGreaterThan(-1)
    const region = src.slice(seamAt, seamAt + 900)
    expect(region).not.toContain('lensConstraints')
  })
})

describe('the confirmed columns travel with the row the caller already loads (U5, structural)', () => {
  /**
   * Every `lens_versions` select that feeds a consumer must name all seven columns.
   *
   * `resolveWriterConstraints` throws at runtime on a row missing them — a narrowed select would
   * otherwise make every client silently resolve to house defaults, replacing a confirmed
   * publication's limits with ours and saying nothing. This is that guarantee one step earlier,
   * where it costs a red test rather than a failed generation.
   *
   * It also stands in for the composition the type system refused: `supabase-js` parses select
   * strings at the type level, so an interpolated column list degrades every row to
   * `GenericStringError`. The lists are hand-written by necessity, and bound here by choice.
   */
  const readSrc = (file: string) => readFileSync(join(process.cwd(), file), 'utf8')

  /** A PostgREST column list as whole names, so no assertion can be satisfied by a substring. */
  const selectTokens = (list: string) =>
    list
      .split(',')
      .map((c) => c.trim())
      .filter(Boolean)

  /**
   * Every name `resolveWriterConstraints` requires to be present on the row.
   *
   * `id` and `version_number` are not in `WRITER_CONSTRAINT_COLUMNS` — they ride along in the select
   * strings — but the resolver's presence loop THROWS on either, and the onboarding page calls it
   * unguarded, so dropping one crashes a page render rather than degrading. Derived from the
   * constant rather than restated, so a column added there is required here too.
   */
  const REQUIRED_VERSION_COLUMNS = ['id', 'version_number', ...WRITER_CONSTRAINT_COLUMNS]

  it('pipeline.ts names every column in all three run selects', () => {
    const src = readSrc('src/lib/automation/pipeline.ts')
    const selects = src.split('lens_versions!runs_lens_version_id_fkey (').slice(1)
    // Non-vacuity: three is the count U5 widened. Merging or adding one is a deliberate act that
    // should land here, not slip past a loop that iterates nothing.
    expect(selects.length, 'expected three run selects joining lens_versions').toBe(3)

    for (const [i, blockSrc] of selects.entries()) {
      // TOKENS, not a substring. `expect(columns).toContain('id')` is satisfied by the `id` inside
      // `writer_forbid_body_questions` — so the `id` pin passed with `id` deleted from the select,
      // which is the whole failure this test exists to catch. Everything up to the nested
      // `lenses!…(` join is the top-level column list; split it on commas and compare whole names.
      const columns = selectTokens(blockSrc.split(')')[0].split('lenses!')[0])
      for (const column of REQUIRED_VERSION_COLUMNS) {
        expect(columns, `run select ${i + 1} does not name ${column}`).toContain(column)
      }
    }
  })

  it('approved-lens.ts names every column in its shared list', () => {
    // Same whole-name comparison, and the same two riders: the onboarding page feeds THIS row to
    // `resolveWriterConstraints`, which THROWS on a missing `id` or `version_number` rather than
    // degrading — so dropping either would crash the page render. The extraction is the SHARED
    // helper (also used by fidelity-sample.test.ts) so the two suites cannot drift apart.
    const columns = readApprovedLensVersionColumns()
    for (const column of REQUIRED_VERSION_COLUMNS) {
      expect(columns, `VERSION_COLUMNS does not name ${column}`).toContain(column)
    }
  })

  it('resolves ONCE per artifact, not once per prompt or once per field', () => {
    // Two prompt branches read `writerConstraints` and only one runs per artifact, so a resolution
    // moved down beside either call site would still look correct — and would become a second
    // resolution the moment a third branch appeared. One call, at the top, from the row in hand.
    // TWO stages resolve, each once, each from the row it already loaded: the writer
    // (`generateContentForRun`) and the storyboard (`generateStoryboardForRun`, which needs the
    // target article length). Both are named top-of-function bindings, so the count and the
    // spellings together still forbid a resolution moved down beside a prompt branch.
    const src = readSrc('src/lib/automation/pipeline.ts')
    expect(src.match(/resolveWriterConstraints\(/g) ?? []).toHaveLength(2)
    expect(src).toContain('const writerConstraints = resolveWriterConstraints(lensVersion)')
    expect(src).toContain('const storyboardConstraints = resolveWriterConstraints(lensVersion)')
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
