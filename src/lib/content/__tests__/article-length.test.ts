import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  ARTICLE_LENGTH_BANDS,
  appliedArticleLength,
  choiceReplacesClientBand,
} from '@/lib/content/article-length'
import { readFormatIntent } from '@/lib/content/format-intent'
import { operatorWordTarget } from '@/lib/content/writer-prompt-signals'
import { getFreeformTextMaxTokens, MAX_FUNDABLE_WORDS } from '@/lib/ai/text-prompts'
import { buildLengthLine } from '@/lib/lens/writer-constraints'
import { buildConstraintReceipt } from '@/lib/lens/constraint-receipt'
import {
  articleLengthFields,
  lengthChoiceFromReceipt,
} from '@/lib/agent/length-override-notice'
import { TOOL_OUTPUT_SCHEMAS, TOOL_SAFE_OUTPUT_CONTRACTS } from '@/lib/agent/tool-output-contracts'
import { validateArticleLength } from '@/lib/content/article-requirements'
import { finishedArticleWords } from '@/lib/content/article-length-count'

/**
 * ENG-992 — "a short article" / "an in-depth piece" must reach the writer as a band, and every
 * stage after it must agree on that band. Daman's confirmed band (600-800) is the running example.
 */
const DAMAN = { min: 600, max: 800 }

describe('appliedArticleLength — precedence', () => {
  it('short and in-depth use their own bands, whatever the client confirmed', () => {
    expect(appliedArticleLength('short', null, DAMAN)).toEqual({ choice: 'short', min: 400, max: 600 })
    expect(appliedArticleLength('in_depth', null, DAMAN)).toEqual({ choice: 'in_depth', min: 1200, max: 1800 })
  })

  it('standard IS the client band', () => {
    expect(appliedArticleLength('standard', null, DAMAN)).toEqual({ choice: 'standard', min: 600, max: 800 })
    expect(appliedArticleLength('standard', null, null)).toEqual({ choice: 'standard', min: null, max: null })
  })

  it('an explicit word number wins over the choice', () => {
    expect(appliedArticleLength('short', 900, DAMAN)).toBeNull()
  })

  it('a band echoed into the description does not become a number that outranks the choice', () => {
    const intent = { description: 'A short article (400-600 words) on the rate decision', articleLength: 'short' }
    expect(operatorWordTarget(intent)).toBeNull()
    expect(appliedArticleLength('short', operatorWordTarget(intent), DAMAN)).toEqual({ choice: 'short', min: 400, max: 600 })
    // …while an explicit target_words still wins, and the prose fallback still works with no choice
    expect(operatorWordTarget({ ...intent, words: 900 })).toBe(900)
    expect(operatorWordTarget({ description: 'A 700-word article' })).toBe(700)
  })

  it('a stated count OUTSIDE the chosen band is the operator\'s number, and it wins', () => {
    const intent = { description: 'A 2000-word in-depth piece on the rate decision', articleLength: 'in_depth' }
    expect(operatorWordTarget(intent)).toBe(2000)
    expect(appliedArticleLength('in_depth', operatorWordTarget(intent), DAMAN)).toBeNull()
    // standard has no band of its own to echo, so a stated count always wins there
    expect(operatorWordTarget({ description: 'An 800-word article', articleLength: 'standard' })).toBe(800)
  })

  it('reads a thousands comma as one number (review round 2)', () => {
    expect(operatorWordTarget({ description: 'A 1,500-word in-depth article', articleLength: 'in_depth' })).toBeNull()
    expect(operatorWordTarget({ description: 'An in-depth article (1,200-1,800 words)', articleLength: 'in_depth' })).toBeNull()
    expect(operatorWordTarget({ description: 'A 2,500-word piece' })).toBe(2500)
  })

  it('no choice, nothing applied', () => {
    expect(appliedArticleLength(undefined, null, DAMAN)).toBeNull()
  })

  it('the in-depth top is a length the writer budget can fund', () => {
    expect(ARTICLE_LENGTH_BANDS.in_depth.max).toBeLessThanOrEqual(MAX_FUNDABLE_WORDS)
    // and its budget is above the no-target default, so in-depth gets MORE room, never less
    expect(getFreeformTextMaxTokens(ARTICLE_LENGTH_BANDS.in_depth.max)).toBeGreaterThan(getFreeformTextMaxTokens())
  })
})

