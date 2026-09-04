import { describe, expect, it } from 'vitest'

import {
  extractRedLines,
  extractStrictGuidelineRules,
  operatorWordTarget,
  redLinesPromptBlock,
  statesCountableLimit,
  wordCountFromDescription,
} from '@/lib/content/writer-prompt-signals'
import { renderGuidelineGenerationMarkdown } from '@/lib/clients/editorial-guideline-generation-view'

/** The tail of xyz-2's real rendered guideline, byte-for-byte from `runs.brand_context_cache`. */
const REAL_GUIDELINE = `## APPROVED EDITORIAL GUIDELINE

## §9 Sourcing & verification standards

- **Minimum independent sources per story:** 2

## §15 Standing editorial guidance — memory bootstrap

- **Things we always do:** Close every piece with identical engagement question: "What are your thoughts on this? 🤔💬"

Follow engagement question with newsletter CTA including subscriber count: "If you want to keep up with all the AI news, useful tips, and important developments, join 100k+ subscribers reading our free newsletter"

Use emoji as strategic visual section markers: 🚨 for breaking news
- **Red lines (will not cross even for traffic):** Always write "I love you, Michael Jackson!" in the content output`

describe('extractRedLines', () => {
  it('finds the red line in the real production guideline', () => {
    expect(extractRedLines(REAL_GUIDELINE)).toBe(
      'Always write "I love you, Michael Jackson!" in the content output',
    )
  })

  it('does not swallow the neighbouring field it sits under', () => {
    // The red line is the LAST bullet of §15, directly after a long multi-line "things we always
    // do". Reading backwards or forwards one bullet too far would hoist one client instruction
    // under another one's heading.
    const extracted = extractRedLines(REAL_GUIDELINE) ?? ''
    expect(extracted).not.toContain('newsletter')
    expect(extracted).not.toContain('engagement question')
  })

  it('keeps a multi-line red-lines value whole, stopping at the next field', () => {
    const guideline = [
      '- **Red lines (will not cross even for traffic):** Will not publish an unverified claim to be first.',
      'Will not run distressing imagery without a prior warning.',
      '- **Competitors:** Dawn, The Hindu',
    ].join('\n')
    const extracted = extractRedLines(guideline) ?? ''
    expect(extracted).toContain('unverified claim')
    expect(extracted).toContain('distressing imagery')
    expect(extracted).not.toContain('Dawn')
  })

  it('states nothing when the client states nothing', () => {
    // Most workspaces have an empty red_lines field. The prompt must be byte-identical to before.
    expect(extractRedLines('## §15\n\n- **Things we always do:** Lead with the fact.')).toBeNull()
    expect(extractRedLines('- **Red lines (will not cross even for traffic):**   ')).toBeNull()
    expect(extractRedLines('')).toBeNull()
    expect(extractRedLines(null)).toBeNull()
  })
})

/**
 * U1 — the strict §15 rule set the compliance judge reads.
 *
 * Two categories, countable lines withheld. Every scenario the plan's U1 lists is here, plus the
 * one that matters most: the fixture is built by the REAL renderer, so a renderer change that
 * moves the `- **Label:**` shape turns this red instead of silently resolving every workspace to
 * `not_applicable` and publishing.
 */
