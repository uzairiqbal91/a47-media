import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { NextRequest } from 'next/server'
import { createServiceClient } from '@/lib/supabase/server'
import { recordVersionRejection } from '@/lib/content/content-log'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { assertPublishAllowed } from '@/lib/compliance/publish-guard'
import { publishContentOutputHeadless } from '@/lib/social/publish-headless'
import { approvePiece, loadPiece, resolveActorContext } from '@/lib/compliance/gate'
import { GET as getReview, POST as postReview } from '@/app/api/v1/content/[id]/review/route'
import { GET as getEligibility } from '@/app/api/v1/content/[id]/publish/route'
import { POST as postWorkbench } from '@/app/api/v1/content/[id]/publish/workbench/route'
import { POST as postSocial } from '@/app/api/v1/content/[id]/publish/social/route'
import { POST as postApprove } from '@/app/api/v1/compliance/[pieceId]/approve/route'
import {
  ACTOR_ID,
  SAME_LENGTH_WRONG_TOKEN,
  VALID_TOKEN,
  WORKSPACE_ID,
  bearerHeaders,
  makeChain,
  type Resolved,
} from '../test-helpers'

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: vi.fn(),
}))
vi.mock('@/lib/compliance/publish-guard', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/compliance/publish-guard')>()
  return { ...actual, assertPublishAllowed: vi.fn() }
})
vi.mock('@/lib/social/publish-headless', async (importOriginal) => ({
  // ENG-2491 — eligibility reads the real shared content checks; only the publish itself is stubbed.
  ...(await importOriginal<typeof import('@/lib/social/publish-headless')>()),
  publishContentOutputHeadless: vi.fn(),
}))
vi.mock('@/lib/compliance/gate', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/compliance/gate')>()
  return {
    ...actual,
    loadPiece: vi.fn(),
    approvePiece: vi.fn(),
    rejectPiece: vi.fn(),
    submitForApproval: vi.fn(),
    resolveActorContext: vi.fn(),
  }
})
vi.mock('@/lib/learning/record-rejection', () => ({
  recordRejectionLearning: vi.fn(),
}))
vi.mock('@/lib/content/content-log', () => ({
  recordVersionRejection: vi.fn(async () => undefined),
}))
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: vi.fn(),
}))

const CONTENT_ID = '44444444-4444-4444-8444-444444444444'
const PIECE_ID = '99999999-9999-4999-8999-999999999999'

function actorHeaders(extra: Record<string, string> = {}) {
  return { ...bearerHeaders(), 'x-actor-id': ACTOR_ID, cookie: 'sb=session', ...extra }
}

function call(
  handler: (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => Promise<Response>,
  method: string,
  url: string,
  body?: unknown,
  headers: Record<string, string> = actorHeaders(),
  id = CONTENT_ID,
) {
  return handler(
    new NextRequest(url, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  )
}

function setTables(tables: Record<string, Resolved>) {
  const chains = Object.fromEntries(
    Object.entries(tables).map(([table, resolved]) => {
      const chain = makeChain(resolved)
      chain.single = vi.fn(async () => chain.__resolved)
      return [table, chain]
    }),
  )
  const from = vi.fn((table: string) => {
    const chain = chains[table]
    if (!chain) throw new Error(`unexpected table ${table}`)
    return chain
  })
  vi.mocked(createServiceClient).mockImplementation(async () => ({
    from,
    auth: { admin: { getUserById: vi.fn(async () => ({ data: { user: { id: ACTOR_ID, email: 'ada@example.com' } }, error: null })) } },
  }) as never)
  return { from, chains }
}

const output = (extra: Record<string, unknown> = {}) => ({
  id: CONTENT_ID,
  review_status: 'pending_review',
  client_workspace_id: WORKSPACE_ID,
  content: null,
  carousel_copy: null,
  content_class: 'creative',
  created_at: '2026-09-01T00:00:00.000Z',
  sources: [],
  research_derived: false,
  ...extra,
})

beforeEach(() => {
  process.env.MASTER_LENS_EXPORT_TOKEN = VALID_TOKEN
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspaceId: WORKSPACE_ID,
    actorUserId: ACTOR_ID,
    via: 'owner',
    workspace: { onboarding_status: 'onboarded' },
  } as never)
  vi.mocked(assertPublishAllowed).mockResolvedValue({ regulated: false } as never)
  vi.mocked(publishContentOutputHeadless).mockReset()
})

