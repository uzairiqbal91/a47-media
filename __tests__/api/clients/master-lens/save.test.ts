/**
 * Route-boundary tests for `POST /api/clients/[workspaceId]/master-lens/[lensId]/save` (U7).
 *
 * Saver helper behaviour is covered in
 * `__tests__/lib/clients/master-lens-saver.test.ts`. These tests focus on the
 * route's wiring: auth, staff-session mapping, body validation, section-CAS
 * integration, and discriminator-to-HTTP mapping.
 *
 * Real (not mocked):
 *   - `@/lib/clients/master-lens-parser` (pure functions — slice/replace)
 *   - `@/lib/api/validate-body` (pure validators)
 *
 * Mocked:
 *   - `@/lib/supabase/server` → createClient (for auth.getUser)
 *   - `@/lib/workspace/staff-workspace-client` → createStaffWorkspaceSession
 *   - `@/lib/clients/master-lens-saver` → saveMasterLens
 *   - `@/lib/clients/lens-persistence` → getCurrentLensVersion, getMasterLensMarkdown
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

vi.mock('@/lib/clients/master-lens-saver', () => ({
  saveMasterLens: vi.fn(),
}))

vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: vi.fn(),
  getMasterLensMarkdown: vi.fn(),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { saveMasterLens } from '@/lib/clients/master-lens-saver'
import {
  getCurrentLensVersion,
  getMasterLensMarkdown,
} from '@/lib/clients/lens-persistence'
import { POST } from '@/app/api/clients/[workspaceId]/master-lens/[lensId]/save/route'

// ─── Constants ──────────────────────────────────────────────────────────────
const STAFF_USER_ID = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const WORKSPACE_ID = '11111111-1111-1111-1111-111111111111'
const LENS_ID = '22222222-2222-2222-2222-222222222222'
const VERSION_ID = '33333333-3333-3333-3333-333333333333'

// Realistic master-lens markdown with multiple H2 sections so the REAL
// parser (`getSectionSlice` / `replaceSectionSlice`) can act on it.
// Modeled after the May 2026 prompt fixture in master-lens-parser.test.ts.
const FULL_MD = `# Acme Daily — Brand Voice & Editorial Profile

> **Card Summary**
> - **Tone:** Sharp, plain
> - **Topics:** Business · Tech · Markets
> - **Audience:** Mid-market operators
> - **Editorial perspective:** Follow the money
> - **Primary success metric:** Forward to a colleague
> - **Summary:** Operator-grade business intelligence.

---

## Brand Voice & Personality

> "We don't bury the lede."
> — Sarah, onboarding interview

Acme is confident and conversational. Voice paragraph one.

---

## Target Audience

> "Mid-market operators."
> — Sarah, onboarding interview

Operators making decisions on real spend.

---

## Topics Covered

Business, technology, markets.
`

// The verbatim slice (body after the `## Brand Voice & Personality` header,
// up to the next `## ` header) computed from FULL_MD. Kept as a constant so
// the section-CAS happy-path test matches what `getSectionSlice` returns
// exactly — drift here will show up as a 409 instead of a 200. The slicer
// skips the single newline immediately after the H2 header line, so this
// constant does NOT start with `\n`.
const BRAND_VOICE_SLICE = `> "We don't bury the lede."
> — Sarah, onboarding interview

Acme is confident and conversational. Voice paragraph one.

---

`

// ─── Helpers ────────────────────────────────────────────────────────────────
const getUser = vi.fn()

function buildRequest(body: unknown): NextRequest {
  return new NextRequest(
    `http://localhost/api/clients/${WORKSPACE_ID}/master-lens/${LENS_ID}/save`,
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

/** Stub the lens-persistence pair for the section-CAS path. */
function stubCurrentLens(opts: {
  versionNumber?: number
  lensId?: string
  markdown?: string | null
} = {}) {
  vi.mocked(getCurrentLensVersion).mockResolvedValue({
    lensId: opts.lensId ?? LENS_ID,
    versionId: VERSION_ID,
    versionNumber: opts.versionNumber ?? 7,
    jsonPayload: { master_lens_md: opts.markdown ?? FULL_MD },
  })
  vi.mocked(getMasterLensMarkdown).mockReturnValue(opts.markdown ?? FULL_MD)
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(createClient).mockImplementation(
    async () => ({ auth: { getUser } }) as never,
  )
  getUser.mockResolvedValue({ data: { user: { id: STAFF_USER_ID } } })
})

