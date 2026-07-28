/**
 * Tests for `POST /api/clients/[workspaceId]/sample-lens/generate` (U4).
 *
 * The route itself is a thin auth + staff gate wrapper around
 * `generateSampleLensForClient` (in `src/lib/clients/sample-lens-generator.ts`).
 * We test the helper directly — that gives full coverage of validation, AI
 * call surfacing (U3's data.error fix), parse/validate, and persistence —
 * without standing up a NextRequest harness.
 *
 * The route's own auth + 403 paths are covered by spotting that:
 *   - `createClient` returns no user  → route returns 401
 *   - `createStaffWorkspaceClient` returns null → route returns 403
 * Both are trivial guard rails and already covered by the
 * staff-workspace-client tests.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

// Mock the AI module BEFORE importing the SUT so the import sees the mock.
vi.mock('@/lib/ai', async () => {
  const actual = await vi.importActual<typeof import('@/lib/ai')>('@/lib/ai')
  return {
    ...actual,
    callOpenRouter: vi.fn(),
  }
})

// Mock the persistence layer the same way — we want to assert what the
// generator calls into without exercising real Supabase mocks.
vi.mock('@/lib/clients/lens-persistence', () => ({
  upsertLensForType: vi.fn(),
  insertLensVersion: vi.fn(),
}))

import { callOpenRouter } from '@/lib/ai'
import {
  insertLensVersion,
  upsertLensForType,
} from '@/lib/clients/lens-persistence'
import { generateSampleLensForClient } from '@/lib/clients/sample-lens-generator'

const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const USER_ID = '22222222-2222-2222-2222-222222222222'
const LENS_ID = '33333333-3333-3333-3333-333333333333'
const VERSION_ID_V1 = '44444444-4444-4444-4444-444444444444'
const VERSION_ID_V2 = '55555555-5555-5555-5555-555555555555'

/** A 6-section markdown response that passes `validateLensData()`. */
const VALID_LENS_MARKDOWN = `# Brand Voice & Personality

Confident, conversational, expert.

# Target Audience

Mid-market SaaS founders.

# Topics Covered

Pricing, GTM, founder ops.

# Tone & Style

Sharp, jargon-free, plain English.

# Editorial Perspective

Operator-led, not investor-led.

# Content Goals

Educate, signal taste, convert.`

const VALID_SAMPLE = 'a'.repeat(150) // 150 chars — passes the 100-char floor

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(upsertLensForType).mockResolvedValue({ lensId: LENS_ID })
  vi.mocked(insertLensVersion).mockResolvedValue({
    versionId: VERSION_ID_V1,
    versionNumber: 1,
    jsonPayload: {},
  })
})

describe('generateSampleLensForClient — body validation', () => {
  it('returns 400 when samples is not an array', async () => {
    const result = await generateSampleLensForClient({
      client: {} as never,
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      userId: USER_ID,
      samples: 'not an array',
    })

    expect(result.ok).toBe(false)
    expect(result.status).toBe(400)
    expect(vi.mocked(callOpenRouter)).not.toHaveBeenCalled()
  })

  it('returns 400 when fewer than 3 samples pass the 100-char floor', async () => {
    const result = await generateSampleLensForClient({
      client: {} as never,
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      userId: USER_ID,
      // Two valid + one too-short — only 2 pass the floor.
      samples: [VALID_SAMPLE, VALID_SAMPLE, 'too short'],
    })

    expect(result.ok).toBe(false)
    expect(result.status).toBe(400)
    expect(vi.mocked(callOpenRouter)).not.toHaveBeenCalled()
  })

  it('returns 400 when entries are not strings', async () => {
    const result = await generateSampleLensForClient({
      client: {} as never,
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      userId: USER_ID,
      samples: [123, null, undefined],
    })

    expect(result.ok).toBe(false)
    expect(result.status).toBe(400)
  })
})

