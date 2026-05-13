/**
 * Route-boundary tests for `POST /api/clients/[workspaceId]/sample-lens/[lensId]/save` (U3).
 *
 * Saver helper behaviour is covered in
 * `__tests__/lib/clients/sample-lens-saver.test.ts`. These tests focus on the
 * route's wiring: auth, staff-session mapping, body validation, section-CAS
 * integration (H1-bounded), and discriminator-to-HTTP mapping. Sample-lens save
 * is section-only — there is no whole-document path and no `is_definitive`
 * concept.
 *
 * Real (not mocked):
 *   - `@/lib/clients/sample-lens-parser` (pure functions — slice/replace,
 *     H1 boundaries)
 *   - `@/lib/api/validate-body` (pure validators)
 *
 * Mocked:
 *   - `@/lib/supabase/server` → createClient (for auth.getUser)
 *   - `@/lib/workspace/staff-workspace-client` → createStaffWorkspaceSession
 *   - `@/lib/clients/sample-lens-saver` → saveSampleLens
 *   - `@/lib/clients/lens-persistence` → getCurrentLensVersion
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
  createServiceClient: vi.fn(),
}))

vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<
    typeof import('@/lib/workspace/staff-workspace-client')
  >('@/lib/workspace/staff-workspace-client')
  return {
    ...actual,
    createStaffWorkspaceSession: vi.fn(),
  }
})

vi.mock('@/lib/clients/sample-lens-saver', () => ({
  saveSampleLens: vi.fn(),
}))

vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { saveSampleLens } from '@/lib/clients/sample-lens-saver'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import { getSampleSectionSlice } from '@/lib/clients/sample-lens-parser'
import { POST } from '@/app/api/clients/[workspaceId]/sample-lens/[lensId]/save/route'

// ─── Constants ──────────────────────────────────────────────────────────────
const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const LENS_ID = '22222222-2222-2222-2222-222222222222'
const VERSION_ID = '33333333-3333-3333-3333-333333333333'

// Realistic sample-lens markdown — six `# H1` sections matching the canonical
// SAMPLE_LENS_SECTIONS list, modeled after the fixture in
// `__tests__/lib/clients/sample-lens-parser.test.ts`. The REAL parser
// (`getSampleSectionSlice` / `replaceSampleSectionSlice`) runs against this
// document during the section-CAS path, so the test exercises the actual
// slicer behaviour (H1 boundaries, not H2).
const FULL_MD = `# Brand Voice & Personality

### Observed patterns
- Sharp tone: "We don't bury the lede." [sample 1]

### Signals & Uncertainties
- **Observed:** confident voice.

# Target Audience

### Observed patterns
- Operator-focused: "for builders." [sample 2]

# Topics Covered

Business, tech.

# Tone & Style

Punchy.

# Editorial Perspective

Follow the money.

# Content Goals

Help readers act.
`

// The exact slice the REAL parser returns for the Brand Voice section. We
// compute it via the parser itself so any change in whitespace handling is
// reflected here automatically — drift would otherwise show up as a 409
// instead of the expected 200 in the happy-path test.
const BRAND_VOICE_SLICE = getSampleSectionSlice(
  FULL_MD,
  'Brand Voice & Personality',
) as string

// ─── Helpers ────────────────────────────────────────────────────────────────
const getUser = vi.fn()

function buildRequest(body: unknown): NextRequest {
  return new NextRequest(
    `http://localhost/api/clients/${WORKSPACE_ID}/sample-lens/${LENS_ID}/save`,
    {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    },
  )
}

const PARAMS = {
  params: Promise.resolve({
    workspaceId: WORKSPACE_ID,
    lensId: LENS_ID,
  }),
}

/** Set the staff-session mock to the OK branch with a sentinel client. */
function setStaffSessionOk() {
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspace: { id: WORKSPACE_ID } as never,
    client: { __sentinel: 'staff-client' } as never,
    workspaceId: WORKSPACE_ID,
  })
}

