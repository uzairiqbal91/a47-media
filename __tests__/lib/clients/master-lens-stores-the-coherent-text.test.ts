import { describe, it, expect, vi, beforeEach } from 'vitest'

const callOpenRouter = vi.fn()
const resolveMasterLensContradictions = vi.fn()
const upsertLensForType = vi.fn()
const insertLensVersion = vi.fn()
const getCurrentLensVersion = vi.fn()

vi.mock('@/lib/ai', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai')>('@/lib/ai')
  return { ...actual, callOpenRouter: (...a: unknown[]) => callOpenRouter(...a) }
})
vi.mock('@/lib/clients/master-lens-coherence', () => ({
  resolveMasterLensContradictions: (...a: unknown[]) => resolveMasterLensContradictions(...a),
}))
vi.mock('@/lib/clients/lens-persistence', () => ({
  upsertLensForType: (...a: unknown[]) => upsertLensForType(...a),
  insertLensVersion: (...a: unknown[]) => insertLensVersion(...a),
  getCurrentLensVersion: (...a: unknown[]) => getCurrentLensVersion(...a),
}))

import { generateMasterLensForClient } from '@/lib/clients/master-lens-generator'

/**
 * ENG-477 — the coherence pass must reach the STORED document.
 *
 * The first draft of this change computed the repaired text and then persisted `aiOutput` anyway.
 * Everything looked right — the pass ran, its result was logged, the code read as correct — and the
 * repair was thrown away one line later. That is the "looks correct, does nothing" shape this repo
 * keeps recording, and no test of the coherence function itself would have caught it: that function
 * was fine.
 *
 * So this asserts the SEAM. The coherence module is mocked to return a distinguishable document,
 * and both the returned value and the persisted payload are checked — they are separate code paths,
 * and only the persisted one is ever read by the writer.
 */

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const USER_ID = '22222222-2222-2222-2222-222222222222'

/**
 * The real fixture from `master-lens-generator.test.ts` — the validator is NOT mocked here, and an
 * invented document that fails it would make every case in this file a validation_error.
 */
const GENERATED = `# Acme — Brand Voice & Editorial Profile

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

const COHERENT = GENERATED.replace('Acme writes confidently.', 'Acme writes confidently and consistently.')

const CLIENT_META = {
  publication_name: 'Acme',
  editorial_owner_name: null,
  interview_date: null,
  am_name: null,
  sample_count: 3,
  primary_beats: [],
  next_refresh_due: null,
}

function buildClient() {
  const chain: Record<string, unknown> = {}
  chain.select = () => chain
  chain.eq = () => chain
  chain.order = () => chain
  chain.limit = () => chain
  chain.maybeSingle = async () => ({ data: null, error: null })
  chain.update = () => ({ eq: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }) })
  return { from: () => chain } as never
}

beforeEach(() => {
  vi.clearAllMocks()
  callOpenRouter.mockReset()
  callOpenRouter.mockResolvedValue(GENERATED)
  upsertLensForType.mockResolvedValue({ lensId: 'lens-1' })
  insertLensVersion.mockResolvedValue({
    versionId: 'version-1',
    versionNumber: 1,
    jsonPayload: {},
  })
  getCurrentLensVersion
    .mockResolvedValueOnce({
      lensId: 'sample',
      versionId: 'sv',
      versionNumber: 1,
      jsonPayload: { sample_lens_md: '# sample' },
    })
    .mockResolvedValueOnce({
      lensId: 'qa',
      versionId: 'qv',
      versionNumber: 1,
      jsonPayload: { qa_lens_md: '# qa' },
    })
    .mockResolvedValue(null)
})

const generate = () =>
  generateMasterLensForClient(buildClient(), {
    workspaceId: WORKSPACE_ID,
    workspaceName: 'Acme',
    createdByUserId: USER_ID,
    clientMetadata: CLIENT_META,
  })

describe('the coherence pass reaches the stored document', () => {
  it('is actually called, with the generated markdown', async () => {
    resolveMasterLensContradictions.mockResolvedValue({ markdown: COHERENT, status: 'repaired' })

    await generate()

    expect(resolveMasterLensContradictions).toHaveBeenCalledWith(GENERATED)
  })

  it('RETURNS the coherent text, not the raw generation', async () => {
    resolveMasterLensContradictions.mockResolvedValue({ markdown: COHERENT, status: 'repaired' })

    const result = await generate()

    expect(result.status).toBe('ok')
    if (result.status === 'ok') expect(result.masterLensMd).toBe(COHERENT)
  })

  it('PERSISTS the coherent text — the path the writer actually reads', async () => {
    resolveMasterLensContradictions.mockResolvedValue({ markdown: COHERENT, status: 'repaired' })

    await generate()

    const persisted = insertLensVersion.mock.calls.at(-1)?.[1] as {
      jsonPayload?: { master_lens_md?: string }
    }
    expect(persisted?.jsonPayload?.master_lens_md).toBe(COHERENT)
  })

  it('persists the GENERATED text when the pass found nothing to change', async () => {
    resolveMasterLensContradictions.mockResolvedValue({ markdown: GENERATED, status: 'unchanged' })

    await generate()

    const persisted = insertLensVersion.mock.calls.at(-1)?.[1] as {
      jsonPayload?: { master_lens_md?: string }
    }
    expect(persisted?.jsonPayload?.master_lens_md).toBe(GENERATED)
  })

  it('still succeeds, with the generated text, when the pass was skipped', async () => {
    // Fail-open at the seam as well as inside the pass: a skipped check must never turn a completed
    // generation into a failure.
    resolveMasterLensContradictions.mockResolvedValue({
      markdown: GENERATED,
      status: 'skipped_failed',
    })

    const result = await generate()

    expect(result.status).toBe('ok')
    if (result.status === 'ok') expect(result.masterLensMd).toBe(GENERATED)
  })

  it('runs AFTER structural validation, so a broken generation fails fast', async () => {
    // Spending a model call trying to repair a structurally broken generation would only delay the
    // error the operator needs to see.
    callOpenRouter.mockResolvedValue('# Not a master lens')

    const result = await generate()

    expect(result.status).toBe('validation_error')
    expect(resolveMasterLensContradictions).not.toHaveBeenCalled()
  })
})
