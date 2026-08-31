/**
 * Tests for `src/lib/clients/editorial-guideline-seeder.ts` (U4).
 *
 * Mock callOpenRouter. We cover:
 *  - happy path: returns { status: 'ok', payload } when the AI emits a
 *    well-formed payload that passes the U3 validator
 *  - ai_error: callOpenRouter throws
 *  - validation_error: AI emits a payload missing a required section
 *  - context-block wrapping: master_lens / sample_inputs / lens_interview /
 *    client_metadata all flow through wrapUserContent (verified by XML
 *    sentinel tags in the user prompt)
 *  - maxRetries: 1 is requested
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/ai', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai')>('@/lib/ai')
  return {
    ...actual,
    callOpenRouter: vi.fn(),
    // Real implementation, but overridable per-test: the typed-catch negative control needs to
    // force a NON-budget throw through the wrap.
    wrapDocumentContent: vi.fn(actual.wrapDocumentContent),
  }
})

import { callOpenRouter, wrapUserContent, wrapDocumentContent, PromptDocumentBudgetError } from '@/lib/ai'
import { LENS_DOCUMENT_MAX_CHARS } from '@/lib/lens/lens-assembly'
import { generateEditorialGuidelineDraft } from '@/lib/clients/editorial-guideline-seeder'
import { EDITORIAL_GUIDELINE_SECTION_SPEC } from '@/lib/clients/editorial-guideline-schema'
import {
  buildLongestLiveLensDocument,
  FINAL_SECTION_SENTINEL,
} from './lens-document-fixture'

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const USER_ID = '22222222-2222-2222-2222-222222222222'

const FAKE_CLIENT = {} as never

/**
 * Build a payload that satisfies the full SECTION_SPEC: every section + every
 * field present with a permissible value shape. Helper is shared with the
 * validator test fixtures.
 */
function buildValidPayloadFixture(): Record<string, unknown> {
  const sections: Record<string, unknown> = {}
  for (const section of EDITORIAL_GUIDELINE_SECTION_SPEC) {
    const fields: Record<string, unknown> = {}
    for (const field of section.fields) {
      let value: unknown = ''
      switch (field.control) {
        case 'single_line_text':
        case 'multi_line_text':
        case 'free_text':
        case 'read_only_static':
        case 'needs_tech_only':
          value = ''
          break
        case 'fact_list':
          // ENG-404 U10 — an empty fact list. A guideline the research has not run for holds no
          // facts, which is a perfectly valid state; facts arrive only from the research engine.
          value = []
          break
        case 'multi_string_list':
        case 'multi_select':
          value = []
          break
        case 'number':
          value = 0
          break
        case 'select':
          value = field.selectOptions?.[0]?.value ?? ''
          break
      }
      fields[field.key] = {
        value,
        marker:
          field.alwaysMarker ?? field.defaultMarker ?? 'NEEDS_INTERVIEW',
      }
    }
    sections[section.id] = { fields }
  }
  return {
    schema_version: 1,
    sections,
    question_set: null,
    transcript_draft: null,
    last_extraction_at: null,
  }
}

const BASE_PARAMS = {
  workspaceId: WORKSPACE_ID,
  masterLensMarkdown: '# Master lens markdown SENTINEL_LENS',
  sampleInputs: { samples: [{ url: 'https://example.com/a' }] },
  lensInterview: {
    transcript: 'SENTINEL_INTERVIEW transcript',
    answers: { brand_voice: 'sharp' },
  },
  clientMetadata: {
    publication_name: 'SENTINEL_PUBLICATION',
    editorial_owner_name: 'Sarah',
  },
  createdByUserId: USER_ID,
  sections: EDITORIAL_GUIDELINE_SECTION_SPEC,
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('generateEditorialGuidelineDraft', () => {
  it('returns ok and the parsed payload on a valid AI emission', async () => {
    const payload = buildValidPayloadFixture()
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(payload))

    const result = await generateEditorialGuidelineDraft(
      FAKE_CLIENT,
      BASE_PARAMS,
    )

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.payload.schema_version).toBe(1)
      expect(Object.keys(result.payload.sections).length).toBe(
        EDITORIAL_GUIDELINE_SECTION_SPEC.length,
      )
    }
  })

  it('returns ai_error when callOpenRouter throws', async () => {
    vi.mocked(callOpenRouter).mockRejectedValue(new Error('upstream 502'))

    const result = await generateEditorialGuidelineDraft(
      FAKE_CLIENT,
      BASE_PARAMS,
    )

    expect(result).toEqual({ status: 'ai_error', message: 'upstream 502' })
  })

  it('returns ai_error when the AI emits non-JSON', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue('not json — sorry')

    const result = await generateEditorialGuidelineDraft(
      FAKE_CLIENT,
      BASE_PARAMS,
    )

    expect(result.status).toBe('ai_error')
  })

  it('returns validation_error when a required section is missing', async () => {
    const payload = buildValidPayloadFixture()
    // Drop section_3 to force a validator miss.
    delete (payload.sections as Record<string, unknown>).section_3
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(payload))

    const result = await generateEditorialGuidelineDraft(
      FAKE_CLIENT,
      BASE_PARAMS,
    )

    expect(result.status).toBe('validation_error')
    if (result.status === 'validation_error') {
      expect(result.missing).toContain('section_3')
    }
  })

  it('wraps all four context blocks in XML delimiters before calling the AI', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue(
      JSON.stringify(buildValidPayloadFixture()),
    )

    await generateEditorialGuidelineDraft(FAKE_CLIENT, BASE_PARAMS)

    expect(callOpenRouter).toHaveBeenCalledTimes(1)
    const [, userPrompt, options] = vi.mocked(callOpenRouter).mock.calls[0]
    // Wrapped tags present.
    expect(userPrompt).toContain('<master_lens>')
    expect(userPrompt).toContain('</master_lens>')
    expect(userPrompt).toContain('<sample_inputs>')
    expect(userPrompt).toContain('</sample_inputs>')
    expect(userPrompt).toContain('<lens_interview>')
    expect(userPrompt).toContain('</lens_interview>')
    expect(userPrompt).toContain('<client_metadata>')
    expect(userPrompt).toContain('</client_metadata>')
    // Sentinels from the input survived into the wrapped blocks.
    expect(userPrompt).toContain('SENTINEL_LENS')
    expect(userPrompt).toContain('SENTINEL_INTERVIEW')
    expect(userPrompt).toContain('SENTINEL_PUBLICATION')
    // Section spec catalogue handed to the model.
    expect(userPrompt).toContain('<section_spec>')
    // Retry posture per the retry-amplification learning.
    expect(options).toMatchObject({ maxRetries: 1 })
  })
})

