/**
 * Tests for `src/lib/clients/master-lens-generator.ts` (U7).
 *
 * Mock the AI + persistence layers. We assert all 5 result statuses:
 *   - no_sample_lens
 *   - no_qa_lens
 *   - ai_error (callOpenRouter throws)
 *   - validation_error (AI output lacks required structural components)
 *   - ok (success path persists with lensType = 'master')
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

vi.mock('@/lib/ai', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai')>('@/lib/ai')
  return {
    ...actual,
    callOpenRouter: vi.fn(),
  }
})

vi.mock('@/lib/clients/lens-persistence', () => ({
  upsertLensForType: vi.fn(),
  insertLensVersion: vi.fn(),
  getCurrentLensVersion: vi.fn(),
}))

import { callOpenRouter } from '@/lib/ai'
import {
  upsertLensForType,
  insertLensVersion,
  getCurrentLensVersion,
} from '@/lib/clients/lens-persistence'
import { generateMasterLensForClient } from '@/lib/clients/master-lens-generator'

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const USER_ID = '22222222-2222-2222-2222-222222222222'
const LENS_ID = '33333333-3333-3333-3333-333333333333'
const VERSION_ID = '44444444-4444-4444-4444-444444444444'

const CLIENT_META = {
  publication_name: 'Acme',
  editorial_owner_name: 'Sarah',
  interview_date: '2026-05-01',
  am_name: 'Andre',
  sample_count: 4,
  primary_beats: ['Business', 'Tech'],
  next_refresh_due: '2026-08-01',
}

const VALID_MASTER_MD = `# Acme — Brand Voice & Editorial Profile

> **Card Summary**
> - **Tone:** Sharp, plain
> - **Topics:** Business · Tech · Markets
> - **Audience:** Operators
> - **Editorial perspective:** Follow the money
> - **Primary success metric:** Forward to a colleague
> - **Summary:** Operator-grade business intelligence.

---

## Brand Voice & Personality

> "Plain English wins."
> — Sarah, onboarding interview

Acme writes confidently. No hedge language.

---

## Target Audience

> "Mid-market operators."
> — Sarah, onboarding interview

Operators making real decisions.

---

## Topics Covered

> "Money, power, taste."
> — Sarah, onboarding interview

Business, technology, markets.

---

## Tone & Style

> "Sharp, plain English."
> — Sarah, onboarding interview

Short paragraphs, structural labels.

---

## Editorial Perspective

> "Follow the money."
> — Sarah, onboarding interview

Operator-led.

---

## Content Goals

> "Forward to a colleague."
> — Sarah, onboarding interview

Educate, signal taste, convert.

---

## Voice Fidelity Sample

> If a major bank lost a tier-one client, consider the spillover.

---

## Metadata

| Field | Value |
|---|---|
| Generated at | 2026-05-11T00:00:00Z |
| Conflicts resolved (samples won) | 2 |
`

// Minimal Supabase client stub — supersedeInFlightDraft fires an UPDATE chain;
// we wire it to a no-op resolution so the test stays focused on generator
// behaviour.
function buildClient() {
  const eq3 = vi.fn().mockResolvedValue({ data: null, error: null })
  const eq2 = vi.fn().mockReturnValue({ eq: eq3 })
  const eq1 = vi.fn().mockReturnValue({ eq: eq2 })
  const update = vi.fn().mockReturnValue({ eq: eq1 })
  return { from: vi.fn().mockReturnValue({ update }) } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(upsertLensForType).mockResolvedValue({ lensId: LENS_ID })
  vi.mocked(insertLensVersion).mockResolvedValue({
    versionId: VERSION_ID,
    versionNumber: 1,
    jsonPayload: {},
  })
})

describe('generateMasterLensForClient', () => {
  it('returns no_sample_lens when the sample lens is missing', async () => {
    vi.mocked(getCurrentLensVersion).mockResolvedValueOnce(null)

    const result = await generateMasterLensForClient(buildClient(), {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result).toEqual({ status: 'no_sample_lens' })
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('returns no_qa_lens when only the sample lens exists', async () => {
    vi.mocked(getCurrentLensVersion)
      .mockResolvedValueOnce({
        lensId: 'sample',
        versionId: 'sv',
        versionNumber: 1,
        jsonPayload: { sample_lens_md: '# sample md' },
      })
      .mockResolvedValueOnce(null)

    const result = await generateMasterLensForClient(buildClient(), {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result).toEqual({ status: 'no_qa_lens' })
    expect(callOpenRouter).not.toHaveBeenCalled()
  })

  it('returns ai_error when callOpenRouter throws', async () => {
    vi.mocked(getCurrentLensVersion)
      .mockResolvedValueOnce({
        lensId: 'sample',
        versionId: 'sv',
        versionNumber: 1,
        jsonPayload: { sample_lens_md: '# sample md' },
      })
      .mockResolvedValueOnce({
        lensId: 'qa',
        versionId: 'qv',
        versionNumber: 1,
        jsonPayload: { qa_lens_md: '# qa md' },
      })
    vi.mocked(callOpenRouter).mockRejectedValue(new Error('rate limited'))

    const result = await generateMasterLensForClient(buildClient(), {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result).toEqual({ status: 'ai_error', message: 'rate limited' })
  })

  it('returns validation_error when AI markdown lacks required components', async () => {
    vi.mocked(getCurrentLensVersion)
      .mockResolvedValueOnce({
        lensId: 'sample',
        versionId: 'sv',
        versionNumber: 1,
        jsonPayload: { sample_lens_md: '# sample md' },
      })
      .mockResolvedValueOnce({
        lensId: 'qa',
        versionId: 'qv',
        versionNumber: 1,
        jsonPayload: { qa_lens_md: '# qa md' },
      })
    vi.mocked(callOpenRouter).mockResolvedValue(
      '# Some Title\n\nNot a master lens.'
    )

    const result = await generateMasterLensForClient(buildClient(), {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result.status).toBe('validation_error')
    if (result.status === 'validation_error') {
      expect(result.missing.length).toBeGreaterThan(0)
    }
    // Validation failure must NOT persist.
    expect(upsertLensForType).not.toHaveBeenCalled()
    expect(insertLensVersion).not.toHaveBeenCalled()
  })

  it('returns ok and persists with lensType="master" on success', async () => {
    vi.mocked(getCurrentLensVersion)
      .mockResolvedValueOnce({
        lensId: 'sample',
        versionId: 'sv',
        versionNumber: 1,
        jsonPayload: { sample_lens_md: '# sample md' },
      })
      .mockResolvedValueOnce({
        lensId: 'qa',
        versionId: 'qv',
        versionNumber: 1,
        jsonPayload: { qa_lens_md: '# qa md' },
      })
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_MASTER_MD)

    const result = await generateMasterLensForClient(buildClient(), {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    expect(result.status).toBe('ok')
    if (result.status === 'ok') {
      expect(result.lensId).toBe(LENS_ID)
      expect(result.versionId).toBe(VERSION_ID)
      expect(result.masterLensMd).toBe(VALID_MASTER_MD)
    }

    expect(upsertLensForType).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ lensType: 'master', workspaceId: WORKSPACE_ID })
    )
    expect(insertLensVersion).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        lensId: LENS_ID,
        lensType: 'master',
        createdByUserId: USER_ID,
        jsonPayload: expect.objectContaining({
          extraction_method: 'master',
          master_lens_md: VALID_MASTER_MD,
          client_metadata: expect.objectContaining({
            publication_name: 'Acme',
            interview_am_name: 'Andre',
            conflicts_resolved_samples_won: 2,
          }),
        }),
      })
    )
    // ENG-173: `is_definitive` is a COLUMN and the only source of truth. The
    // generate-time payload copy is deleted — it was never updated by a later
    // promotion, so it diverged in both directions on prod (13 rows showing a
    // Definitive lens as Draft, 5 showing an unapproved Draft as Definitive).
    // `objectContaining` ignores extra keys, so this absence check is what actually
    // guards the reintroduction.
    const [, args] = vi.mocked(insertLensVersion).mock.calls[0]
    expect(args.jsonPayload).not.toHaveProperty('is_definitive')
  })

  it('forwards sample/qa markdown into the AI user prompt', async () => {
    vi.mocked(getCurrentLensVersion)
      .mockResolvedValueOnce({
        lensId: 'sample',
        versionId: 'sv',
        versionNumber: 1,
        jsonPayload: { sample_lens_md: 'SAMPLE_CONTENT_MARKER' },
      })
      .mockResolvedValueOnce({
        lensId: 'qa',
        versionId: 'qv',
        versionNumber: 1,
        jsonPayload: { qa_lens_md: 'QA_CONTENT_MARKER' },
      })
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_MASTER_MD)

    await generateMasterLensForClient(buildClient(), {
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      createdByUserId: USER_ID,
      clientMetadata: CLIENT_META,
    })

    const [, userPrompt] = vi.mocked(callOpenRouter).mock.calls[0]
    expect(userPrompt).toContain('SAMPLE_CONTENT_MARKER')
    expect(userPrompt).toContain('QA_CONTENT_MARKER')
    expect(userPrompt).toContain('Acme')
    expect(userPrompt).toContain('Andre')
  })
})