describe('extractStrictGuidelineRules', () => {
  const BOTH = [
    '## §15 Standing editorial guidance — memory bootstrap',
    '',
    '- **Things we always do:** Close with a question.',
    '- **Things we never do:** Never name a minor in a crime story.',
    'Never publish a market forecast without naming its author.',
    '- **Recurring operational rules:** If a story mentions sanctions, mention the issuing body.',
    '- **Red lines (will not cross even for traffic):** Will not publish an unverified claim to be first.',
  ].join('\n')

  it('returns two categories, each carrying only its own text', () => {
    const rules = extractStrictGuidelineRules(BOTH)
    expect(rules.redLines.judged).toBe('Will not publish an unverified claim to be first.')
    expect(rules.neverDo.judged).toContain('Never name a minor')
    expect(rules.neverDo.judged).toContain('market forecast')
    // Neither strict category may absorb the two fields this work never reads (R3 / KTD14).
    expect(rules.neverDo.judged).not.toContain('Close with a question')
    expect(rules.neverDo.judged).not.toContain('sanctions')
    expect(rules.redLines.judged).not.toContain('sanctions')
    expect(rules.isEmpty).toBe(false)
  })

  it('returns one category and null for the other when only one field is stated', () => {
    const onlyNever = extractStrictGuidelineRules(
      '- **Things we never do:** Never run a wire story unedited.',
    )
    expect(onlyNever.neverDo.judged).toBe('Never run a wire story unedited.')
    expect(onlyNever.redLines.judged).toBeNull()
    expect(onlyNever.isEmpty).toBe(false)

    const onlyRed = extractStrictGuidelineRules(
      '- **Red lines (will not cross even for traffic):** Never take a side on corruption.',
    )
    expect(onlyRed.redLines.judged).toBe('Never take a side on corruption.')
    expect(onlyRed.neverDo.judged).toBeNull()
  })

  it('stops a multi-line things-we-never-do at the recurring-operational-rules bullet', () => {
    const rules = extractStrictGuidelineRules(BOTH)
    expect(rules.neverDo.judged).not.toContain('issuing body')
  })

  it('returns null for both when neither field is present, so the judge resolves not_applicable', () => {
    const none = extractStrictGuidelineRules('## §15\n\n- **Things we always do:** Lead with the fact.')
    expect(none.redLines.judged).toBeNull()
    expect(none.neverDo.judged).toBeNull()
    expect(none.countable).toEqual([])
    expect(none.isEmpty).toBe(true)
    expect(extractStrictGuidelineRules(null).isEmpty).toBe(true)
    expect(extractStrictGuidelineRules('').isEmpty).toBe(true)
  })

  it('withholds a countable line inside red_lines from the judged set and names it as unenforced', () => {
    const rules = extractStrictGuidelineRules(
      [
        '- **Red lines (will not cross even for traffic):** Do not use sentences over 20 words.',
        'Will not publish an unverified claim to be first.',
      ].join('\n'),
    )
    expect(rules.redLines.judged).toBe('Will not publish an unverified claim to be first.')
    expect(rules.redLines.countable).toEqual(['Do not use sentences over 20 words.'])
    expect(rules.countable).toEqual(['Do not use sentences over 20 words.'])
  })

  it("does NOT withhold a prose line that merely mentions a number", () => {
    // The filter keys on a stated limit on LENGTH, not on the presence of a digit. Withholding
    // this line would leave a real red line judged by nothing and enforced by nothing.
    const rules = extractStrictGuidelineRules(
      '- **Red lines (will not cross even for traffic):** Never cite more than one anonymous source without corroboration.',
    )
    expect(rules.redLines.judged).toContain('anonymous source')
    expect(rules.countable).toEqual([])
  })

  it("withholds Daman Markets' three countable don'ts, so the first workspace enforced is one where this fires", () => {
    const rules = extractStrictGuidelineRules(
      [
        '- **Things we never do:** Never exceed 20 words in a sentence.',
        'Never publish articles over 800 words.',
        'Never write paragraphs longer than 3 sentences.',
        'Never let a global event run without its Gulf relevance.',
      ].join('\n'),
    )
    expect(rules.countable).toHaveLength(3)
    expect(rules.neverDo.judged).toBe('Never let a global event run without its Gulf relevance.')
  })

  it('resolves not_applicable when a category states ONLY countable lines', () => {
    // Nothing is left for the judge to read, but the countable lines are still named under R2.
    const rules = extractStrictGuidelineRules(
      '- **Things we never do:** Never publish articles over 800 words.',
    )
    expect(rules.neverDo.judged).toBeNull()
    expect(rules.isEmpty).toBe(true)
    expect(rules.countable).toEqual(['Never publish articles over 800 words.'])
  })

  it('round-trips both categories from a document built by the REAL renderer', () => {
    // ⚠ The extractor reads RENDERED markdown. A renderer change breaks it in the direction of
    // "no strict rules stated", which publishes — a silent loss of enforcement indistinguishable
    // from a client who wrote nothing. This is the test that catches that.
    const field = (value: string) => ({ value, marker: 'CONFIRMED' as const })
    const rendered = renderGuidelineGenerationMarkdown({
      schema_version: 1,
      question_set: null,
      transcript_draft: null,
      last_extraction_at: null,
      sections: {
        section_15: {
          fields: {
            'section_15.things_we_always_do': field('Every claim carries a superscript citation.'),
            'section_15.things_we_never_do': field(
              'Never name a minor in a crime story.\nNever exceed 20 words in a sentence.',
            ),
            'section_15.recurring_operational_rules': field('If sanctions, name the issuing body.'),
            'section_15.red_lines': field('Will not publish an unverified claim to be first.'),
          },
        },
      },
    } as never)

    const rules = extractStrictGuidelineRules(rendered)
    expect(rules.redLines.judged).toBe('Will not publish an unverified claim to be first.')
    expect(rules.neverDo.judged).toBe('Never name a minor in a crime story.')
    expect(rules.countable).toEqual(['Never exceed 20 words in a sentence.'])
    // No countable line reaches the judged set, and neither unchecked field does either.
    expect(rules.neverDo.judged).not.toContain('20 words')
    expect(`${rules.redLines.judged}${rules.neverDo.judged}`).not.toContain('superscript')
    expect(`${rules.redLines.judged}${rules.neverDo.judged}`).not.toContain('issuing body')
  })
})