/**
 * U13 (ENG-257 / D8) — the master lens is a DOCUMENT: it must reach the Config Seeder
 * byte-intact (the old `wrapUserContent` path collapsed whitespace runs, flattening markdown
 * structure on EVERY run) and un-sliced (the old flat 20,000 sat 3% over the longest live
 * document, so the next lens to grow would have lost its tail silently). Over the assembly's
 * derived budget is a loud throw, never a trim.
 */
describe('generateEditorialGuidelineDraft — the master lens document survives intact', () => {
  it('a document longer than every live lens (and past the old 20k cap) arrives byte-intact, final section included', async () => {
    const doc = buildLongestLiveLensDocument()
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(buildValidPayloadFixture()))

    await generateEditorialGuidelineDraft(FAKE_CLIENT, {
      ...BASE_PARAMS,
      masterLensMarkdown: doc,
    })

    const [, userPrompt] = vi.mocked(callOpenRouter).mock.calls[0]
    // The WHOLE document, structure and all — one substring assertion covers no-collapse,
    // no-truncation, and final-section presence at once.
    expect(userPrompt).toContain(doc.trim())
    expect(userPrompt).toContain(FINAL_SECTION_SENTINEL)

    // Negative control — the wrap this replaced destroys the same fixture BOTH ways:
    const oldBlock = wrapUserContent('master_lens', doc, 20_000)
    expect(oldBlock).not.toContain(FINAL_SECTION_SENTINEL) // sliced off past the flat cap
    expect(oldBlock).not.toContain('    - urgent    but never breathless') // collapsed
  })

  it('returns the TYPED document_too_long status over LENS_DOCUMENT_MAX_CHARS — before any model call, never a throw (round 2)', async () => {
    // Round 1 let PromptDocumentBudgetError ESCAPE this typed contract, 500ing the route. Every
    // other failure here is a status; the budget refusal now is too, carrying limit + actual so
    // the route can map it to an actionable 4xx.
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(buildValidPayloadFixture()))

    const result = await generateEditorialGuidelineDraft(FAKE_CLIENT, {
      ...BASE_PARAMS,
      masterLensMarkdown: 'x'.repeat(LENS_DOCUMENT_MAX_CHARS + 1),
    })

    expect(result).toEqual({
      status: 'document_too_long',
      tag: 'master_lens',
      actualChars: LENS_DOCUMENT_MAX_CHARS + 1,
      maxChars: LENS_DOCUMENT_MAX_CHARS,
    })
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('a NON-budget throw from the wrap still PROPAGATES — the catch narrows on the class, not on "any throw"', async () => {
    // The negative control for the catch's one conjunct: an unregistered-tag programming error
    // (a plain Error) must stay loud, never be laundered into a document_too_long status.
    vi.mocked(wrapDocumentContent).mockImplementationOnce(() => {
      throw new Error('unregistered tag — programming error')
    })
    await expect(
      generateEditorialGuidelineDraft(FAKE_CLIENT, {
        ...BASE_PARAMS,
        masterLensMarkdown: 'fine document',
      }),
    ).rejects.toThrow('unregistered tag — programming error')
  })
})