describe('readFormatIntent keeps the choice for articles only', () => {
  const meta = (fi: Record<string, unknown>) => ({ format_intent: { description: 'An article', ...fi } })

  it('keeps it on a text article', () => {
    expect(readFormatIntent(meta({ modality: 'text', textKind: 'article', articleLength: 'short' }))?.articleLength).toBe('short')
  })

  it('drops it on a non-article, a carousel, or a tampered value', () => {
    expect(readFormatIntent(meta({ modality: 'text', textKind: 'non_article', articleLength: 'short' }))?.articleLength).toBeUndefined()
    expect(readFormatIntent(meta({ modality: 'carousel', articleLength: 'short' }))?.articleLength).toBeUndefined()
    expect(readFormatIntent(meta({ modality: 'text', textKind: 'article', articleLength: 'huge' }))?.articleLength).toBeUndefined()
  })
})

describe('buildLengthLine — the writer is told the chosen band', () => {
  const base = { operatorWords: null, targetArticleWords: 700, articleLength: DAMAN }

  it('short replaces the client band in the line', () => {
    const line = buildLengthLine({ ...base, lengthChoice: appliedArticleLength('short', null, DAMAN) })
    expect(line).toContain('400-600 words')
    expect(line).not.toContain('600-800')
    expect(line).toMatch(/short article/)
    // staging proof: "400-600" alone came back at 347 — the line names the middle and the floor
    expect(line).toContain('aim for about 500 words')
    expect(line).toContain('never fewer than 400')
    expect(buildLengthLine({ ...base, lengthChoice: appliedArticleLength('in_depth', null, DAMAN) })).toContain('aim for about 1500 words')
  })

  it('in-depth states its band', () => {
    const line = buildLengthLine({ ...base, lengthChoice: appliedArticleLength('in_depth', null, DAMAN) })
    expect(line).toContain('1200-1800 words')
    expect(line).toMatch(/in-depth article/)
  })

  it('standard is exactly the line with no choice at all', () => {
    expect(buildLengthLine({ ...base, lengthChoice: appliedArticleLength('standard', null, DAMAN) }))
      .toBe(buildLengthLine(base))
  })

  it('a word number still wins', () => {
    expect(buildLengthLine({ ...base, operatorWords: 900, lengthChoice: null })).toBe('Target length: about 900 words.')
  })
})

describe('the length check counts against the chosen band', () => {
  const body = (n: number) => Array.from({ length: n }, () => 'word').join(' ')
  it('a 500-word short piece is in band; the client band would have called it short', () => {
    const chosen = appliedArticleLength('short', null, DAMAN)
    expect(choiceReplacesClientBand(chosen)).toBe(true)
    if (!choiceReplacesClientBand(chosen)) return
    expect(validateArticleLength(body(500), { min: chosen.min, max: chosen.max })).toEqual([])
    expect(validateArticleLength(body(500), DAMAN)).toEqual([{ code: 'article_words_under', actual: 500, min: 600 }])
  })
})

describe('the receipt records the choice', () => {
  const constraints = {
    provenance: 'confirmed',
    articleLength: DAMAN,
    targetArticleWords: 700,
  } as unknown as Parameters<typeof buildConstraintReceipt>[0]['constraints']

  const receiptFor = (choice: 'short' | 'standard' | 'in_depth', sendLine = true) => {
    const lengthChoice = appliedArticleLength(choice, null, DAMAN)
    const line = buildLengthLine({ operatorWords: null, targetArticleWords: 700, articleLength: DAMAN, lengthChoice })
    return buildConstraintReceipt({
      prompt: sendLine ? `PROMPT\n${line}\nEND` : 'PROMPT',
      lensMarkdown: '(No creator lens defined)',
      constraints,
      brandContext: '',
      operatorWords: null,
      prosePromptSite: true,
      lengthLineSent: line,
      lengthChoice,
    })
  }

  it('short: overridden, with the chosen and confirmed bands named, and stored structurally', () => {
    const receipt = receiptFor('short')
    const arrival = receipt.arrivals.find((a) => a.what === 'article_length')
    expect(arrival?.status).toBe('overridden')
    expect(arrival?.detail).toContain('400-600 words')
    expect(arrival?.detail).toContain('600-800 words')
    // a recorded decision, not a miss (this fixture's prompt omits the constraint block on purpose)
    expect(receipt.missing).not.toContain('article_length')
    expect(receipt.overridden).toEqual(['article_length'])
    expect(receipt.lengthOverride).toBeUndefined()
    expect(receipt.lengthChoice).toEqual({ choice: 'short', min: 400, max: 600, clientMin: 600, clientMax: 800 })
  })

  it('a chosen line that never reached the prompt is a miss, and is not recorded as the length used', () => {
    const receipt = receiptFor('in_depth', false)
    expect(receipt.arrivals.find((a) => a.what === 'article_length')?.status).toBe('absent')
    expect(receipt.missing).toContain('article_length')
    expect(receipt.lengthChoice).toBeUndefined()
  })

  it('standard: the client band arrives as before, and the choice is still recorded', () => {
    const receipt = receiptFor('standard')
    expect(receipt.arrivals.find((a) => a.what === 'article_length')?.status).toBe('present')
    expect(receipt.lengthChoice?.choice).toBe('standard')
  })
})

