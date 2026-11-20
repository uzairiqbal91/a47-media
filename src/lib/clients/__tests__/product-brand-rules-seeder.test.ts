/**
 * ENG-2209 — the seeder runs the product prompt only for product rules, and writes the three
 * default product rules in whatever the model returned.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/ai', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai')>('@/lib/ai')
  return { ...actual, callOpenRouter: vi.fn() }
})

import { callOpenRouter } from '@/lib/ai'
import { CONFIG_SEEDER_PROMPT } from '@/lib/ai/config-seeder-prompt-loader'
import { PRODUCT_RULES_SEEDER_PROMPT } from '@/lib/ai/product-rules-seeder-prompt'
import { generateEditorialGuidelineDraft } from '@/lib/clients/editorial-guideline-seeder'
import { EDITORIAL_GUIDELINE_SECTION_SPEC, type SectionDescriptor } from '@/lib/clients/editorial-guideline-schema'
import {
  asProductRulesPayload,
  PRODUCT_CLAIMS_RULE,
  PRODUCT_RULES_SECTION_SPEC,
  rulesSpecForPayload,
} from '@/lib/clients/product-brand-rules'
import { extractFromTranscript } from '@/lib/clients/editorial-guideline-transcript-extractor'
import { generateOperationalQuestions } from '@/lib/clients/editorial-guideline-question-generator'
import {
  OPERATIONAL_QUESTION_GENERATOR_PROMPT,
  OPERATIONAL_TRANSCRIPT_EXTRACTOR_PROMPT,
} from '@/lib/ai/editorial-guideline-prompts'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'

function emptyPayload(spec: ReadonlyArray<SectionDescriptor>) {
  const sections: Record<string, { fields: Record<string, unknown> }> = {}
  for (const section of spec) {
    const fields: Record<string, unknown> = {}
    for (const f of section.fields) {
      const value = f.control === 'multi_string_list' || f.control === 'fact_list' ? []
        : f.control === 'number' ? 2
        : f.control === 'select' ? f.selectOptions?.[0]?.value
        : ''
      fields[f.key] = { value, marker: f.defaultMarker ?? 'NEEDS_INTERVIEW' }
    }
    sections[section.id] = { fields }
  }
  return { schema_version: 1, sections, question_set: null, transcript_draft: null, last_extraction_at: null }
}

const BASE = {
  workspaceId: 'ws-1',
  masterLensMarkdown: '## Voice\nWarm.',
  sampleInputs: [],
  lensInterview: { transcript: null, answers: null },
  clientMetadata: { name: 'Kettle & Co' },
  createdByUserId: 'u-1',
}

beforeEach(() => vi.clearAllMocks())

describe('ENG-2209 · the seeder', () => {
  it('product rules: the product prompt, and the default rules written in', async () => {
    const draft = emptyPayload(PRODUCT_RULES_SECTION_SPEC)
    draft.sections.product_claims.fields['product_claims.rule'] = { value: 'Anything goes.', marker: 'INFERRED' }
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(draft))

    const result = await generateEditorialGuidelineDraft({} as never, {
      ...BASE,
      sections: PRODUCT_RULES_SECTION_SPEC,
      rulesTemplate: 'product',
    })

    expect(vi.mocked(callOpenRouter).mock.calls[0][0]).toBe(PRODUCT_RULES_SEEDER_PROMPT)
    expect(vi.mocked(callOpenRouter).mock.calls[0][1]).toContain('product_claims.supported_claims')
    expect(result.status).toBe('ok')
    if (result.status !== 'ok') throw new Error('unreachable')
    expect(result.payload.sections.product_claims.fields['product_claims.rule']).toEqual({
      value: PRODUCT_CLAIMS_RULE,
      marker: 'DEFAULT_APPLIED',
    })
  })

  it('newsroom rules: the Config Seeder prompt, untouched', async () => {
    const draft = emptyPayload(EDITORIAL_GUIDELINE_SECTION_SPEC)
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(draft))

    const result = await generateEditorialGuidelineDraft({} as never, { ...BASE, sections: EDITORIAL_GUIDELINE_SECTION_SPEC })

    expect(vi.mocked(callOpenRouter).mock.calls[0][0]).toBe(CONFIG_SEEDER_PROMPT)
    expect(vi.mocked(callOpenRouter).mock.calls[0][1]).not.toContain('product_claims')
    expect(result).toEqual({ status: 'ok', payload: draft })
  })
})

describe('ENG-2209 · the interview tools follow the rulebook', () => {
  const product = asProductRulesPayload(emptyPayload(PRODUCT_RULES_SECTION_SPEC) as unknown as EditorialGuidelinePayload)
  const newsroom = emptyPayload(EDITORIAL_GUIDELINE_SECTION_SPEC) as unknown as EditorialGuidelinePayload

  it('the extractor writes product fields on product rules, and drops newsroom ones', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify([
      { field_key: 'product_offers.known_offers', proposed_value: ['Free shipping over $40'], evidence_snippet: 'free shipping over forty', confidence: 'high' },
      { field_key: 'section_9.min_independent_sources', proposed_value: 3, evidence_snippet: 'three', confidence: 'high' },
    ]))

    const result = await extractFromTranscript({} as never, {
      currentPayload: product,
      questionSet: null,
      transcript: 'We do free shipping over forty dollars.',
      sections: rulesSpecForPayload(product, EDITORIAL_GUIDELINE_SECTION_SPEC),
    })

    const prompt = vi.mocked(callOpenRouter).mock.calls[0][0]
    expect(prompt).toContain('product_offers.known_offers')
    expect(prompt).not.toContain('section_10.political_alignment')
    expect(result).toEqual({
      status: 'ok',
      overrides: [{ field_key: 'product_offers.known_offers', proposed_value: ['Free shipping over $40'], evidence_snippet: 'free shipping over forty', confidence: 'high' }],
    })
  })

  it('the extractor on newsroom rules uses the newsroom prompt, unchanged', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue('[]')
    await extractFromTranscript({} as never, {
      currentPayload: newsroom,
      questionSet: null,
      transcript: 'x',
      sections: rulesSpecForPayload(newsroom, EDITORIAL_GUIDELINE_SECTION_SPEC),
    })
    expect(vi.mocked(callOpenRouter).mock.calls[0][0]).toBe(OPERATIONAL_TRANSCRIPT_EXTRACTOR_PROMPT)
  })

  it('the question generator probes product fields on product rules only', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify({ generated_at: '2026-11-20T00:00:00Z', blocks: [] }))
    await generateOperationalQuestions({} as never, { currentPayload: product, masterLensMarkdown: '## Voice' })
    await generateOperationalQuestions({} as never, { currentPayload: newsroom, masterLensMarkdown: '## Voice' })

    const [productPrompt, newsroomPrompt] = vi.mocked(callOpenRouter).mock.calls.map((c) => c[0])
    expect(productPrompt).toContain('product_claims.supported_claims')
    expect(productPrompt).not.toContain('section_9.min_independent_sources')
    expect(newsroomPrompt).toBe(OPERATIONAL_QUESTION_GENERATOR_PROMPT)
  })
})
