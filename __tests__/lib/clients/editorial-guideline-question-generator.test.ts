/**
 * Tests for `src/lib/clients/editorial-guideline-question-generator.ts` (U4).
 *
 * Mock callOpenRouter. We cover:
 *   - happy path: 6 blocks with valid block_ids parse cleanly
 *   - block_id filtering: blocks with invalid ids are dropped silently
 *   - probe filtering: probes missing question or targets are dropped
 *   - ai_error: callOpenRouter throws
 *   - parse_error: AI returns non-JSON
 *   - maxRetries: 1 is requested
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

import { callOpenRouter, wrapDocumentContent } from '@/lib/ai'
import { LENS_DOCUMENT_MAX_CHARS } from '@/lib/lens/lens-assembly'
import { generateOperationalQuestions } from '@/lib/clients/editorial-guideline-question-generator'
import type { EditorialGuidelinePayload } from '@/lib/clients/editorial-guideline-types'
import {
  buildLongestLiveLensDocument,
  FINAL_SECTION_SENTINEL,
} from './lens-document-fixture'

const FAKE_CLIENT = {} as never

const CURRENT_PAYLOAD: EditorialGuidelinePayload = {
  schema_version: 1,
  sections: {
    section_3: {
      fields: {
        'section_3.banned_beats': { value: [], marker: 'NEEDS_INTERVIEW' },
      },
    },
    section_8: {
      fields: {
        'section_8.run_breaking_lane': { value: '', marker: 'NEEDS_INTERVIEW' },
      },
    },
  },
  question_set: null,
  transcript_draft: null,
  last_extraction_at: null,
}

const MASTER_LENS_MD = '# Master lens markdown'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('generateOperationalQuestions', () => {
  it('returns ok with 6 valid blocks', async () => {
    const ai = {
      generated_at: '2026-05-11T00:00:00Z',
      blocks: [
        {
          block_id: '1',
          block_title: 'Validate Config Seeder draft',
          probes: [
            {
              targets: ['section_3.primary_beats'],
              question: 'Does this beat list match what you actually publish?',
            },
          ],
        },
        {
          block_id: '2',
          block_title: 'Cadence & sourcing basics',
          probes: [
            {
              targets: ['section_7.stories_per_day_target'],
              question: 'How many stories do you publish on a normal weekday?',
            },
          ],
        },
        {
          block_id: '3',
          block_title: 'Banned beats & red lines',
          probes: [
            {
              targets: ['section_3.banned_beats'],
              question: 'What topics will you never cover?',
            },
          ],
        },
        {
          block_id: '4',
          block_title: 'Breaking news posture',
          probes: [
            {
              targets: ['section_8.run_breaking_lane'],
              question: 'Do you want a real-time breaking-news lane?',
            },
          ],
        },
        {
          block_id: '5',
          block_title: 'Commercial & political guardrails',
          probes: [
            {
              targets: ['section_10.sponsor_sensitive_topics'],
              question: 'Which sponsors need a disclosure footer?',
            },
          ],
        },
        {
          block_id: '6',
          block_title: 'Escalation + wrap-up',
          probes: [
            {
              targets: ['section_14.escalation_contact_name'],
              question: 'Who on your team handles escalations?',
            },
          ],
        },
      ],
    }
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(ai))

    const result = await generateOperationalQuestions(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      masterLensMarkdown: MASTER_LENS_MD,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.questionSet.blocks).toHaveLength(6)
      const blockIds = result.questionSet.blocks.map(b => b.block_id)
      expect(blockIds).toEqual(['1', '2', '3', '4', '5', '6'])
    }
  })

  it('drops blocks whose block_id is outside 1-6', async () => {
    const ai = {
      generated_at: '2026-05-11T00:00:00Z',
      blocks: [
        {
          block_id: '1',
          block_title: 'Validate Config Seeder draft',
          probes: [
            {
              targets: ['section_3.primary_beats'],
              question: 'Confirm the beats?',
            },
          ],
        },
        {
          block_id: '7', // invalid
          block_title: 'Bogus extra block',
          probes: [
            {
              targets: ['section_99.invented'],
              question: 'This block should be dropped.',
            },
          ],
        },
        {
          block_id: '99', // invalid
          block_title: 'Another bogus block',
          probes: [
            { targets: ['x'], question: 'drop me too' },
          ],
        },
      ],
    }
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(ai))

    const result = await generateOperationalQuestions(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      masterLensMarkdown: MASTER_LENS_MD,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.questionSet.blocks).toHaveLength(1)
      expect(result.questionSet.blocks[0]!.block_id).toBe('1')
    }
  })

  it('drops probes missing question or targets', async () => {
    const ai = {
      generated_at: '2026-05-11T00:00:00Z',
      blocks: [
        {
          block_id: '1',
          block_title: 'Block 1',
          probes: [
            {
              targets: ['section_3.primary_beats'],
              question: 'Good probe?',
            },
            { targets: [], question: 'Missing targets' },
            { targets: ['section_3.primary_beats'], question: '' },
          ],
        },
      ],
    }
    vi.mocked(callOpenRouter).mockResolvedValue(JSON.stringify(ai))

    const result = await generateOperationalQuestions(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      masterLensMarkdown: MASTER_LENS_MD,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.questionSet.blocks).toHaveLength(1)
      expect(result.questionSet.blocks[0]!.probes).toHaveLength(1)
    }
  })

  it('returns ai_error when callOpenRouter throws', async () => {
    vi.mocked(callOpenRouter).mockRejectedValue(new Error('timeout'))

    const result = await generateOperationalQuestions(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      masterLensMarkdown: MASTER_LENS_MD,
    })

    expect(result).toEqual({ status: 'ai_error', message: 'timeout' })
  })

  it('returns parse_error when the AI emits non-JSON', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue('totally not json')

    const result = await generateOperationalQuestions(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      masterLensMarkdown: MASTER_LENS_MD,
    })

    expect(result.status).toBe('parse_error')
  })

  it('requests maxRetries=1 per the retry-amplification learning', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue(
      JSON.stringify({ generated_at: '', blocks: [] }),
    )

    await generateOperationalQuestions(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      masterLensMarkdown: MASTER_LENS_MD,
    })

    expect(callOpenRouter).toHaveBeenCalledTimes(1)
    const [, , options] = vi.mocked(callOpenRouter).mock.calls[0]
    expect(options).toMatchObject({ maxRetries: 1 })
  })

  // U13 (ENG-257 / D8) — the master lens is a DOCUMENT: byte-intact through the wrap (no
  // whitespace collapse, no slice at the old flat 20,000) and a loud throw over the assembly's
  // derived budget.
  it('a document longer than every live lens (past the old 20k cap) arrives byte-intact', async () => {
    const doc = buildLongestLiveLensDocument()
    vi.mocked(callOpenRouter).mockResolvedValue(
      JSON.stringify({ generated_at: '', blocks: [] }),
    )

    await generateOperationalQuestions(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
      masterLensMarkdown: doc,
    })

    const [, userPrompt] = vi.mocked(callOpenRouter).mock.calls[0]
    expect(userPrompt).toContain(doc.trim())
    expect(userPrompt).toContain(FINAL_SECTION_SENTINEL)
  })

  it('returns the TYPED document_too_long status over LENS_DOCUMENT_MAX_CHARS — before any model call, never a throw (round 2)', async () => {
    // Round 1 let PromptDocumentBudgetError ESCAPE this typed contract, 500ing the route.
    vi.mocked(callOpenRouter).mockResolvedValue(
      JSON.stringify({ generated_at: '', blocks: [] }),
    )

    const result = await generateOperationalQuestions(FAKE_CLIENT, {
      currentPayload: CURRENT_PAYLOAD,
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

  it('a NON-budget throw from the wrap still PROPAGATES — the catch narrows on the class', async () => {
    vi.mocked(wrapDocumentContent).mockImplementationOnce(() => {
      throw new Error('unregistered tag — programming error')
    })
    await expect(
      generateOperationalQuestions(FAKE_CLIENT, {
        currentPayload: CURRENT_PAYLOAD,
        masterLensMarkdown: 'fine document',
      }),
    ).rejects.toThrow('unregistered tag — programming error')
  })
})