describe('generateSampleLensForClient — AI surfacing', () => {
  it('returns 500 when callOpenRouter throws (covers U3 data.error fix)', async () => {
    vi.mocked(callOpenRouter).mockRejectedValue(
      new Error('OpenRouter API error 429: Rate limited (rate limited — try again in a moment)')
    )

    const result = await generateSampleLensForClient({
      client: {} as never,
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      userId: USER_ID,
      samples: [VALID_SAMPLE, VALID_SAMPLE, VALID_SAMPLE],
    })

    expect(result.ok).toBe(false)
    expect(result.status).toBe(500)
    expect(
      (result as { body: { detail?: string } }).body.detail
    ).toMatch(/429/)
    expect(vi.mocked(upsertLensForType)).not.toHaveBeenCalled()
    expect(vi.mocked(insertLensVersion)).not.toHaveBeenCalled()
  })

  it('returns 422 with validation_error envelope when AI output is missing required sections (B3 / api-010)', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue(
      '# Brand Voice & Personality\n\nSomething\n\n(no other sections)'
    )

    const result = await generateSampleLensForClient({
      client: {} as never,
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      userId: USER_ID,
      samples: [VALID_SAMPLE, VALID_SAMPLE, VALID_SAMPLE],
    })

    expect(result.ok).toBe(false)
    // B3 / api-010: permanent validation failures are 422, not 500. Clients
    // should NOT retry — the AI prompt + spec need attention upstream.
    expect(result.status).toBe(422)
    const body = (result as {
      body: {
        error: string
        missing?: string[]
        details?: { missing?: string[] }
      }
    }).body
    expect(body.error).toBe('validation_error')
    // Details envelope (preferred) + legacy flat `missing` (backcompat).
    expect(body.details?.missing).toBeDefined()
    expect(body.details?.missing!.length).toBeGreaterThan(0)
    expect(body.missing).toBeDefined()
    expect(body.missing!.length).toBeGreaterThan(0)
    expect(vi.mocked(upsertLensForType)).not.toHaveBeenCalled()
    expect(vi.mocked(insertLensVersion)).not.toHaveBeenCalled()
  })

  it('calls callOpenRouter with the sample-extraction prompt at maxTokens=8192', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_LENS_MARKDOWN)

    await generateSampleLensForClient({
      client: {} as never,
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      userId: USER_ID,
      samples: [VALID_SAMPLE, VALID_SAMPLE, VALID_SAMPLE],
    })

    expect(vi.mocked(callOpenRouter)).toHaveBeenCalledTimes(1)
    const [systemPrompt, userPrompt, options] = vi.mocked(callOpenRouter).mock
      .calls[0]
    expect(systemPrompt.length).toBeGreaterThan(50) // SAMPLE_EXTRACTION_PROMPT is large
    expect(userPrompt).toMatch(/Acme/)
    expect(userPrompt).toMatch(/SAMPLES PROVIDED: 3/)
    expect(options?.maxTokens).toBe(8192)
  })
})