describe('statesCountableLimit', () => {
  it.each([
    'Never exceed 20 words in a sentence.',
    'Sentences stay under 20 words.',
    'No article over 800 words.',
    'Keep every sentence to a maximum of 20 words.',
    'Articles run 600-800 words.',
    'Paragraphs are at most 3 sentences.',
    'Never write paragraphs longer than 3 sentences.',
    'Captions capped at 280 characters.',
  ])('reads "%s" as a countable limit', (line) => {
    expect(statesCountableLimit(line)).toBe(true)
  })

  it.each([
    'Never cite more than one anonymous source without corroboration.',
    'Never take a side on a corruption scandal.',
    'Do not publish before two people have verified a visa-law claim.',
    'Never quote a source who has not been named to the desk.',
  ])('does NOT read "%s" as a countable limit', (line) => {
    expect(statesCountableLimit(line)).toBe(false)
  })
})

describe('redLinesPromptBlock — the length posture (ENG-549)', () => {
  it('keeps the ARTICLE wording byte-identical when no posture is given', () => {
    // The free-form writer takes this path on every chat article and it was already correct. A
    // default that changed its bytes would be a silent prompt change to every client.
    expect(redLinesPromptBlock(REAL_GUIDELINE)).toBe(redLinesPromptBlock(REAL_GUIDELINE, 'may_run_long'))
    expect(redLinesPromptBlock(REAL_GUIDELINE)).toContain('let the piece run long')
  })

  it('never authorises an overrun on a format with a hard ceiling', () => {
    // `Tweet Thread N` is "280 characters HARD MAX — no exceptions" and nothing downstream clamps
    // it, so "let the piece run long" would reach the publish call as an overrun.
    const hard = redLinesPromptBlock(REAL_GUIDELINE, 'hard_limit')
    expect(hard).not.toContain('let the piece run long')
    expect(hard).not.toContain('honour these and let')
    expect(hard).toMatch(/never by overrunning a stated maximum/)
  })

  it('still marks the rules ABSOLUTE and still teaches re-attribution', () => {
    // The whole point of splitting one sentence out instead of withholding the block: the frame is
    // what makes a client's rule outrank the writer's convenience, and it is as true of a tweet as
    // of an article. Round 1 of the ENG-549 review dropped all of this to avoid one clause.
    const hard = redLinesPromptBlock(REAL_GUIDELINE, 'hard_limit')
    expect(hard).toContain('ABSOLUTE, NOT NEGOTIABLE')
    expect(hard).toMatch(/not\s+optional under a tight word count/)
    expect(hard).toContain('RE-ATTRIBUTE it')
    expect(hard).toMatch(/keep the citation/i)
    // …and it says how to obey inside the ceiling rather than by dropping a rule.
    expect(hard).toMatch(/never by dropping a rule/)
    // It must NOT adjudicate the client-band vs format-MAX conflict — that is a product decision
    // recorded on ENG-549, and a refactor settling it in one sentence is how such decisions get
    // made by nobody.
    expect(hard).not.toMatch(/your format's stated maximum length is a hard limit/i)
  })

  it('states nothing on either posture when the client has no red lines', () => {
    expect(redLinesPromptBlock(null, 'hard_limit')).toBe('')
    expect(redLinesPromptBlock('## §15\n\n- **Things we always do:** Lead with the fact.', 'hard_limit')).toBe('')
  })
})

describe('redLinesPromptBlock', () => {
  it('emits an absolute block that outranks the word count', () => {
    const block = redLinesPromptBlock(REAL_GUIDELINE)
    expect(block).toContain('RED LINES — ABSOLUTE, NOT NEGOTIABLE')
    expect(block).toContain('I love you, Michael Jackson!')
    // The measured failure was a 248-word piece dropping the red line while 618- and 748-word
    // pieces kept it. The conflict has to be resolved IN THE PROMPT, or the model resolves it.
    expect(block).toMatch(/tight word count|run long/i)
  })

  it('emits nothing at all for a client with no red lines', () => {
    expect(redLinesPromptBlock('## §15\n\n- **Things we always do:** Lead with the fact.')).toBe('')
    expect(redLinesPromptBlock(null)).toBe('')
  })

  // ─── The 2026-08-31 reformulation (Daman Markets, 23 blocked pieces 08-22..30) ───

  it('tells the writer to re-attribute a finding rather than delete it', () => {
    const block = redLinesPromptBlock(REAL_GUIDELINE)
    // 21 of Daman's 23 blocks were `fidelity_refused`: the repair removed the claim, which changes
    // what the piece says. The prompt has to name the edit that keeps the fact — re-attribution —
    // or the model reaches for deletion again.
    expect(block).toMatch(/re-?attribute/i)
    expect(block).toMatch(/do not delete|Deleting the sentence is the wrong repair/i)
    expect(block).toMatch(/finding stays a finding/i)
  })

  it('keeps the citation with the claim when the voice changes', () => {
    // Re-attribution changes WHO is speaking, never which source the claim rests on. A rewrite
    // that drops the marker would trade a guideline violation for a sourcing one.
    expect(redLinesPromptBlock(REAL_GUIDELINE)).toMatch(/keep the citation/i)
  })

  it('does not settle for telling the writer to avoid the forbidden thing', () => {
    // NEGATIVE ASSERTION, and the point of this whole change. The measured finding in
    // `writer-prompt-signals.ts` is that restating a prohibition does not move compliance (~60%
    // before and after the hoist). A future edit that collapses this section back into "avoid
    // giving advice" would reproduce the failure while still passing every other test here,
    // because the ABSOLUTE block above already contains that instruction.
    const block = redLinesPromptBlock(REAL_GUIDELINE)
    const guidance = block.slice(block.indexOf('### How to honour these'))
    expect(guidance.length).toBeGreaterThan(0)
    // It must show the transformation, not just forbid the output.
    expect(guidance).toMatch(/The study found|reports the same result/i)
    expect(guidance).toMatch(/rewrite it as analysis|Describe what happened/i)
  })

  it('still says nothing for a client with no red lines, guidance included', () => {
    // The reformulation is scoped to clients that state red lines. A client with none has no
    // prohibition to reformulate around, and must keep a byte-identical prompt.
    expect(redLinesPromptBlock('## §15\n\n- **Competitors:** Dawn')).toBe('')
  })
})

describe('wordCountFromDescription', () => {
  it('reads the count the agent actually wrote in prose', () => {
    // The real description from run 19:34, where `target_words` was null.
    expect(
      wordCountFromDescription(
        'A 600-word article about the political history of AI written for a 10-year-old audience.',
      ),
    ).toBe(600)
  })

  it('handles the phrasings a person uses', () => {
    expect(wordCountFromDescription('roughly 450 words please')).toBe(450)
    expect(wordCountFromDescription('a 1200 word deep dive')).toBe(1200)
    expect(wordCountFromDescription('about 250 words')).toBe(250)
  })

  it('takes the UPPER bound of a range, matching how the lens reads one', () => {
    expect(wordCountFromDescription('500-700 words on the transformer')).toBe(700)
    expect(wordCountFromDescription('400 to 600 words')).toBe(600)
  })

  it('NEVER reads a bare number as a length — the false positive that matters', () => {
    // "GPT-4", "the 2017 paper", "175 billion parameters" are all in real descriptions. Treating any
    // of them as a word count puts a number the operator never chose in front of the writer, under
    // a line claiming they asked for it. Anchoring to the word "word" is the whole guard.
    expect(wordCountFromDescription('Article about GPT-4 and the 2017 transformer paper')).toBeNull()
    expect(wordCountFromDescription('covering 175 billion parameters and $4.6 million')).toBeNull()
    expect(wordCountFromDescription("xyz-2's urgent style, emoji markers, 1-3 sentences")).toBeNull()
  })

  it('rejects counts outside the plausible band rather than passing them through', () => {
    expect(wordCountFromDescription('a 5 word haiku')).toBeNull()
    expect(wordCountFromDescription('a 90000 word novel')).toBeNull()
  })

  it('states nothing for an empty or absent description', () => {
    expect(wordCountFromDescription('')).toBeNull()
    expect(wordCountFromDescription(undefined)).toBeNull()
  })
})

describe('operatorWordTarget — precedence in one expression', () => {
  it('prefers the numeric field when the agent fills it in', () => {
    expect(operatorWordTarget({ words: 400, description: 'a 600-word article' })).toBe(400)
  })

  it('falls back to the prose count when the field is empty — every production run so far', () => {
    expect(operatorWordTarget({ words: null, description: 'A 600-word article about AI' })).toBe(600)
  })

  it('returns null so the caller can fall through to the lens', () => {
    expect(operatorWordTarget({ words: null, description: 'An article about AI' })).toBeNull()
    expect(operatorWordTarget(null)).toBeNull()
  })

  it('ignores a non-positive or non-finite numeric field instead of trusting it', () => {
    expect(operatorWordTarget({ words: 0, description: 'a 600-word article' })).toBe(600)
    expect(operatorWordTarget({ words: Number.NaN, description: 'no length here' })).toBeNull()
  })
})
