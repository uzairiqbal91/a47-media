/**
 * ENG-421 U7 (R16, R19, R29; KTD6, AE6, AE6b) — the receipt click.
 *
 * Three properties:
 *
 *  - AE6: THIS click stamps the workspace live, and the two review records carry the clicker's
 *    identity. Nothing earlier does — U2 removed generation's auto-promotion, and this is where it
 *    went.
 *  - AE6b: a regeneration finishing between render and click makes the third write stale. That is
 *    a PARTIAL success, reported per-part, and a retry completes the rest without duplicating any
 *    record.
 *  - KTD6: no version ids come from the client. Every one is resolved server-side at click time,
 *    because the record this click writes is a claim about what a person reviewed.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/staff-workspace-client', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/staff-workspace-client')>(
    '@/lib/workspace/staff-workspace-client',
  )
  return { ...actual, createStaffWorkspaceSession: vi.fn() }
})
vi.mock('@/lib/clients/master-lens-definitive', () => ({
  markMasterDefinitive: vi.fn(),
  WORKSPACE_UNLOCK_FAILURE_KIND: 'workspace_unlock_failure',
}))
vi.mock('@/lib/ops/report-ops-alert', () => ({ reportOpsAlert: vi.fn(async () => undefined) }))
vi.mock('@/lib/clients/lens-persistence', () => ({
  getCurrentLensVersion: vi.fn(),
  getMasterLensMarkdown: vi.fn(() => '# Master\n\nVoice.'),
}))
vi.mock('@/lib/clients/editorial-guideline-persistence', () => ({
  getCurrentGuidelineVersion: vi.fn(),
}))
vi.mock('@/lib/clients/editorial-guideline-approve', () => ({
  approveCurrentVersion: vi.fn(),
}))
vi.mock('@/lib/clients/lens-writer-constraints', () => ({
  recordConfirmedConstraints: vi.fn(),
  prefillFromExtraction: vi.fn(() => ({ maxSentenceWords: 25 })),
  resolveWriterConstraints: vi.fn(),
}))
vi.mock('@/lib/lens/writer-constraints', () => ({ deriveConstraintsFromLens: vi.fn(() => ({})) }))
vi.mock('@/lib/clients/guideline-countable-limits', () => ({
  countableLimitsFromGuideline: vi.fn(() => null),
}))
vi.mock('@/lib/clients/publisher-display-name', () => ({
  resolvePublisherDisplayName: vi.fn(async () => 'Andre Teow'),
}))

import { createClient } from '@/lib/supabase/server'
import { createStaffWorkspaceSession } from '@/lib/workspace/staff-workspace-client'
import { markMasterDefinitive } from '@/lib/clients/master-lens-definitive'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { getCurrentLensVersion } from '@/lib/clients/lens-persistence'
import { getCurrentGuidelineVersion } from '@/lib/clients/editorial-guideline-persistence'
import { approveCurrentVersion } from '@/lib/clients/editorial-guideline-approve'
import { recordConfirmedConstraints } from '@/lib/clients/lens-writer-constraints'
import { POST } from '@/app/api/clients/[workspaceId]/onboarding/receipt/route'

const STAFF = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const WS = '11111111-1111-4111-8111-111111111111'
const LENS = '22222222-2222-4222-8222-222222222222'
const VERSION = '33333333-3333-4333-8333-333333333333'
const getUser = vi.fn()
const PARAMS = { params: Promise.resolve({ workspaceId: WS }) }

const req = () =>
  new NextRequest('http://localhost/api/clients/x/onboarding/receipt', { method: 'POST' })

beforeEach(() => {
  vi.clearAllMocks()
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockImplementation(async () => ({ auth: { getUser } }) as never)
  vi.mocked(createStaffWorkspaceSession).mockResolvedValue({
    ok: true,
    workspaceId: WS,
    client: {} as never,
    workspace: { id: WS, name: 'Test Client' } as never,
  } as never)
  vi.mocked(getCurrentLensVersion).mockResolvedValue({
    lensId: LENS,
    versionId: VERSION,
    versionNumber: 3,
    jsonPayload: { master_lens_md: '# Master' },
  })
  vi.mocked(getCurrentGuidelineVersion).mockResolvedValue({
    id: 'gv-1',
    version: 4,
    rendered_markdown: '# Rules',
  } as never)
  vi.mocked(markMasterDefinitive).mockResolvedValue({
    status: 'ok',
    definitiveVersionId: VERSION,
    definitiveAt: '2026-08-26T00:00:00Z',
    amName: 'Andre',
    unlock: 'unlocked',
  })
  vi.mocked(recordConfirmedConstraints).mockResolvedValue({ status: 'ok', constraints: {} as never })
  vi.mocked(approveCurrentVersion).mockResolvedValue({ status: 'ok', version: {} as never })
})

describe('AE6 — this click, and only this click, takes the workspace live', () => {
  it('runs all three writes and reports the workspace live', async () => {
    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      live: true,
      parts: {
        promote: { state: 'done' },
        writing_limits: { state: 'done' },
        rules_review: { state: 'done' },
      },
    })
  })

  it('promotes FIRST — the records are about a version that is already live', async () => {
    const order: string[] = []
    vi.mocked(markMasterDefinitive).mockImplementation(async () => {
      order.push('promote')
      return { status: 'ok', definitiveVersionId: VERSION, definitiveAt: 'x', amName: null, unlock: 'unlocked' }
    })
    vi.mocked(recordConfirmedConstraints).mockImplementation(async () => {
      order.push('constraints')
      return { status: 'ok', constraints: {} as never }
    })
    vi.mocked(approveCurrentVersion).mockImplementation(async () => {
      order.push('approve')
      return { status: 'ok', version: {} as never }
    })

    await POST(req(), PARAMS)

    expect(order).toEqual(['promote', 'constraints', 'approve'])
  })

  it('attributes every record to the staff member who clicked', async () => {
    await POST(req(), PARAMS)

    expect(vi.mocked(markMasterDefinitive).mock.calls[0][1]).toMatchObject({
      changedByUserId: STAFF,
    })
    expect(vi.mocked(recordConfirmedConstraints).mock.calls[0][1]).toMatchObject({
      confirmedByUserId: STAFF,
      confirmedByName: 'Andre Teow',
    })
    expect(vi.mocked(approveCurrentVersion).mock.calls[0][1]).toMatchObject({
      approverUserId: STAFF,
      approverDisplayName: 'Andre Teow',
    })
  })

  it('KTD6: resolves the version ids itself — the request body carries none', async () => {
    await POST(req(), PARAMS)

    expect(vi.mocked(markMasterDefinitive).mock.calls[0][1]).toMatchObject({
      targetVersionId: VERSION,
      lensId: LENS,
    })
    expect(vi.mocked(approveCurrentVersion).mock.calls[0][1]).toMatchObject({
      versionId: 'gv-1',
      expectedVersion: 4,
    })
  })

  it('refuses when there is no voice guide to apply', async () => {
    vi.mocked(getCurrentLensVersion).mockResolvedValue(null)

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(400)
    expect(markMasterDefinitive).not.toHaveBeenCalled()
  })
})

describe('AE6b — a regeneration between render and click', () => {
  it('reports which writes landed, and marks the stale one retryable', async () => {
    vi.mocked(approveCurrentVersion).mockResolvedValue({
      status: 'stale',
      currentVersion: 5,
      currentVersionId: 'gv-2',
    })

    const res = await POST(req(), PARAMS)
    const body = (await res.json()) as {
      ok: boolean
      live: boolean
      parts: Record<string, { state: string; detail: string | null }>
    }

    expect(body.ok).toBe(false)
    // The workspace IS live: promotion landed. A client whose rules review hit a stale version is
    // a different, smaller problem than one that never opened.
    expect(body.live).toBe(true)
    expect(body.parts.promote.state).toBe('done')
    expect(body.parts.writing_limits.state).toBe('done')
    expect(body.parts.rules_review.state).toBe('retryable')
    expect(body.parts.rules_review.detail).toContain('rebuilt while you were reading')
  })

  it('a retry completes the rest and duplicates nothing', async () => {
    // Every write is idempotent: an already-Definitive promotion no-ops, an already-approved
    // guideline returns `already_approved`, and re-confirming overwrites the same version.
    vi.mocked(markMasterDefinitive).mockResolvedValue({
      status: 'already_definitive',
      definitiveVersionId: VERSION,
      amName: 'Andre',
      unlock: 'not_applicable',
    })
    vi.mocked(approveCurrentVersion).mockResolvedValue({ status: 'already_approved' })

    const res = await POST(req(), PARAMS)

    await expect(res.json()).resolves.toMatchObject({
      ok: true,
      live: true,
      parts: { promote: { state: 'done' }, rules_review: { state: 'done' } },
    })
  })
})

describe('a promotion that cannot land stops the records', () => {
  it('does not record a review of rules on a workspace that never opened', async () => {
    vi.mocked(markMasterDefinitive).mockResolvedValue({ status: 'no_am', unlock: 'not_applicable' })

    const res = await POST(req(), PARAMS)
    const body = (await res.json()) as { live: boolean; parts: Record<string, { state: string; detail: string | null }> }

    expect(body.live).toBe(false)
    expect(recordConfirmedConstraints).not.toHaveBeenCalled()
    expect(approveCurrentVersion).not.toHaveBeenCalled()
    expect(body.parts.promote.detail).toContain('account manager')
    expect(reportOpsAlert).toHaveBeenCalledTimes(1)
  })

  it('treats a stale promotion as retryable, and does NOT page anyone', async () => {
    // The voice guide changed while the operator was reading the receipt. Ordinary, not an outage.
    vi.mocked(markMasterDefinitive).mockResolvedValue({ status: 'stale', unlock: 'not_applicable' })

    const res = await POST(req(), PARAMS)
    const body = (await res.json()) as { parts: Record<string, { state: string }> }

    expect(body.parts.promote.state).toBe('retryable')
    expect(reportOpsAlert).not.toHaveBeenCalled()
  })

  it('contains a thrown promotion rather than failing the whole request', async () => {
    vi.mocked(markMasterDefinitive).mockRejectedValue(new Error('rpc exploded'))

    const res = await POST(req(), PARAMS)

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      live: false,
      parts: { promote: { state: 'retryable' } },
    })
  })
})
