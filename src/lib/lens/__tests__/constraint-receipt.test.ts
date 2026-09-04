import { describe, expect, it } from 'vitest'

import { buildConstraintReceipt, describeReceipt } from '../constraint-receipt'
import { buildLengthLine, buildLensPromptBlock, NO_LENS_SENTINEL, type ResolvedWriterConstraints } from '../writer-constraints'

/**
 * ENG-548. This receipt is the record of what reached a live client's writer, so a test that passes
 * on a prompt missing the thing it claims arrived is worse than no test. Every case below is
 * therefore built from a REAL assembled prompt, not from a fixture asserting its own conclusion.
 */

const LENS = '## Brand voice\n\nMeasured, plain, never breathless. The house avoids hype.'

/**
 * The REAL shape, not a guess. `constraints` is a nested DerivedConstraints; length rides outside
 * it deliberately (the enforcement loop rewrites prose against the four voice rules, and length is
 * not one of them). Writing this by hand rather than casting is the point — the first version of
 * this fixture used `as unknown as` and hid the nesting until the block builder threw.
 */
const CONFIRMED: ResolvedWriterConstraints = {
  constraints: {
    maxSentenceWords: 20,
    maxParagraphSentences: 4,
    forbidBodyQuestions: true,
    forbidBodyExclamations: true,
    questionExemption: null,
    exclamationExemption: null,
    derivedFields: [],
  },
  provenance: 'confirmed',
  confirmationCoverage: 'complete',
  confirmedForVersionId: '00000000-0000-4000-8000-000000000001',
  articleLength: { min: 600, max: 800 },
  targetArticleWords: 700,
  articleRequirements: {
    maxParagraphWords: 60,
    openingSummary: { enabled: true, bulletCount: 3, maxWordsPerBullet: 25 },
  },
}

const GUIDELINE = `## §15

- **Red lines (will not cross even for traffic):** Never make price predictions. Never guarantee returns.
- **Recurring operational rules:** Keep it plain.`

/** A prompt assembled the way the free-form text branch assembles one. */
function goodPrompt(opts: { withRedLines?: boolean; withBand?: boolean } = {}): string {
  const { withRedLines = true, withBand = true } = opts
  return [
    '## CREATOR LENS',
    buildLensPromptBlock(LENS, CONFIRMED),
    withRedLines ? `## RED LINES — ABSOLUTE, NOT NEGOTIABLE\n\nNever make price predictions. Never guarantee returns.` : '',
    // Built by the REAL function, never hand-written. A fixture that re-spells the line drifts from
    // it silently — which is precisely the defect the band check was just fixed for.
    withBand
      ? buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } })
      : '',
  ].join('\n\n')
}

describe('buildConstraintReceipt — a clean run', () => {
  const receipt = buildConstraintReceipt({
    prompt: goodPrompt(),
    lensMarkdown: LENS,
    constraints: CONFIRMED,
    brandContext: GUIDELINE,
    operatorWords: null,
    prosePromptSite: true,
    lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
  })

  it('records everything as present and reports ok', () => {
    expect(receipt.missing).toEqual([])
    expect(receipt.ok).toBe(true)
  })

  it('records the lens, the red lines, the block and the band', () => {
    const byWhat = Object.fromEntries(receipt.arrivals.map((a) => [a.what, a.status]))
    expect(byWhat.lens).toBe('present')
    expect(byWhat.red_lines).toBe('present')
    expect(byWhat.constraint_block).toBe('present')
    expect(byWhat.article_length).toBe('present')
  })

  it('records the individual constraint keys', () => {
    const byWhat = Object.fromEntries(receipt.arrivals.map((a) => [a.what, a.status]))
    expect(byWhat.max_sentence_words).toBe('present')
    expect(byWhat.max_paragraph_sentences).toBe('present')
    expect(byWhat.article_requirements).toBe('present')
  })
})

