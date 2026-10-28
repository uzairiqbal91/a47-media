/**
 * ENG-137 — one batch over the operator queue, one outcome per item.
 *
 * The single-item approve, reject, and reschedule handlers are mocked at the boundary they are
 * called. Each mock repeats that handler's workspace check, so a denied workspace fails only its
 * own item. Rejects are asserted to call the same handlers that feed the learning loop.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const mocks = vi.hoisted(() => ({
  user: { id: 'user-1' } as { id: string } | null,
  resolveWorkspaceActor: vi.fn(),
  review: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: async () => ({ data: { user: mocks.user } }) } }),
  createServiceClient: async () => ({}),
}))

vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: (...args: unknown[]) => mocks.resolveWorkspaceActor(...args),
  workspaceActorErrorResponse: () =>
    NextResponse.json({ error: 'Workspace not found or access denied' }, { status: 403 }),
}))

vi.mock('@/app/api/content-feed/[id]/review/route', () => ({
  POST: (...args: unknown[]) => mocks.review(...args),
}))

vi.mock('@/app/api/compliance/[pieceId]/approve/route', () => ({
  POST: (...args: unknown[]) => mocks.approve(...args),
}))

vi.mock('@/app/api/compliance/[pieceId]/reject/route', () => ({
  POST: (...args: unknown[]) => mocks.reject(...args),
}))

vi.mock('@/lib/editorial/reschedule-item', () => ({
  rescheduleBookedItem: vi.fn(),
}))

import { POST } from './route'

const DENIED = 'ws-denied'

function post(body: unknown) {
  return new NextRequest('http://localhost/api/mission-control/batch', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** Stand-in for one single-item handler: authorize THAT item's workspace, then succeed or name a failure. */
function handler(workspaces: Map<string, string>, failures: Map<string, string>) {
  return async (_req: NextRequest, ctx: { params: Promise<{ id?: string; pieceId?: string }> }) => {
    const params = await ctx.params
    const targetId = params.id ?? params.pieceId ?? ''
    const workspaceId = workspaces.get(targetId) ?? 'ws-ok'
    const actor = await mocks.resolveWorkspaceActor(workspaceId, mocks.user?.id)
    if (!actor.ok) {
      return NextResponse.json({ error: 'Workspace not found or access denied' }, { status: 403 })
    }
    const reason = failures.get(targetId)
    if (reason) return NextResponse.json({ error: reason }, { status: 422 })
    return NextResponse.json({ ok: true })
  }
}

beforeEach(() => {
  mocks.user = { id: 'user-1' }
  mocks.resolveWorkspaceActor.mockReset()
  mocks.resolveWorkspaceActor.mockImplementation(async (workspaceId: string) => {
    if (workspaceId === DENIED) return { ok: false, reason: 'not_authorized' }
    return { ok: true, workspaceId }
  })
  mocks.review.mockReset()
  mocks.approve.mockReset()
  mocks.reject.mockReset()
})

