/**
 * ENG-1215 — one approval covers a video carousel and the carousel it was made from.
 *
 * Andre, 10 Oct: the first video carousel on production took two approvals. Now a person approving
 * the video carousel approves its carousel too when that carousel is still waiting for review — after
 * the carousel's own checks; one failing approves nothing and says which. Rejecting the video carousel
 * leaves the carousel as it was. Drives the REAL route and the REAL helper over an in-memory table.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: vi.fn() }
})
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/resolve-workspace-actor')>('@/lib/workspace/resolve-workspace-actor')
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanReview: vi.fn(async () => null), forbidIfExternal: vi.fn(async () => null) }))
vi.mock('@/lib/compliance/regulated', () => ({ isRegulatedWorkspace: vi.fn(async () => false) }))
vi.mock('@/lib/learning/record-rejection', () => ({ recordRejectionLearning: vi.fn(async () => undefined) }))
const started = vi.fn()
vi.mock('@/lib/editorial/morning-slideshow', () => ({ startAcceptedSlideshowAfterResponse: (...a: unknown[]) => started(...a) }))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { POST } from '@/app/api/content-feed/[id]/review/route'
import { approveCarouselWithVideo, blockerSentence } from '@/lib/clip-reel/video-carousel-approval'

const WS = '11111111-1111-1111-1111-111111111111'
const PERSON = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const VC = 'vc000000-0000-0000-0000-000000000001'
const CAR = 'car00000-0000-0000-0000-000000000001'

type Row = Record<string, unknown>
let rows: Record<string, Row>
let updates: Array<{ id: unknown; patch: Row }>

/** A tiny content_outputs table: select/update by id, with `.eq` and `.in` filters honoured on writes. */
function service() {
  const query = () => {
    const filters: Array<(row: Row) => boolean> = []
    let patch: Row | null = null
    const run = () => {
      const match = Object.values(rows).filter((row) => filters.every((f) => f(row)))
      if (patch) for (const row of match) { Object.assign(row, patch); updates.push({ id: row.id, patch }) }
      return match
    }
    const q: Record<string, unknown> = {
      select: () => q,
      update: (p: Row) => { patch = p; return q },
      // A jsonb column is compared as its JSON text, as PostgREST does.
      eq: (col: string, val: unknown) => { filters.push((row) => row[col] === val || (typeof val === 'string' && JSON.stringify(row[col]) === val)); return q },
      in: (col: string, vals: unknown[]) => { filters.push((row) => vals.includes(row[col])); return q },
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      single: async () => { const [row] = run(); return row ? { data: { ...row, runs: { publisher_id: PERSON } }, error: null } : { data: null, error: { message: 'none' } } },
    }
    return q
  }
  return { from: () => query(), rpc: async () => ({ data: null, error: null }) }
}

const req = (id: string, body: Row) => new NextRequest(`http://localhost/api/content-feed/${id}/review`, {
  method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' },
})
const params = (id: string) => ({ params: Promise.resolve({ id }) })

beforeEach(() => {
  vi.clearAllMocks()
  updates = []
  const copy = { caption: 'Garden reopens.', slides: [{ content: { headline: 'Garden reopens' } }, { content: { headline: 'Saturday' } }] }
  rows = {
    [VC]: { id: VC, review_status: 'pending_review', client_workspace_id: WS, content: { kind: 'video_carousel', video_carousel_of: CAR }, carousel_copy: copy, generated_image_urls: ['s1', 's2'], hero_image: null },
    [CAR]: { id: CAR, review_status: 'pending_review', client_workspace_id: WS, content: null, content_class: 'factual', carousel_copy: copy, generated_image_urls: ['s1', 's2'], hero_image: null, guideline_verdict: null, lesson_check: null },
  }
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: PERSON } } }) } } as never)
  vi.mocked(createServiceClient).mockResolvedValue(service() as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, workspaceId: WS } as never)
})