/** Stub the lens-persistence call for the section-CAS path. */
function stubCurrentLens(
  opts: {
    versionNumber?: number
    lensId?: string
    markdown?: string | null
  } = {},
) {
  const md = opts.markdown === undefined ? FULL_MD : opts.markdown
  vi.mocked(getCurrentLensVersion).mockResolvedValue({
    lensId: opts.lensId ?? LENS_ID,
    versionId: VERSION_ID,
    versionNumber: opts.versionNumber ?? 7,
    jsonPayload: md === null ? {} : { sample_lens_md: md },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockImplementation(
    async () => ({ auth: { getUser } }) as never,
  )
  getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('POST /api/clients/[workspaceId]/sample-lens/[lensId]/save', () => {
  describe('auth + staff gate', () => {
    it('401 when not authenticated', async () => {
      getUser.mockResolvedValue({ data: { user: null } })

      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          previousSlice: 'x',
          newSlice: 'y',
        }),
        PARAMS,
      )

      expect(res.status).toBe(401)
      expect(await res.json()).toEqual({ error: 'Unauthorized' })
      expect(createStaffWorkspaceSession).not.toHaveBeenCalled()
    })

    it('403 when caller is not staff (via staffSessionErrorResponse)', async () => {
      vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
        ok: false,
        reason: 'not_staff',
      })

      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          previousSlice: 'x',
          newSlice: 'y',
        }),
        PARAMS,
      )

      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({
        error: 'Workspace not found or staff access denied',
      })
      expect(saveSampleLens).not.toHaveBeenCalled()
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('body validation', () => {
    beforeEach(() => {
      setStaffSessionOk()
    })

    it('400 invalid_body when sectionName missing', async () => {
      const res = await POST(
        buildRequest({ previousSlice: 'foo', newSlice: 'bar' }),
        PARAMS,
      )

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toBe('invalid_body')
      expect(body.details.missing).toContain('sectionName')
      expect(body.details.wrong_type).toEqual([])
      expect(saveSampleLens).not.toHaveBeenCalled()
    })

    it('400 invalid_body when previousSlice missing', async () => {
      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          newSlice: 'bar',
        }),
        PARAMS,
      )

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toBe('invalid_body')
      expect(body.details.missing).toContain('previousSlice')
    })

    it('400 invalid_body when newSlice is the wrong type', async () => {
      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          previousSlice: 'foo',
          newSlice: 42,
        }),
        PARAMS,
      )

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toBe('invalid_body')
      expect(body.details.wrong_type).toContain('newSlice')
      expect(body.details.missing).toEqual([])
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('preflight (current version + section CAS)', () => {
    beforeEach(() => {
      setStaffSessionOk()
    })

    it('404 when getCurrentLensVersion returns null', async () => {
      vi.mocked(getCurrentLensVersion).mockResolvedValue(null)

      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          previousSlice: BRAND_VOICE_SLICE,
          newSlice: 'new body',
        }),
        PARAMS,
      )

      expect(res.status).toBe(404)
      const body = await res.json()
      expect(body.error).toMatch(/no current version/i)
      expect(saveSampleLens).not.toHaveBeenCalled()
    })

    it('404 when the lensId in the URL does not match the workspace current lens', async () => {
      stubCurrentLens({ lensId: 'different-lens-id' })

      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          previousSlice: BRAND_VOICE_SLICE,
          newSlice: 'new body',
        }),
        PARAMS,
      )

      expect(res.status).toBe(404)
      expect(saveSampleLens).not.toHaveBeenCalled()
    })

    it('404 with { error: section_not_found, sectionName } when section is not in markdown', async () => {
      stubCurrentLens()

      const res = await POST(
        buildRequest({
          sectionName: 'Nonexistent Section',
          previousSlice: 'whatever',
          newSlice: 'new body',
        }),
        PARAMS,
      )

      expect(res.status).toBe(404)
      const body = await res.json()
      expect(body.error).toBe('section_not_found')
      expect(body.sectionName).toBe('Nonexistent Section')
      expect(saveSampleLens).not.toHaveBeenCalled()
    })

    it('409 with { error: section_stale, currentSlice, currentVersion } on upfront section-CAS lose', async () => {
      stubCurrentLens({ versionNumber: 7 })

      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          previousSlice: 'stale-client-text-that-does-not-match',
          newSlice: 'new body',
        }),
        PARAMS,
      )

      expect(res.status).toBe(409)
      const body = await res.json()
      expect(body.error).toBe('section_stale')
      expect(body.currentVersion).toBe(7)
      // currentSlice is what the REAL parser returns for the section.
      expect(body.currentSlice).toBe(BRAND_VOICE_SLICE)
      expect(saveSampleLens).not.toHaveBeenCalled()
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('parser guard', () => {
    beforeEach(() => {
      setStaffSessionOk()
    })

    it('422 when newSlice contains a `# H1` line (SampleSliceContainsH1Error)', async () => {
      stubCurrentLens()

      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          previousSlice: BRAND_VOICE_SLICE,
          // A literal `# Foo` line would re-partition section boundaries on
          // the next round-trip — the slicer guards against it.
          newSlice: 'Some prose\n\n# Foo\n\nMore prose',
        }),
        PARAMS,
      )

      expect(res.status).toBe(422)
      const body = await res.json()
      expect(body.error).toMatch(/`#` H1 line/)
      expect(saveSampleLens).not.toHaveBeenCalled()
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('saver race recovery', () => {
    beforeEach(() => {
      setStaffSessionOk()
    })

    it('200 happy path: section CAS passes → saver succeeds → returns version envelope', async () => {
      stubCurrentLens({ versionNumber: 7 })
      vi.mocked(saveSampleLens).mockResolvedValue({
        status: 'ok',
        versionId: VERSION_ID,
        versionNumber: 8,
        sampleLensMd: 'whatever-the-saver-returned',
      })

      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          previousSlice: BRAND_VOICE_SLICE,
          newSlice: '\nUpdated brand voice paragraph.\n\n',
        }),
        PARAMS,
      )

      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        version_id: VERSION_ID,
        version_number: 8,
        sample_lens_md: 'whatever-the-saver-returned',
      })

      // The saver received the expectedVersion that came from the current
      // lens read (not the request — section-CAS bodies have no
      // expected_version field), and the lensType used in the preflight is
      // 'sample'.
      expect(getCurrentLensVersion).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          workspaceId: WORKSPACE_ID,
          lensType: 'sample',
        }),
      )
      expect(saveSampleLens).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          expectedVersion: 7,
          workspaceId: WORKSPACE_ID,
          lensId: LENS_ID,
          changedByUserId: STAFF_USER_ID,
        }),
      )
    })

    it('409 section_stale on post-saver race (saver returns stale; route re-fetches latest slice)', async () => {
      // Initial preflight: version 7, FULL_MD.
      // Post-saver race: re-fetch returns version 9 and a markdown where the
      // Brand Voice section's body has changed.
      const RACED_MD = FULL_MD.replace(
        '- Sharp tone: "We don\'t bury the lede." [sample 1]',
        '- A racing writer rewrote this bullet.',
      )
      const RACED_SLICE = getSampleSectionSlice(
        RACED_MD,
        'Brand Voice & Personality',
      ) as string

      // The route calls getCurrentLensVersion twice — once upfront, once
      // after the saver returns stale. Sequence the mock so the second call
      // sees the post-race state.
      vi.mocked(getCurrentLensVersion)
        .mockResolvedValueOnce({
          lensId: LENS_ID,
          versionId: VERSION_ID,
          versionNumber: 7,
          jsonPayload: { sample_lens_md: FULL_MD },
        })
        .mockResolvedValueOnce({
          lensId: LENS_ID,
          versionId: 'new-version-id',
          versionNumber: 9,
          jsonPayload: { sample_lens_md: RACED_MD },
        })

      vi.mocked(saveSampleLens).mockResolvedValue({
        status: 'stale',
        currentVersion: 9,
      })

      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          previousSlice: BRAND_VOICE_SLICE,
          newSlice: '\nWhatever the AM tried to write.\n\n',
        }),
        PARAMS,
      )

      expect(res.status).toBe(409)
      const body = await res.json()
      expect(body.error).toBe('section_stale')
      expect(body.currentVersion).toBe(9)
      expect(body.currentSlice).toBe(RACED_SLICE)
    })
  })
})