describe('POST /api/mission-control/batch', () => {
  it('names exactly 3 failures in a 20-item batch and lets the other 17 through', async () => {
    const failures = new Map([
      ['item-04', 'Pictures are still being made'],
      ['item-11', 'You cannot approve a piece you wrote'],
      ['item-18', 'Carousel slides are not verified'],
    ])
    const workspaces = new Map<string, string>()
    const decide = handler(workspaces, failures)
    mocks.review.mockImplementation(decide)

    const items = Array.from({ length: 20 }, (_, index) => ({
      id: `review:item-${String(index + 1).padStart(2, '0')}`,
    }))
    const res = await POST(post({ action: 'approve', items }))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Array<{ id: string; ok: boolean; reason: string | null }>

    expect(body).toHaveLength(20)
    expect(body.map((row) => row.id)).toEqual(items.map((item) => item.id))
    const failed = body.filter((row) => !row.ok)
    expect(failed).toEqual([
      { id: 'review:item-04', ok: false, reason: 'Pictures are still being made' },
      { id: 'review:item-11', ok: false, reason: 'You cannot approve a piece you wrote' },
      { id: 'review:item-18', ok: false, reason: 'Carousel slides are not verified' },
    ])
    expect(body.filter((row) => row.ok)).toHaveLength(17)
    expect(body.filter((row) => row.ok).every((row) => row.reason === null)).toBe(true)
    expect(mocks.resolveWorkspaceActor).toHaveBeenCalledTimes(20)
    expect(mocks.review).toHaveBeenCalledTimes(20)
  })

  it('fails an unauthorized workspace item on its own and still completes the others', async () => {
    const workspaces = new Map([
      ['piece-a', 'ws-a'],
      ['piece-b', 'ws-b'],
      ['piece-denied', DENIED],
      ['piece-c', 'ws-a'],
    ])
    const decide = handler(workspaces, new Map())
    mocks.review.mockImplementation(decide)
    mocks.approve.mockImplementation(decide)

    const items = [
      { id: 'review:piece-a' },
      { id: 'approval:piece-b' },
      { id: 'review:piece-denied' },
      { id: 'approval:piece-c' },
    ]
    const res = await POST(post({ action: 'approve', items }))
    expect(res.status).toBe(200)
    const body = (await res.json()) as Array<{ id: string; ok: boolean; reason: string | null }>

    expect(body).toEqual([
      { id: 'review:piece-a', ok: true, reason: null },
      { id: 'approval:piece-b', ok: true, reason: null },
      { id: 'review:piece-denied', ok: false, reason: 'Workspace not found or access denied' },
      { id: 'approval:piece-c', ok: true, reason: null },
    ])

    const checked = mocks.resolveWorkspaceActor.mock.calls.map((call) => call[0])
    expect(checked).toEqual(expect.arrayContaining(['ws-a', 'ws-b', DENIED]))
    expect(checked.filter((workspaceId) => workspaceId === DENIED)).toEqual([DENIED])
    expect(mocks.review).toHaveBeenCalledTimes(2)
    expect(mocks.approve).toHaveBeenCalledTimes(2)
  })

  it('rejects through the single-item handlers that record learning', async () => {
    const seen: Array<{ kind: 'review' | 'compliance'; body: unknown }> = []
    mocks.review.mockImplementation(async (req: NextRequest) => {
      seen.push({ kind: 'review', body: await req.json() })
      return NextResponse.json({ ok: true })
    })
    mocks.reject.mockImplementation(async (req: NextRequest) => {
      seen.push({ kind: 'compliance', body: await req.json() })
      return NextResponse.json({ ok: true })
    })

    const res = await POST(post({
      action: 'reject',
      reason: 'Off voice',
      items: [
        { id: 'review:piece-a' },
        { id: 'approval:piece-b', kind: 'compliance_approval', expectedVersion: 4 },
      ],
    }))
    expect(res.status).toBe(200)
    expect(seen).toEqual(expect.arrayContaining([
      { kind: 'review', body: { action: 'reject', rejection_reason: 'Off voice' } },
      { kind: 'compliance', body: { expectedVersion: 4, reason: 'Off voice' } },
    ]))
    expect(seen).toHaveLength(2)

    const root = path.resolve(__dirname, '../../../../..')
    const batch = readFileSync(path.join(root, 'src/lib/mission-control/batch-actions.ts'), 'utf8')
    const reviewRoute = readFileSync(path.join(root, 'src/app/api/content-feed/[id]/review/route.ts'), 'utf8')
    const rejectRoute = readFileSync(path.join(root, 'src/app/api/compliance/[pieceId]/reject/route.ts'), 'utf8')
    expect(batch).toContain("api/content-feed/[id]/review/route")
    expect(batch).toContain("api/compliance/[pieceId]/reject/route")
    expect(batch).not.toContain('recordRejectionLearning')
    expect(reviewRoute).toContain('recordRejectionLearning')
    expect(rejectRoute).toContain('recordRejectionLearning')
  })
})