// ─────────────────────────────────────────────────────────────────────────────
describe('POST /api/clients/[workspaceId]/master-lens/[lensId]/save', () => {
  describe('auth + staff gate', () => {
    it('401 when not authenticated', async () => {
      getUser.mockResolvedValue({ data: { user: null } })

      const res = await POST(
        buildRequest({ master_lens_md: 'x', expected_version: 1 }),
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
        buildRequest({ master_lens_md: 'x', expected_version: 1 }),
        PARAMS,
      )

      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({
        error: 'Workspace not found or staff access denied',
      })
    })

    it('403 when workspace is missing/archived (same envelope as not_staff)', async () => {
      vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
        ok: false,
        reason: 'workspace_not_found',
      })

      const res = await POST(
        buildRequest({ master_lens_md: 'x', expected_version: 1 }),
        PARAMS,
      )

      expect(res.status).toBe(403)
      expect(await res.json()).toEqual({
        error: 'Workspace not found or staff access denied',
      })
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('whole-document path — body validation', () => {
    beforeEach(() => {
      setStaffSessionOk()
    })

    it('400 invalid_body when master_lens_md missing', async () => {
      const res = await POST(buildRequest({ expected_version: 1 }), PARAMS)

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toBe('invalid_body')
      expect(body.details.missing).toEqual(['master_lens_md'])
      expect(body.details.wrong_type).toEqual([])
      expect(saveMasterLens).not.toHaveBeenCalled()
    })

    it('400 invalid_body when master_lens_md is wrong type', async () => {
      const res = await POST(
        buildRequest({ master_lens_md: 123, expected_version: 1 }),
        PARAMS,
      )

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toBe('invalid_body')
      expect(body.details.missing).toEqual([])
      expect(body.details.wrong_type).toEqual(['master_lens_md'])
    })

    it('400 invalid_body when expected_version missing', async () => {
      const res = await POST(
        buildRequest({ master_lens_md: '# Lens' }),
        PARAMS,
      )

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.details.missing).toEqual(['expected_version'])
    })

    it('400 invalid_body when expected_version is wrong type', async () => {
      const res = await POST(
        buildRequest({ master_lens_md: '# Lens', expected_version: 'one' }),
        PARAMS,
      )

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.details.wrong_type).toEqual(['expected_version'])
    })

    it('400 invalid_body when master_lens_md is empty/whitespace string', async () => {
      const res = await POST(
        buildRequest({ master_lens_md: '   ', expected_version: 1 }),
        PARAMS,
      )

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toBe('invalid_body')
      // Empty-string branch reports as wrong_type with a message.
      expect(body.details.wrong_type).toEqual(['master_lens_md'])
      expect(body.details.message).toBeTruthy()
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('whole-document path — saver result mapping', () => {
    beforeEach(() => {
      setStaffSessionOk()
    })

    it('404 when saver returns not_found (lens has no current version)', async () => {
      vi.mocked(saveMasterLens).mockResolvedValue({ status: 'not_found' })

      const res = await POST(
        buildRequest({ master_lens_md: '# Lens', expected_version: 1 }),
        PARAMS,
      )

      expect(res.status).toBe(404)
      const body = await res.json()
      expect(body.error).toMatch(/no current version/i)
    })

    it('409 with { error: stale, currentVersion } on whole-doc CAS lose', async () => {
      vi.mocked(saveMasterLens).mockResolvedValue({
        status: 'stale',
        currentVersion: 9,
      })

      const res = await POST(
        buildRequest({ master_lens_md: '# Lens', expected_version: 7 }),
        PARAMS,
      )

      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: 'stale', currentVersion: 9 })
    })

    it('422 when saver returns validation_error (missing required components)', async () => {
      vi.mocked(saveMasterLens).mockResolvedValue({
        status: 'validation_error',
        missing: ['## Brand Voice & Personality', '## Target Audience'],
      })

      const res = await POST(
        buildRequest({ master_lens_md: '# Lens', expected_version: 1 }),
        PARAMS,
      )

      expect(res.status).toBe(422)
      const body = await res.json()
      expect(body.error).toMatch(/missing required structural components/i)
      expect(body.missing).toEqual([
        '## Brand Voice & Personality',
        '## Target Audience',
      ])
    })

    it('200 happy path returns { version_id, version_number, master_lens_md, is_definitive }', async () => {
      vi.mocked(saveMasterLens).mockResolvedValue({
        status: 'ok',
        versionId: VERSION_ID,
        versionNumber: 8,
        masterLensMd: FULL_MD,
        isDefinitive: true,
      })

      const res = await POST(
        buildRequest({ master_lens_md: FULL_MD, expected_version: 7 }),
        PARAMS,
      )

      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        version_id: VERSION_ID,
        version_number: 8,
        master_lens_md: FULL_MD,
        is_definitive: true,
      })

      // Sanity-check the route passed the right params through to the saver.
      expect(saveMasterLens).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          workspaceId: WORKSPACE_ID,
          lensId: LENS_ID,
          expectedVersion: 7,
          masterLensMd: FULL_MD,
          changedByUserId: STAFF_USER_ID,
        }),
      )
    })

    it('200 returns is_definitive=false for a draft version', async () => {
      vi.mocked(saveMasterLens).mockResolvedValue({
        status: 'ok',
        versionId: VERSION_ID,
        versionNumber: 8,
        masterLensMd: FULL_MD,
        isDefinitive: false,
      })

      const res = await POST(
        buildRequest({ master_lens_md: FULL_MD, expected_version: 7 }),
        PARAMS,
      )

      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.is_definitive).toBe(false)
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('section-level path — body validation', () => {
    beforeEach(() => {
      setStaffSessionOk()
    })

    it('400 invalid_body when previousSlice missing in section body', async () => {
      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          newSlice: 'new text',
        }),
        PARAMS,
      )

      expect(res.status).toBe(400)
      const body = await res.json()
      expect(body.error).toBe('invalid_body')
      expect(body.details.missing).toContain('previousSlice')
    })

    it('400 invalid_body when newSlice is wrong type', async () => {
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
      expect(body.details.wrong_type).toContain('newSlice')
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('section-level path — preflight (current version + section CAS)', () => {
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
      expect(saveMasterLens).not.toHaveBeenCalled()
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
      expect(saveMasterLens).not.toHaveBeenCalled()
    })

    it('404 when the current version has no markdown payload', async () => {
      vi.mocked(getCurrentLensVersion).mockResolvedValue({
        lensId: LENS_ID,
        versionId: VERSION_ID,
        versionNumber: 7,
        jsonPayload: {},
      })
      vi.mocked(getMasterLensMarkdown).mockReturnValue(null)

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
      expect(body.error).toMatch(/no markdown/i)
    })

    it('404 with { error: section_not_found, sectionName } when section not in markdown', async () => {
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
      // The currentSlice is the REAL parser's output for the Brand Voice section.
      expect(body.currentSlice).toBe(BRAND_VOICE_SLICE)
      expect(saveMasterLens).not.toHaveBeenCalled()
    })

    it('422 when newSlice contains a `## H2` line (SliceContainsH2Error)', async () => {
      stubCurrentLens()

      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          previousSlice: BRAND_VOICE_SLICE,
          // The literal `## Foo` line would re-partition section boundaries
          // on the next round-trip — the slicer guards against it.
          newSlice: 'Some prose\n\n## Foo\n\nMore prose',
        }),
        PARAMS,
      )

      expect(res.status).toBe(422)
      const body = await res.json()
      expect(body.error).toMatch(/`##` line/)
      expect(saveMasterLens).not.toHaveBeenCalled()
    })
  })

  // ──────────────────────────────────────────────────────────────────────────
  describe('section-level path — saver race recovery', () => {
    beforeEach(() => {
      setStaffSessionOk()
    })

    it('200 happy path: section CAS passes → saver succeeds → returns version envelope', async () => {
      stubCurrentLens({ versionNumber: 7 })
      vi.mocked(saveMasterLens).mockResolvedValue({
        status: 'ok',
        versionId: VERSION_ID,
        versionNumber: 8,
        masterLensMd: 'whatever-the-saver-returned',
        isDefinitive: false,
      })

      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          previousSlice: BRAND_VOICE_SLICE,
          newSlice: '\n\nUpdated brand voice paragraph.\n\n',
        }),
        PARAMS,
      )

      expect(res.status).toBe(200)
      expect(await res.json()).toEqual({
        version_id: VERSION_ID,
        version_number: 8,
        master_lens_md: 'whatever-the-saver-returned',
        is_definitive: false,
      })

      // The saver received the expectedVersion that came from the current
      // lens read (not the request — section-CAS bodies have no
      // expected_version field).
      expect(saveMasterLens).toHaveBeenCalledWith(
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
      // Initial preflight: version 7, FULL_MD with Brand Voice section.
      // Post-saver race: re-fetch returns version 9 and a markdown where
      // the Brand Voice section's body has changed.
      const RACED_MD = FULL_MD.replace(
        'Acme is confident and conversational. Voice paragraph one.',
        'A racing writer rewrote this paragraph.',
      )
      const RACED_SLICE = `> "We don't bury the lede."
> — Sarah, onboarding interview

A racing writer rewrote this paragraph.

---

`

      // The route calls getCurrentLensVersion twice — once upfront, once
      // after the saver returns stale. Sequence the mock to return the
      // initial state first, then the post-race state.
      vi.mocked(getCurrentLensVersion)
        .mockResolvedValueOnce({
          lensId: LENS_ID,
          versionId: VERSION_ID,
          versionNumber: 7,
          jsonPayload: { master_lens_md: FULL_MD },
        })
        .mockResolvedValueOnce({
          lensId: LENS_ID,
          versionId: 'new-version-id',
          versionNumber: 9,
          jsonPayload: { master_lens_md: RACED_MD },
        })
      vi.mocked(getMasterLensMarkdown)
        .mockReturnValueOnce(FULL_MD)
        .mockReturnValueOnce(RACED_MD)

      vi.mocked(saveMasterLens).mockResolvedValue({
        status: 'stale',
        currentVersion: 9,
      })

      const res = await POST(
        buildRequest({
          sectionName: 'Brand Voice & Personality',
          previousSlice: BRAND_VOICE_SLICE,
          newSlice: '\n\nWhatever the AM tried to write.\n\n',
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
