import { describe, expect, it } from 'vitest'

import {
  extractRedLines,
  operatorWordTarget,
  redLinesPromptBlock,
  wordCountFromDescription,
} from '@/lib/content/writer-prompt-signals'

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
