/**
 * ENG-404 U12/U13 — route boundary for the lens review surfaces.
 *
 * Every one of these routes reads or edits a client's voice document, so the first assertion for
 * each is the same: a caller who is not staff for this workspace gets nothing. The rest is the
 * mapping from a lib discriminator to an HTTP status an operator can act on — `lens_changed` in
 * particular has to be a 409 with a sentence, not a generic 500, because the correct response is
 * "re-run the review" and only the copy says so.
 *
 * Mocked: the staff session helper, the auth client, and the three libs. The libs' own behaviour is
 * covered in `src/lib/clients/__tests__/lens-review-*.test.ts`.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  getUser: vi.fn(),
  createStaffWorkspaceSession: vi.fn(),
  enqueueLensReview: vi.fn(),
  listLensReviewRuns: vi.fn(),
  findRunningLensReview: vi.fn(),
  applyLensReview: vi.fn(),
  recordFindingDecision: vi.fn(),
  findWorkspaceMasterLensId: vi.fn(),
  resolveApprovedLensVersion: vi.fn(),
  // ENG-477 — the draft path resolves its own version, because `awaiting_promotion` carries
  // `version: null` by design.
  getCurrentLensVersion: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: mocks.getUser } })),
}))
vi.mock('@/lib/workspace/staff-workspace-client', () => ({
  createStaffWorkspaceSession: mocks.createStaffWorkspaceSession,
  staffSessionErrorResponse: () =>
    new Response(JSON.stringify({ error: 'forbidden' }), { status: 403 }),
}))
vi.mock('@/lib/clients/enqueue-lens-review', () => ({ enqueueLensReview: mocks.enqueueLensReview }))
vi.mock('@/lib/clients/lens-review-reader', () => ({
  listLensReviewRuns: mocks.listLensReviewRuns,
  findRunningLensReview: mocks.findRunningLensReview,
}))
vi.mock('@/lib/clients/lens-review-apply', () => ({ applyLensReview: mocks.applyLensReview }))
vi.mock('@/lib/clients/lens-review-decisions', async () => {
  const actual = await vi.importActual<typeof import('@/lib/clients/lens-review-decisions')>(
    '@/lib/clients/lens-review-decisions',
  )
  return { ...actual, recordFindingDecision: mocks.recordFindingDecision }
})
vi.mock('@/lib/lens/approved-lens', () => ({
  findWorkspaceMasterLensId: mocks.findWorkspaceMasterLensId,
  resolveApprovedLensVersion: mocks.resolveApprovedLensVersion,
}))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: mocks.getCurrentLensVersion,
}))

import { POST as startReview, GET as listReviews } from '@/app/api/clients/[workspaceId]/lens-review/route'
import { POST as applyReview } from '@/app/api/clients/[workspaceId]/lens-review/[runId]/apply/route'
import { PATCH as decide } from '@/app/api/clients/[workspaceId]/lens-review/[runId]/findings/[findingId]/route'

const WS = 'ws-1'
const RUN = 'run-1'
const FINDING = 'f-1'
const wsParams = { params: Promise.resolve({ workspaceId: WS }) }
const runParams = { params: Promise.resolve({ workspaceId: WS, runId: RUN }) }
const findingParams = {
  params: Promise.resolve({ workspaceId: WS, runId: RUN, findingId: FINDING }),
}

const req = (body?: unknown) =>
  new NextRequest('http://localhost/x', {
    method: 'POST',
    ...(body !== undefined
      ? { body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } }
      : {}),
  })

beforeEach(() => {
  vi.clearAllMocks()
  mocks.getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
  mocks.createStaffWorkspaceSession.mockResolvedValue({ ok: true, client: {}, workspace: {} })
  mocks.findWorkspaceMasterLensId.mockResolvedValue({ ok: true, lensId: 'lens-1' })
  mocks.resolveApprovedLensVersion.mockResolvedValue({
    outcome: 'definitive',
    version: { id: 'lv-1', version_number: 4 },
  })
  mocks.enqueueLensReview.mockResolvedValue({ started: true })
  mocks.listLensReviewRuns.mockResolvedValue([])
  mocks.findRunningLensReview.mockResolvedValue(null)
  mocks.applyLensReview.mockResolvedValue({
    status: 'ok', versionId: 'lv-2', versionNumber: 5, isDefinitive: true, applied: 2,
  })
  mocks.recordFindingDecision.mockResolvedValue({ status: 'ok' })
  mocks.getCurrentLensVersion.mockResolvedValue(null)
})

describe('a non-staff caller gets nothing, on every route', () => {
  const surfaces: Array<[string, () => Promise<Response>]> = [
    ['POST /lens-review', () => startReview(req(), wsParams)],
    ['GET /lens-review', () => listReviews(req(), wsParams)],
    ['POST /apply', () => applyReview(req(), runParams)],
    ['PATCH /findings/:id', () => decide(req({ outcome: 'accepted' }), findingParams)],
  ]

  for (const [name, call] of surfaces) {
    it(`${name} → 403 for a non-staff caller`, async () => {
      mocks.createStaffWorkspaceSession.mockResolvedValue({ ok: false, reason: 'not_staff' })
      expect((await call()).status).toBe(403)
    })

    it(`${name} → 401 when signed out`, async () => {
      mocks.getUser.mockResolvedValue({ data: { user: null } })
      expect((await call()).status).toBe(401)
    })
  }
})

describe('POST /lens-review — on demand (KTD10)', () => {
  it('reviews the version the WRITER reads, not the newest draft', async () => {
    const res = await startReview(req(), wsParams)
    expect(res.status).toBe(202)
    expect(mocks.enqueueLensReview).toHaveBeenCalledWith(
      expect.objectContaining({ lensVersionId: 'lv-1', trigger: 'on_demand' }),
    )
  })

  it('ENG-477: REVIEWS the draft for a workspace still onboarding', async () => {
    // The old rule refused, on the reasoning that the contract is "review what the writer reads",
    // and for an unpromoted lens that is nothing.
    //
    // That holds for a LIVE workspace and collapses for one being onboarded, where the lens is
    // unpromoted BY DESIGN — go-live is the last click of the flow. Under the old rule the review
    // could never run during onboarding at all, and the flow REQUIRES it after an edit before it
    // will let the operator move on. Reported as a dead end: "there is no way for me to mark the
    // master lens as definitive at all."
    mocks.createStaffWorkspaceSession.mockResolvedValue({
      ok: true,
      client: {},
      workspace: { onboarding_status: 'onboarding' },
    })
    mocks.resolveApprovedLensVersion.mockResolvedValue({ outcome: 'awaiting_promotion', version: null })
    mocks.getCurrentLensVersion.mockResolvedValue({
      lensId: 'lens-1',
      versionId: 'lv-draft',
      versionNumber: 2,
      jsonPayload: {},
    })

    const res = await startReview(req(), wsParams)

    expect(res.status).toBe(202)
    // And it says WHICH document it checked. The contract is kept by being stated accurately.
    expect((await res.json()).reviewing_draft).toBe(true)
    expect(mocks.enqueueLensReview).toHaveBeenCalledWith(
      expect.objectContaining({ lensVersionId: 'lv-draft' }),
    )
  })

  it('ENG-481 round 2: on a LIVE workspace with a held draft, reviews the DRAFT and says so', async () => {
    // A live save is a draft now: the current version is not the definitive one until the review
    // is applied. Reviewing the definitive row here would check the OLD voice — and the apply
    // step, which compares against the current version, would answer `lens_changed` forever.
    mocks.createStaffWorkspaceSession.mockResolvedValue({
      ok: true,
      client: {},
      workspace: { onboarding_status: 'onboarded' },
    })
    mocks.resolveApprovedLensVersion.mockResolvedValue({
      outcome: 'definitive',
      version: { id: 'lv-1', version_number: 4 },
    })
    mocks.getCurrentLensVersion.mockResolvedValue({
      lensId: 'lens-1',
      versionId: 'lv-5',
      versionNumber: 5,
      jsonPayload: {},
    })

    const res = await startReview(req(), wsParams)

    expect(res.status).toBe(202)
    expect((await res.json()).reviewing_draft).toBe(true)
    expect(mocks.enqueueLensReview).toHaveBeenCalledWith(
      expect.objectContaining({ lensVersionId: 'lv-5' }),
    )
  })

  it('on a LIVE workspace whose current version IS the promoted one, reviews that one, unlabelled', async () => {
    mocks.createStaffWorkspaceSession.mockResolvedValue({
      ok: true,
      client: {},
      workspace: { onboarding_status: 'onboarded' },
    })
    mocks.getCurrentLensVersion.mockResolvedValue({
      lensId: 'lens-1',
      versionId: 'lv-1',
      versionNumber: 4,
      jsonPayload: {},
    })

    const res = await startReview(req(), wsParams)

    expect(res.status).toBe(202)
    expect((await res.json()).reviewing_draft).toBe(false)
    expect(mocks.enqueueLensReview).toHaveBeenCalledWith(
      expect.objectContaining({ lensVersionId: 'lv-1' }),
    )
  })

  it('a never-promoted lens on a LIVE workspace is reviewed as a draft too — no dead end', async () => {
    // The former 409 ("mark it Definitive first") pointed at a step the live flow no longer has.
    mocks.createStaffWorkspaceSession.mockResolvedValue({
      ok: true,
      client: {},
      workspace: { onboarding_status: 'onboarded' },
    })
    mocks.resolveApprovedLensVersion.mockResolvedValue({ outcome: 'awaiting_promotion', version: null })
    mocks.getCurrentLensVersion.mockResolvedValue({
      lensId: 'lens-1',
      versionId: 'lv-draft',
      versionNumber: 2,
      jsonPayload: {},
    })

    const res = await startReview(req(), wsParams)

    expect(res.status).toBe(202)
    expect((await res.json()).reviewing_draft).toBe(true)
    expect(mocks.enqueueLensReview).toHaveBeenCalledWith(
      expect.objectContaining({ lensVersionId: 'lv-draft' }),
    )
  })

  it('400s a client with no Master Lens at all', async () => {
    mocks.findWorkspaceMasterLensId.mockResolvedValue({ ok: true, lensId: null })
    expect((await startReview(req(), wsParams)).status).toBe(400)
  })

  it('distinguishes a failed READ from a missing lens', async () => {
    mocks.resolveApprovedLensVersion.mockResolvedValue({ outcome: 'error', version: null })
    expect((await startReview(req(), wsParams)).status).toBe(500)
  })

  it('503s when the review could not be started — a human is waiting on this one', async () => {
    mocks.enqueueLensReview.mockResolvedValue({ started: false })
    expect((await startReview(req(), wsParams)).status).toBe(503)
  })

  it('409s when a review of this lens is ALREADY running, instead of reporting a second start', async () => {
    // The one-running-per-lens unique index refuses the second run inside the workflow, where the
    // operator never sees it — so pressing Review twice used to answer 202 "started" for a review
    // that would never happen.
    mocks.findRunningLensReview.mockResolvedValue({
      id: 'run-live',
      startedAt: '2026-08-25T00:00:00Z',
    })
    const res = await startReview(req(), wsParams)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('already_running')
    expect(mocks.enqueueLensReview).not.toHaveBeenCalled()
  })
})

describe('POST /apply', () => {
  it('returns the new version on success', async () => {
    const res = await applyReview(req(), runParams)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ status: 'ok', version_number: 5, applied: 2 })
  })

  it('derives the acting user from the SESSION, never the request (KTD6)', async () => {
    await applyReview(req({ actorUserId: 'someone-else' }), runParams)
    expect(mocks.applyLensReview).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ actorUserId: 'user-1' }),
    )
  })

  it('a moved lens is a 409 that tells the operator to re-run', async () => {
    mocks.applyLensReview.mockResolvedValue({ status: 'lens_changed', currentVersion: 6 })
    const res = await applyReview(req(), runParams)
    expect(res.status).toBe(409)
    expect((await res.json()).detail).toMatch(/run the review again/i)
  })

  it('an unapplicable set is a 422 naming what broke', async () => {
    mocks.applyLensReview.mockResolvedValue({ status: 'invalid_result', missing: ['## Voice'] })
    const res = await applyReview(req(), runParams)
    expect(res.status).toBe(422)
    expect((await res.json()).detail).toContain('## Voice')
  })

  it('all-rejected is a success, not an error', async () => {
    mocks.applyLensReview.mockResolvedValue({ status: 'nothing_to_apply', applied: 0 })
    const res = await applyReview(req(), runParams)
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ status: 'nothing_to_apply' })
  })

  it('404s an unknown run', async () => {
    mocks.applyLensReview.mockResolvedValue({ status: 'run_not_found' })
    expect((await applyReview(req(), runParams)).status).toBe(404)
  })
})

describe('PATCH /findings/:id', () => {
  it('records a decision under the session user', async () => {
    const res = await decide(req({ outcome: 'accepted' }), findingParams)
    expect(res.status).toBe(200)
    expect(mocks.recordFindingDecision).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ outcome: 'accepted', actorUserId: 'user-1', workspaceId: WS }),
    )
  })

  it('rejects an outcome that is not one of the three', async () => {
    const res = await decide(req({ outcome: 'applied' }), findingParams)
    expect(res.status).toBe(400)
    expect(mocks.recordFindingDecision).not.toHaveBeenCalled()
  })

  it('rejects a non-JSON body rather than throwing', async () => {
    const bad = new NextRequest('http://localhost/x', { method: 'PATCH', body: 'not json' })
    expect((await decide(bad, findingParams)).status).toBe(400)
  })

  it('409s a decision made after the review was finished', async () => {
    mocks.recordFindingDecision.mockResolvedValue({ status: 'already_applied' })
    expect((await decide(req({ outcome: 'accepted' }), findingParams)).status).toBe(409)
  })

  it('400s an edit with no wording, with copy that says what to do', async () => {
    mocks.recordFindingDecision.mockResolvedValue({ status: 'edit_requires_wording' })
    const res = await decide(req({ outcome: 'accepted_edited' }), findingParams)
    expect(res.status).toBe(400)
    expect((await res.json()).detail).toMatch(/type the wording/i)
  })
})