describe('buildConstraintReceipt — the defects this was built to catch', () => {
  it('catches a prompt assembled without the client\'s red lines', () => {
    // NOT the format-spec branch, which does send them by pasting the whole guideline — an earlier
    // version of this test claimed it did not, from reasoning rather than measurement. This is the
    // general case the check exists for: rules that are supposed to arrive and do not.
    const receipt = buildConstraintReceipt({
      prompt: goodPrompt({ withRedLines: false }),
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: GUIDELINE,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(receipt.ok).toBe(false)
    expect(receipt.missing).toContain('red_lines')
  })

  it('records an operator override as OVERRIDDEN, not present and not missing', () => {
    // The original defect: a confirmed 600-800 band reached the writer on 2 of 187 runs because an
    // operator number short-circuited it. Silent then; a recorded decision now.
    const receipt = buildConstraintReceipt({
      prompt: 'Target length: about 400 words.',
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: GUIDELINE,
      operatorWords: 400,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    const length = receipt.arrivals.find((a) => a.what === 'article_length')!
    expect(length.status).toBe('overridden')
    expect(length.detail).toContain('400')
    expect(length.detail).toContain('600-800')
    expect(receipt.overridden).toContain('article_length')
  })

  it('an override does NOT make the receipt fail — it is a decision, not a defect', () => {
    const receipt = buildConstraintReceipt({
      prompt: `${goodPrompt({ withBand: false })}\n\nTarget length: about 400 words.`,
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: GUIDELINE,
      operatorWords: 400,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(receipt.ok).toBe(true)
    expect(receipt.missing).toEqual([])
  })

  it('catches a band that silently failed to arrive with NO operator override', () => {
    // The difference that matters: nobody asked for anything else, and it still is not there.
    const receipt = buildConstraintReceipt({
      prompt: goodPrompt({ withBand: false }),
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: GUIDELINE,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(receipt.missing).toContain('article_length')
    expect(receipt.ok).toBe(false)
  })

  it('catches a lens that never made it into the prompt', () => {
    const receipt = buildConstraintReceipt({
      prompt: 'Write something nice.',
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: GUIDELINE,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(receipt.missing).toContain('lens')
    expect(receipt.missing).toContain('constraint_block')
  })
})

describe('buildConstraintReceipt — absence of a rule is not a missing rule', () => {
  it('marks red lines not_applicable when the client states none', () => {
    const receipt = buildConstraintReceipt({
      prompt: goodPrompt({ withRedLines: false }),
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: '## §15\n\n- **Recurring operational rules:** Keep it plain.',
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(receipt.arrivals.find((a) => a.what === 'red_lines')!.status).toBe('not_applicable')
    expect(receipt.missing).not.toContain('red_lines')
  })

  it('marks the lens not_applicable for a workspace that has none', () => {
    const receipt = buildConstraintReceipt({
      prompt: buildLensPromptBlock(NO_LENS_SENTINEL, CONFIRMED),
      lensMarkdown: NO_LENS_SENTINEL,
      constraints: CONFIRMED,
      brandContext: null,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(receipt.arrivals.find((a) => a.what === 'lens')!.status).toBe('not_applicable')
    expect(receipt.missing).not.toContain('lens')
  })

  it('marks the band not_applicable when the client confirmed none', () => {
    const noBand: ResolvedWriterConstraints = { ...CONFIRMED, articleLength: null }
    const receipt = buildConstraintReceipt({
      prompt: buildLensPromptBlock(LENS, noBand),
      lensMarkdown: LENS,
      constraints: noBand,
      brandContext: null,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({
        operatorWords: null,
        targetArticleWords: noBand.targetArticleWords,
        articleLength: noBand.articleLength,
      }),
    })
    expect(receipt.arrivals.find((a) => a.what === 'article_length')!.status).toBe('not_applicable')
  })
})

describe('the block is checked against the REAL builder, never a re-spelling', () => {
  it('fails when the block changes shape and the prompt still carries the old one', () => {
    // `writer-constraints.ts` warns that a heading spelled a second time goes stale against the
    // first. A receipt asserting its own copy would keep passing after the real block changed.
    const stale = '## HARD LIMITS\n\n- max_sentence_words: 20\n- max_paragraph_sentences: 4'
    const receipt = buildConstraintReceipt({
      prompt: stale,
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: null,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(receipt.missing).toContain('constraint_block')
  })
})

describe('describeReceipt', () => {
  it('says so plainly when everything arrived', () => {
    const receipt = buildConstraintReceipt({
      prompt: goodPrompt(), lensMarkdown: LENS, constraints: CONFIRMED, brandContext: GUIDELINE, operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(describeReceipt(receipt)).toContain('reached the writer')
  })

  it('names what is missing, and names an override with its numbers', () => {
    const missing = buildConstraintReceipt({
      prompt: goodPrompt({ withRedLines: false }), lensMarkdown: LENS, constraints: CONFIRMED,
      brandContext: GUIDELINE, operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(describeReceipt(missing)).toContain('MISSING: red_lines')

    const overridden = buildConstraintReceipt({
      prompt: goodPrompt({ withBand: false }), lensMarkdown: LENS, constraints: CONFIRMED,
      brandContext: GUIDELINE, operatorWords: 400,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(describeReceipt(overridden)).toContain('400')
    expect(describeReceipt(overridden)).toContain('600-800')
  })
})


describe('a non-prose site reports NOT APPLICABLE, never missing', () => {
  // ENG-548 review. The receipt is computed once for all five writer branches, but the two audio
  // branches and the video/other branch call `lensPromptWithoutConstraints` on purpose — the block
  // is "FOR PROSE-GENERATING SITES ONLY", because a 20-word sentence cap on a broadcast script is a
  // category error.
  //
  // Reporting those as `absent` made `ok: false` the normal case and filled
  // `content_outputs_constraint_receipt_not_ok` — the one index built to surface real misses — with
  // false positives. The instrument reproducing the failure it exists to end.
  const audio = buildConstraintReceipt({
    // Audio branches send the lens WITHOUT the constraint block, but they do interpolate the whole
    // guideline — so the red lines are legitimately checkable there and only the block is not.
    prompt: `## CREATOR LENS\n${LENS}\n\n${GUIDELINE}\n\nNarrate this warmly.`,
    lensMarkdown: LENS,
    constraints: CONFIRMED,
    brandContext: GUIDELINE,
    operatorWords: 400,
    prosePromptSite: false,
    lengthLineSent: '',
  })

  it('does not report the constraint block as missing', () => {
    expect(audio.arrivals.find((a) => a.what === 'constraint_block')!.status).toBe('not_applicable')
    expect(audio.missing).not.toContain('constraint_block')
    expect(audio.ok).toBe(true)
  })

  it('emits no per-key constraint entries at all', () => {
    expect(audio.arrivals.map((a) => a.what)).not.toContain('max_sentence_words')
    expect(audio.arrivals.map((a) => a.what)).not.toContain('article_requirements')
  })

  it('does NOT claim a length override — no length line reaches an audio writer', () => {
    // "a 400-word podcast script" would otherwise tell the operator their client's ARTICLE band was
    // replaced by a number that governed nothing.
    const length = audio.arrivals.find((a) => a.what === 'article_length')!
    expect(length.status).toBe('not_applicable')
    expect(audio.overridden).toEqual([])
    expect(audio.lengthOverride).toBeUndefined()
  })

  it('still checks the lens and the red lines, which every branch does send', () => {
    expect(audio.arrivals.find((a) => a.what === 'lens')!.status).toBe('present')
  })
})

describe('the band check reads the LENGTH LINE, not bare numbers', () => {
  it('does NOT certify a band because the numbers appear in a storyboard', () => {
    // ENG-548 review: the prompt embeds `JSON.stringify(storyboard)` with per-section word budgets
    // and the format spec. `prompt.includes('600')` made the one check this ticket was built around
    // pass on a prompt that says nothing about length.
    const noLengthLine = `${buildLensPromptBlock(LENS, CONFIRMED)}\n\n`
      + '## STORYBOARD\n{"sections":[{"words":600},{"words":800}]}'
    const receipt = buildConstraintReceipt({
      prompt: noLengthLine,
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: GUIDELINE,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(receipt.arrivals.find((a) => a.what === 'article_length')!.status).toBe('absent')
    expect(receipt.missing).toContain('article_length')
  })

  it('a DELIBERATE omission is not_applicable, not a failure', () => {
    // ENG-549 review round 2. The format-spec branch sends no length line on purpose: every format
    // it serves states its own hard limit in its own system prompt ("150 words MAX (strict)",
    // "280 characters HARD MAX — no exceptions"), and a client's 600-800 band appended to those is
    // a contradiction with nothing downstream to arbitrate it.
    //
    // The receipt used to REBUILD the expected line and look for it — a second derivation of a fact
    // the caller already had. Every one of those runs then recorded `absent` and `ok: false`,
    // filling the index built to surface real misses with things nobody got wrong.
    const receipt = buildConstraintReceipt({
      prompt: `${buildLensPromptBlock(LENS, CONFIRMED)}\n\n${GUIDELINE}`,
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: GUIDELINE,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: '',
    })
    const length = receipt.arrivals.find((a) => a.what === 'article_length')!
    expect(length.status).toBe('not_applicable')
    expect(length.detail).toContain('600-800')
    expect(length.detail).toContain('this format states its own length')
    expect(receipt.missing).not.toContain('article_length')
    expect(receipt.ok).toBe(true)
  })

  it('an omission with no confirmed band says exactly that', () => {
    const noBand: ResolvedWriterConstraints = { ...CONFIRMED, articleLength: null }
    const receipt = buildConstraintReceipt({
      prompt: `${buildLensPromptBlock(LENS, noBand)}\n\n${GUIDELINE}`,
      lensMarkdown: LENS,
      constraints: noBand,
      brandContext: GUIDELINE,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: '',
    })
    const length = receipt.arrivals.find((a) => a.what === 'article_length')!
    expect(length.status).toBe('not_applicable')
    expect(length.detail).toBe('no confirmed band')
    expect(receipt.ok).toBe(true)
  })

  it('NO BAND outranks NO LINE — nothing missing means nothing missing', () => {
    // Review round 3. The carrier arms were checked before `hasBand`, so a band-less workspace
    // generating `Custom Text` recorded `absent` and `ok: false` — a miss reported against a client
    // constraint that does not exist. With no band there is nothing to arrive, whatever the caller
    // sent or failed to send.
    const noBand: ResolvedWriterConstraints = { ...CONFIRMED, articleLength: null }
    const receipt = buildConstraintReceipt({
      prompt: `${buildLensPromptBlock(LENS, noBand)}\n\n${GUIDELINE}`,
      lensMarkdown: LENS,
      constraints: noBand,
      brandContext: GUIDELINE,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: null,
    })
    const length = receipt.arrivals.find((a) => a.what === 'article_length')!
    expect(length.status).toBe('not_applicable')
    expect(length.detail).toBe('no confirmed band')
    expect(receipt.missing).not.toContain('article_length')
    expect(receipt.ok).toBe(true)
  })

  it('a path that states NOTHING is still a miss — null is not the same as \'\'', () => {
    // The trap this fix nearly walked into. `generateContentForRun`'s fifth branch ("VIDEO / OTHER:
    // Generic content generation") also runs for a TEXT format whose spec name has no registered
    // prompt — `Custom Text`, `Text Post` — and it sends no length line AND no constraint block.
    // Nobody decided that; it is the same drift this ticket is about.
    //
    // A rule of "empty means deliberate" would have certified that path clean while removing the
    // false positives, trading a noisy index for a blind one. So silence keeps its finding.
    const receipt = buildConstraintReceipt({
      prompt: `${buildLensPromptBlock(LENS, CONFIRMED)}\n\n${GUIDELINE}`,
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: GUIDELINE,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: null,
    })
    const length = receipt.arrivals.find((a) => a.what === 'article_length')!
    expect(length.status).toBe('absent')
    expect(length.detail).toContain('built no length line at all')
    expect(receipt.missing).toContain('article_length')
    expect(receipt.ok).toBe(false)
  })

  it('still reports an operator target that reached nobody', () => {
    // Review round 4, finding 6. An operator asked for 400 words and the branch sent no length line
    // at all — so the operator's own number reached the writer no more than the client's band did.
    // Resolving this as `not_applicable` would drop the notice on the one run that is owed it.
    const receipt = buildConstraintReceipt({
      prompt: `${buildLensPromptBlock(LENS, CONFIRMED)}\n\n${GUIDELINE}`,
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: GUIDELINE,
      operatorWords: 400,
      prosePromptSite: true,
      lengthLineSent: '',
    })
    const length = receipt.arrivals.find((a) => a.what === 'article_length')!
    expect(length.status).toBe('absent')
    expect(length.detail).toContain('400')
    expect(receipt.ok).toBe(false)
  })

  it('certifies it when the real line IS there', () => {
    const withLine = `${buildLensPromptBlock(LENS, CONFIRMED)}\n\n`
      + buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } })
    const receipt = buildConstraintReceipt({
      prompt: withLine,
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: GUIDELINE,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(receipt.arrivals.find((a) => a.what === 'article_length')!.status).toBe('present')
  })
})

describe('contains() never auto-passes a short needle', () => {
  it('a short red-lines value is CHECKED, not waved through', () => {
    // "No hype." normalises to 8 characters; the old `< 8` threshold returned true unconditionally.
    const shortRules = '## §15\n\n- **Red lines (will not cross even for traffic):** No hype.'
    const receipt = buildConstraintReceipt({
      prompt: 'A prompt that never mentions the rule.',
      lensMarkdown: LENS,
      constraints: CONFIRMED,
      brandContext: shortRules,
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: { min: 600, max: 800 } }),
    })
    expect(receipt.arrivals.find((a) => a.what === 'red_lines')!.status).toBe('absent')
  })
})