afterEach(() => {
  delete process.env.MASTER_LENS_EXPORT_TOKEN
})

describe('Bearer review and publish', () => {
  it('ignores cookies and rejects a missing bearer', async () => {
    const res = await call(getReview, 'GET', 'http://localhost/api/v1/content/x/review', undefined, {
      cookie: 'sb=session',
    })
    expect(res.status).toBe(401)
    await expect(res.json()).resolves.toEqual({ error: 'Unauthorized' })
  })

  it('rejects a same-length wrong bearer', async () => {
    const res = await call(
      postReview,
      'POST',
      'http://localhost/api/v1/content/x/review',
      { action: 'approve' },
      { ...bearerHeaders(SAME_LENGTH_WRONG_TOKEN), 'x-actor-id': ACTOR_ID },
    )
    expect(res.status).toBe(401)
  })

  it('does not accept review_status from the request', async () => {
    const { chains } = setTables({
      content_outputs: { data: output(), error: null },
      compliance_workspace_config: { data: null, error: null },
    })
    const res = await call(postReview, 'POST', 'http://localhost/api/v1/content/x/review', {
      action: 'approve',
      review_status: 'published',
    })
    expect(res.status).toBe(400)
    await expect(res.json()).resolves.toEqual({ error: 'invalid_request' })
    expect(chains.content_outputs.update).not.toHaveBeenCalled()
  })

  it('writes the server-owned approved status for an unregulated piece', async () => {
    const { chains } = setTables({
      content_outputs: { data: { ...output(), review_status: 'approved' }, error: null },
      compliance_workspace_config: { data: null, error: null },
    })
    const res = await call(postReview, 'POST', 'http://localhost/api/v1/content/x/review', { action: 'approve' })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      role: 'propose',
      content_output_id: CONTENT_ID,
      action: 'approve',
      review_status: 'approved',
    })
    expect(chains.content_outputs.update).toHaveBeenCalledWith(expect.objectContaining({
      review_status: 'approved',
      reviewed_by: ACTOR_ID,
    }))
    expect(recordVersionRejection).not.toHaveBeenCalled()
  })

  it('records a reject on the version log', async () => {
    const { chains } = setTables({
      content_outputs: { data: { ...output(), review_status: 'rejected' }, error: null },
      compliance_workspace_config: { data: null, error: null },
    })
    const res = await call(postReview, 'POST', 'http://localhost/api/v1/content/x/review', {
      action: 'reject',
      rejection_reason: 'Too long',
    })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      role: 'propose',
      content_output_id: CONTENT_ID,
      action: 'reject',
      review_status: 'rejected',
    })
    expect(chains.content_outputs.update).toHaveBeenCalledWith(expect.objectContaining({
      review_status: 'rejected',
      reviewed_by: ACTOR_ID,
      rejection_reason: 'Too long',
    }))
    expect(recordVersionRejection).toHaveBeenCalledWith(expect.anything(), CONTENT_ID, 'Too long')
  })

  it('refuses a regulated piece instead of writing review_status', async () => {
    const { chains } = setTables({
      content_outputs: { data: output(), error: null },
      compliance_workspace_config: { data: { jurisdiction: 'AE' }, error: null },
    })
    const res = await call(postReview, 'POST', 'http://localhost/api/v1/content/x/review', { action: 'approve' })
    expect(res.status).toBe(403)
    await expect(res.json()).resolves.toEqual({ error: 'compliance_gate_required' })
    expect(chains.content_outputs.update).not.toHaveBeenCalled()
  })

  it('ENG-893 review round 3, finding 8 — never approves own copy with a flagged claim (only a person, in the workspace)', async () => {
    const { chains } = setTables({
      content_outputs: { data: output({ content_class: 'own_copy_unsupported' }), error: null },
      compliance_workspace_config: { data: null, error: null },
    })
    const res = await call(postReview, 'POST', 'http://localhost/api/v1/content/x/review', { action: 'approve' })
    expect(res.status).toBe(403)
    const body = await res.json() as { error: string; message: string }
    expect(body.error).toBe('own_copy_person_approval_required')
    expect(body.message).toMatch(/only a person may approve it, in the workspace/)
    expect(chains.content_outputs.update).not.toHaveBeenCalled()
  })

  it('ENG-1181 — never approves a reposted video reel (an API key is not a person who watched it)', async () => {
    const { chains } = setTables({
      content_outputs: { data: output({ content: { kind: 'clip_reel', modality: 'video' } }), error: null },
      compliance_workspace_config: { data: null, error: null },
    })
    const res = await call(postReview, 'POST', 'http://localhost/api/v1/content/x/review', { action: 'approve' })
    expect(res.status).toBe(403)
    const body = await res.json() as { error: string; message: string }
    expect(body.error).toBe('video_person_approval_required')
    expect(body.message).toMatch(/only a person may approve one after watching it/)
    expect(chains.content_outputs.update).not.toHaveBeenCalled()
  })

  it('reads eligibility without publishing or calling the compliance chokepoint', async () => {
    setTables({
      content_outputs: { data: output({ review_status: 'approved' }), error: null },
      compliance_workspace_config: { data: null, error: null },
      compliance_pieces: { data: null, error: null },
      daily_plan_items: { data: null, error: null },
    })
    const res = await call(getEligibility, 'GET', 'http://localhost/api/v1/content/x/publish')
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      role: 'read',
      review_status: 'approved',
      regulated: false,
      live_publish: 'needs_execute_gates',
      blockers: [],
    })
    expect(assertPublishAllowed).not.toHaveBeenCalled()
    expect(publishContentOutputHeadless).not.toHaveBeenCalled()
  })

  it('blocks eligibility when the stored review status is not approved', async () => {
    setTables({
      content_outputs: { data: output({ review_status: 'draft' }), error: null },
      compliance_workspace_config: { data: null, error: null },
      daily_plan_items: { data: null, error: null },
    })
    const res = await call(getEligibility, 'GET', 'http://localhost/api/v1/content/x/publish')
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.live_publish).toBe('blocked')
    expect(body.blockers).toContain('not_approved')
    expect(body.review_status).toBe('draft')
  })

  it('ENG-2491 — reports an AI likeness of a real person as a blocker, as the publish refuses an API key', async () => {
    setTables({
      content_outputs: {
        data: output({
          review_status: 'approved',
          carousel_copy: {
            slides: [{ headline: 'a' }, { headline: 'b' }],
            render_metadata: {
              renderer: 'ai_reference',
              qa_snapshot: { status: 'needs_review', renderedCount: 2, expectedCount: 2, reasonCodes: ['ai_person_likeness'], safeSummary: 'x' },
            },
          },
        }),
        error: null,
      },
      compliance_workspace_config: { data: null, error: null },
      daily_plan_items: { data: null, error: null },
    })
    const res = await call(getEligibility, 'GET', 'http://localhost/api/v1/content/x/publish')
    const body = await res.json()
    expect(body.live_publish).toBe('blocked')
    expect(body.blockers).toEqual(['painted_person_needs_review'])
  })

  it('ENG-2491 — lists every content blocker at once, in the publish order, with the old names', async () => {
    setTables({
      content_outputs: {
        data: output({
          review_status: 'draft',
          hero_image: { status: 'generating' },
          carousel_copy: { slides: [{ headline: 'a' }], render_metadata: { renderer: 'html' } },
        }),
        error: null,
      },
      compliance_workspace_config: { data: null, error: null },
      daily_plan_items: { data: null, error: null },
    })
    const res = await call(getEligibility, 'GET', 'http://localhost/api/v1/content/x/publish')
    expect((await res.json()).blockers).toEqual(['not_approved', 'pictures_pending', 'carousel_qa_required'])
  })

  it('keeps the workbench publish a dry-run', async () => {
    const workbench = readFileSync(join(process.cwd(), 'src/lib/api/v1/publish-workbench.ts'), 'utf8')
    const route = readFileSync(join(process.cwd(), 'src/app/api/v1/content/[id]/publish/workbench/route.ts'), 'utf8')
    expect(workbench + route).not.toMatch(/publish-headless|publishToWordPress|createPost/)

    const { chains } = setTables({
      content_outputs: { data: output({ review_status: 'approved' }), error: null },
      daily_plan_items: { data: null, error: null },
    })
    const res = await call(postWorkbench, 'POST', 'http://localhost/api/v1/content/x/publish/workbench', {
      confirm_internal_only: true,
    })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      role: 'execute',
      channel: 'workbench',
      live: false,
      published: 'internal',
      review_status: 'published',
    })
    expect(chains.content_outputs.update).toHaveBeenCalledWith({ review_status: 'published' })
    expect(publishContentOutputHeadless).not.toHaveBeenCalled()
  })

  it('publishes social through the headless stack using the stored workspace', async () => {
    setTables({
      content_outputs: { data: { id: CONTENT_ID, client_workspace_id: WORKSPACE_ID }, error: null },
    })
    vi.mocked(publishContentOutputHeadless).mockResolvedValue({
      ok: true,
      status: 'uploading',
      postRowId: 'post-1',
      externalId: 'ext-1',
      sourcesOmitted: false,
    })
    const res = await call(postSocial, 'POST', 'http://localhost/api/v1/content/x/publish/social', {
      confirm_execute: true,
      platform: 'instagram',
    })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      role: 'execute',
      channel: 'social',
      status: 'uploading',
      retry_safe: false,
    })
    expect(publishContentOutputHeadless).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        contentOutputId: CONTENT_ID,
        workspaceId: WORKSPACE_ID,
        actorUserId: ACTOR_ID,
        platform: 'instagram',
        reason: { kind: 'operator' },
      }),
    )
  })

  it('refuses a social body that tries to name the workspace or the approval', async () => {
    const res = await call(postSocial, 'POST', 'http://localhost/api/v1/content/x/publish/social', {
      confirm_execute: true,
      platform: 'instagram',
      workspaceId: WORKSPACE_ID,
      review_status: 'approved',
    })
    expect(res.status).toBe(400)
    expect(publishContentOutputHeadless).not.toHaveBeenCalled()
  })

  it('reports a lost social submission as unknown, not as a failed retry', async () => {
    setTables({
      content_outputs: { data: { id: CONTENT_ID, client_workspace_id: WORKSPACE_ID }, error: null },
    })
    vi.mocked(publishContentOutputHeadless).mockResolvedValue({
      ok: false,
      submitted: 'unknown',
      refusal: { code: 'provider_error', reason: 'lost', gate: 'provider' },
    })
    const res = await call(postSocial, 'POST', 'http://localhost/api/v1/content/x/publish/social', {
      confirm_execute: true,
      platform: 'x',
    })
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ status: 'unknown', retry_safe: false })
  })

  it('records a compliance approval only after the actor is a workspace owner or staff', async () => {
    vi.mocked(loadPiece).mockResolvedValue({
      id: PIECE_ID,
      client_workspace_id: WORKSPACE_ID,
      content_output_id: CONTENT_ID,
      created_by: 'other',
      last_editor_id: null,
      status: 'approved',
      language: 'en',
      version: 2,
      current_approval_id: null,
    })
    vi.mocked(resolveActorContext).mockResolvedValue({
      isStaff: false,
      isApprover: true,
      isCreator: false,
      displayName: 'Ada',
    })
    vi.mocked(approvePiece).mockResolvedValue({ seq: 1 })
    vi.mocked(resolveWorkspaceActor).mockResolvedValueOnce({ ok: false, reason: 'not_authorized' } as never)
    setTables({})

    const denied = await postApprove(
      new NextRequest('http://localhost/api/v1/compliance/x/approve', {
        method: 'POST',
        headers: actorHeaders(),
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ pieceId: PIECE_ID }) },
    )
    expect(denied.status).toBe(403)
    expect(approvePiece).not.toHaveBeenCalled()

    vi.mocked(resolveWorkspaceActor).mockResolvedValue({
      ok: true,
      workspaceId: WORKSPACE_ID,
      actorUserId: ACTOR_ID,
      via: 'staff',
      workspace: { onboarding_status: 'onboarded' },
    } as never)
    const allowed = await postApprove(
      new NextRequest('http://localhost/api/v1/compliance/x/approve', {
        method: 'POST',
        headers: actorHeaders(),
        body: JSON.stringify({ status: 'approved' }),
      }),
      { params: Promise.resolve({ pieceId: PIECE_ID }) },
    )
    expect(allowed.status).toBe(400)
    expect(approvePiece).not.toHaveBeenCalled()

    const ok = await postApprove(
      new NextRequest('http://localhost/api/v1/compliance/x/approve', {
        method: 'POST',
        headers: actorHeaders(),
        body: JSON.stringify({}),
      }),
      { params: Promise.resolve({ pieceId: PIECE_ID }) },
    )
    expect(ok.status).toBe(200)
    await expect(ok.json()).resolves.toMatchObject({ role: 'propose', action: 'approve', status: 'approved' })
    expect(approvePiece).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ pieceId: PIECE_ID, userId: ACTOR_ID, actorEmail: 'ada@example.com' }),
    )
  })
})