describe('ENG-1215 — approving a video carousel approves its waiting carousel', () => {
  it('one click: both pieces approved, as the person, at the same time', async () => {
    const res = await POST(req(VC, { action: 'approve' }), params(VC))
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({ alsoApproved: [CAR] })
    expect(rows[CAR]).toMatchObject({ review_status: 'approved', reviewed_by: PERSON })
    expect(rows[VC]).toMatchObject({ review_status: 'approved', reviewed_by: PERSON })
    expect(rows[CAR].reviewed_at).toBe(rows[VC].reviewed_at)
    // The carousel's own morning extras start as on its own approval.
    expect(started).toHaveBeenCalledWith(expect.anything(), CAR)
  })

  it('a carousel already approved is left as it was; only the video carousel is approved', async () => {
    rows[CAR] = { ...rows[CAR], review_status: 'approved', reviewed_by: 'someone-else', reviewed_at: 'earlier' }
    const res = await POST(req(VC, { action: 'approve' }), params(VC))
    expect(res.status).toBe(200)
    expect(await res.json()).not.toHaveProperty('alsoApproved')
    expect(rows[CAR]).toMatchObject({ reviewed_by: 'someone-else', reviewed_at: 'earlier' })
    expect(updates.map((u) => u.id)).toEqual([VC])
  })

  it('a carousel that fails a check blocks the single approval, names the check, and approves nothing', async () => {
    rows[CAR] = { ...rows[CAR], guideline_verdict: 'violated' }
    const res = await POST(req(VC, { action: 'approve' }), params(VC))
    expect(res.status).toBe(422)
    const body = await res.json()
    expect(body).toMatchObject({ code: 'video_carousel_source_checks', check: 'guideline' })
    expect(body.error).toMatch(/Nothing was approved/)
    expect(body.error).toMatch(/standing rules/)
    expect(updates).toEqual([])
    expect(rows[VC].review_status).toBe('pending_review')
    expect(rows[CAR].review_status).toBe('pending_review')
  })

  it('own copy with unsupported claims, or slides not checked, is never approved through its video carousel', async () => {
    rows[CAR] = { ...rows[CAR], content_class: 'own_copy_unsupported' }
    let res = await POST(req(VC, { action: 'approve' }), params(VC))
    expect(res.status).toBe(422)
    expect((await res.json()).check).toBe('own_copy')
    const unchecked = { ...(rows[CAR].carousel_copy as object), render_metadata: { renderer: 'figma' } }
    // Only the carousel's render record changed: its words are the same, so it is not stale.
    rows[CAR] = { ...rows[CAR], content_class: 'factual', carousel_copy: unchecked }
    res = await POST(req(VC, { action: 'approve' }), params(VC))
    expect(res.status).toBe(422)
    expect((await res.json()).check).toBe('carousel_qa')
    expect(updates).toEqual([])
  })

  it('a rejected carousel refuses the video carousel\'s approval', async () => {
    rows[CAR] = { ...rows[CAR], review_status: 'rejected' }
    const res = await POST(req(VC, { action: 'approve' }), params(VC))
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('video_carousel_source_rejected')
    expect(updates).toEqual([])
  })

  it('review of #1591: a carousel re-rendered since (reset to draft) is never approved with slides the person did not see', async () => {
    rows[CAR] = { ...rows[CAR], review_status: 'draft', generated_image_urls: ['s1', 's3'] }
    const res = await POST(req(VC, { action: 'approve' }), params(VC))
    expect(res.status).toBe(409)
    const body = await res.json()
    expect(body.code).toBe('video_carousel_stale')
    expect(body.error).toMatch(/slides changed/)
    expect(updates).toEqual([])
  })

  it('review of #1591: a carousel whose words changed since is refused too', async () => {
    rows[CAR] = { ...rows[CAR], carousel_copy: { caption: 'Garden closes.', slides: [{ content: { headline: 'Garden reopens' } }, { content: { headline: 'Saturday' } }] } }
    const res = await POST(req(VC, { action: 'approve' }), params(VC))
    expect(res.status).toBe(409)
    expect((await res.json()).error).toMatch(/words changed/)
    expect(updates).toEqual([])
  })

  it('a carousel in another workspace is never approved through this one', async () => {
    rows[CAR] = { ...rows[CAR], client_workspace_id: 'ws-other' }
    const res = await POST(req(VC, { action: 'approve' }), params(VC))
    expect(res.status).toBe(409)
    expect((await res.json()).code).toBe('video_carousel_source_missing')
    expect(updates).toEqual([])
  })

  it('the write itself binds the slides: a re-render between the check and the write is not approved', async () => {
    const svc = service() as never
    expect(await approveCarouselWithVideo(svc, CAR, ['s1', 'OLD'], PERSON, 't')).toBe(false)
    expect(rows[CAR].review_status).toBe('pending_review')
    expect(await approveCarouselWithVideo(svc, CAR, ['s1', 's2'], PERSON, 't')).toBe(true)
    expect(rows[CAR]).toMatchObject({ review_status: 'approved', reviewed_by: PERSON })
  })

  it('rejecting the video carousel leaves the carousel waiting for review', async () => {
    const res = await POST(req(VC, { action: 'reject', rejection_reason: 'wrong clip' }), params(VC))
    expect(res.status).toBe(200)
    expect(rows[VC].review_status).toBe('rejected')
    expect(rows[CAR].review_status).toBe('pending_review')
    expect(updates.map((u) => u.id)).toEqual([VC])
  })

  it('approving a plain carousel touches nothing else', async () => {
    const res = await POST(req(CAR, { action: 'approve' }), params(CAR))
    expect(res.status).toBe(200)
    expect(updates.map((u) => u.id)).toEqual([CAR])
    expect(rows[VC].review_status).toBe('pending_review')
  })
})

describe('blockerSentence — PURE', () => {
  it('joins the checks in their own words', () => {
    expect(blockerSentence([{ check: 'guideline', detail: 'It broke a rule.' }, { check: 'carousel_qa', detail: 'A slide failed.' }])).toBe('It broke a rule; A slide failed')
  })
})