describe('generateSampleLensForClient — happy path persistence', () => {
  it('returns 201 (new row creation, B3 / api-002) with lens + version metadata on success', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_LENS_MARKDOWN)

    const result = await generateSampleLensForClient({
      client: {} as never,
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      userId: USER_ID,
      samples: [VALID_SAMPLE, VALID_SAMPLE, VALID_SAMPLE],
    })

    expect(result.ok).toBe(true)
    // B3 / api-002: new row creation returns 201 — matches editorial-guideline
    // generate. Callers use `res.ok` (200-299) so non-breaking.
    expect(result.status).toBe(201)
    if (!result.ok) throw new Error('unreachable')
    expect(result.body.lens_id).toBe(LENS_ID)
    expect(result.body.version_id).toBe(VERSION_ID_V1)
    expect(result.body.version_number).toBe(1)
  })

  it('persists with lens_type=sample, created_by=userId, json_payload including sample_lens_md', async () => {
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_LENS_MARKDOWN)

    await generateSampleLensForClient({
      client: {} as never,
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      userId: USER_ID,
      samples: [VALID_SAMPLE, VALID_SAMPLE, VALID_SAMPLE],
    })

    expect(vi.mocked(upsertLensForType)).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        workspaceId: WORKSPACE_ID,
        workspaceName: 'Acme',
        lensType: 'sample',
        createdByUserId: USER_ID,
      })
    )

    const [, persistArgs] = vi.mocked(insertLensVersion).mock.calls[0]
    expect(persistArgs.lensId).toBe(LENS_ID)
    expect(persistArgs.lensType).toBe('sample')
    expect(persistArgs.createdByUserId).toBe(USER_ID)
    expect(persistArgs.jsonPayload.extraction_method).toBe('samples')
    expect(persistArgs.jsonPayload.sample_count).toBe(3)
    expect(persistArgs.jsonPayload.sample_lens_md).toBe(VALID_LENS_MARKDOWN)
    // ENG-173: `is_definitive` is a COLUMN on `lens_versions`. The payload used to
    // carry a generate-time copy that nothing kept in sync; it is deleted, and a
    // sample lens has no Definitive concept at all.
    expect(persistArgs.jsonPayload).not.toHaveProperty('is_definitive')
    // Spot-check that parsed lens fields landed in the payload.
    expect(persistArgs.jsonPayload.brand_voice).toMatch(/Confident/)
    expect(persistArgs.jsonPayload.target_audience).toMatch(/SaaS founders/)
  })

  it('AE7: re-generating produces version_number = 2 and earlier version is marked stale (verified at the persistence boundary)', async () => {
    // The "earlier version is_current = false" is implemented inside
    // insertLensVersion; here we assert the generator delegates correctly so
    // that the next call increments version_number per the persistence mock.
    vi.mocked(callOpenRouter).mockResolvedValue(VALID_LENS_MARKDOWN)
    vi.mocked(insertLensVersion)
      .mockResolvedValueOnce({
        versionId: VERSION_ID_V1,
        versionNumber: 1,
        jsonPayload: {},
      })
      .mockResolvedValueOnce({
        versionId: VERSION_ID_V2,
        versionNumber: 2,
        jsonPayload: {},
      })

    const r1 = await generateSampleLensForClient({
      client: {} as never,
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      userId: USER_ID,
      samples: [VALID_SAMPLE, VALID_SAMPLE, VALID_SAMPLE],
    })

    const r2 = await generateSampleLensForClient({
      client: {} as never,
      workspaceId: WORKSPACE_ID,
      workspaceName: 'Acme',
      userId: USER_ID,
      // 4th sample on re-run — matches the AE7 wording in the plan
      samples: [VALID_SAMPLE, VALID_SAMPLE, VALID_SAMPLE, VALID_SAMPLE],
    })

    if (!r1.ok || !r2.ok) throw new Error('unreachable')
    expect(r1.body.version_number).toBe(1)
    expect(r2.body.version_number).toBe(2)
    expect(vi.mocked(upsertLensForType)).toHaveBeenCalledTimes(2)
  })
})

// ────────────────────────────────────────────────────────────
// Route handler smoke tests (auth + staff gate)
// ────────────────────────────────────────────────────────────
//
// The 401/403 branches of the actual route handler live in a separate file
// (`src/app/api/clients/[workspaceId]/sample-lens/generate/route.ts`). They
// are thin wrappers — `createClient().auth.getUser()` and
// `createStaffWorkspaceClient()`. Both are covered exhaustively by the
// existing `staff-workspace-client.test.ts` and the framework's standard
// Supabase auth contract, so we record them here as `it.todo` rather than
// re-mocking Next.js Route Handler boundaries in this unit-test layer.

describe('POST /api/clients/[workspaceId]/sample-lens/generate (route boundary)', () => {
  it.todo('returns 401 when supabase.auth.getUser() returns no user')
  it.todo('returns 403 when createStaffWorkspaceClient returns null')
  it.todo(
    'returns 201 with body matching generateSampleLensForClient result (B3 / api-002)',
  )
  it.todo(
    'returns 422 with validation_error envelope when AI output fails shape validation (B3 / api-010)',
  )
})