describe('the chat is told the band — both producers, both contract layers', () => {
  const short = { choice: 'short' as const, min: 400, max: 600, clientMin: 600, clientMax: 800 }

  it('names the band used and the client band it replaced', () => {
    const fields = articleLengthFields(short) as { articleLength: { band: string; said: string } }
    expect(fields.articleLength.band).toBe('short: 400-600 words')
    expect(fields.articleLength.said).toContain('600-800 words')
  })

  it('states the target and the measured length separately (staging proof: "It\'s 400–600 words" about a 347-word piece)', () => {
    const under = articleLengthFields(short, 347) as { articleLength: { words: number; said: string } }
    expect(under.articleLength.words).toBe(347)
    expect(under.articleLength.said).toMatch(/target was 400-600 words/)
    expect(under.articleLength.said).toMatch(/347 words, UNDER the target/)
    expect(under.articleLength.said).toMatch(/never describe the target as the piece's length/)
    const inside = articleLengthFields(short, 512) as { articleLength: { said: string } }
    expect(inside.articleLength.said).toMatch(/512 words, inside the target/)
    const over = articleLengthFields({ ...short, choice: 'in_depth', min: 1200, max: 1800 }, 2100) as { articleLength: { said: string } }
    expect(over.articleLength.said).toMatch(/OVER the target/)
    // no body → target only, no invented count
    expect(articleLengthFields(short)).not.toHaveProperty('articleLength.words')
  })

  it('finishedArticleWords counts the stored body with the guideline check\'s counter, footnote excluded', () => {
    const body = `${Array.from({ length: 120 }, () => 'word').join(' ')}\n\n---\nSources:\n1. https://example.com/a b c d e`
    expect(finishedArticleWords({ content: { title: 'T', body } })).toBe(120)
    expect(finishedArticleWords({ slides: [] })).toBeNull()
  })

  it('standard names the client band', () => {
    const fields = articleLengthFields({ choice: 'standard', min: 600, max: 800, clientMin: 600, clientMax: 800 }) as { articleLength: { said: string } }
    expect(fields.articleLength.said).toContain('600-800 words')
  })

  it('reads the stored receipt round trip', () => {
    expect(lengthChoiceFromReceipt({ lengthChoice: short })).toEqual(short)
    expect(lengthChoiceFromReceipt({ lengthChoice: { choice: 'huge' } })).toBeUndefined()
    expect(lengthChoiceFromReceipt(null)).toBeUndefined()
  })

  const fields = articleLengthFields(short) as { articleLength: Record<string, unknown> }
  const payload = {
    runId: 'r1',
    format: 'text',
    reviewStatus: 'pending_review',
    article: 'Article',
    gatedForApproval: false,
    ...fields,
  }

  it('layer 1 keeps it', () => {
    const parsed = TOOL_OUTPUT_SCHEMAS.generate_full_pipeline.parse({ success: true, data: payload }) as { data: Record<string, unknown> }
    expect(parsed.data.articleLength).toEqual(fields.articleLength)
  })

  it('layer 2 keeps it through projection AND strict re-validation', () => {
    const contract = TOOL_SAFE_OUTPUT_CONTRACTS.generate_full_pipeline
    const projected = contract.projectionSchema.parse({ success: true, data: payload }) as { data: Record<string, unknown> }
    expect(projected.data.articleLength).toEqual(fields.articleLength)
    const strict = contract.safeOutputSchema.safeParse(projected)
    expect(strict.success).toBe(true)
  })

  it('every producer of the length-override notice also emits the choice', () => {
    for (const rel of ['src/lib/agent/agent-tools.ts', 'src/lib/agent/effects/handlers/content.ts']) {
      const src = readFileSync(join(process.cwd(), rel), 'utf8')
      expect(src).toContain('lengthOverrideFields(')
      expect(src, `${rel} must emit articleLengthFields`).toContain('articleLengthFields(')
    }
  })
})
