/**
 * U13 — the human review route.
 *  · A STAFFER approving a client's/colleague's NON-regulated content succeeds (200): the fetch AND
 *    update go through the SERVICE client, so the owner-only content_outputs RLS can't 0-row it into
 *    a false 404 (R10).
 *  · A regulated workspace routes the decision to the compliance gate (403), never a review_status
 *    shadow-flip (R14).
 *  · Reject schedules learning via `after()` (not bare `void`) so the Haiku distill survives the
 *    response on Vercel.
 * We mock the auth user + service client + the authorizer; this proves the wiring.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextRequest } from 'next/server'

const afterMock = vi.fn()
vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server')
  return { ...actual, after: (...args: unknown[]) => afterMock(...args) }
})
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn(), createServiceClient: vi.fn() }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async () => {
  const actual = await vi.importActual<typeof import('@/lib/workspace/resolve-workspace-actor')>(
    '@/lib/workspace/resolve-workspace-actor',
  )
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/learning/record-rejection', () => ({
  recordRejectionLearning: vi.fn().mockResolvedValue(undefined),
}))

import { createClient, createServiceClient } from '@/lib/supabase/server'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { recordRejectionLearning } from '@/lib/learning/record-rejection'
import { POST } from '@/app/api/content-feed/[id]/review/route'

const WS = '11111111-1111-1111-1111-111111111111'
const STAFF = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'
const CLIENT = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' // the run publisher (owner), NOT the staff viewer
const CO = 'dddddddd-dddd-dddd-dddd-dddddddddddd'
const getUser = vi.fn()

function req(body: Record<string, unknown>) {
  return new NextRequest(`http://localhost/api/content-feed/${CO}/review`, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  })
}
const PARAMS = { params: Promise.resolve({ id: CO }) }

/** Service client: content_outputs select→single, compliance_workspace_config→maybeSingle (regulated
 *  or not), content_outputs update→single. Captures whether update ran. */
function makeService(cfg: { regulated: boolean; onUpdate?: (updates?: unknown) => void; carouselCopy?: unknown; heroImage?: unknown }) {
  let table = ''
  let op: 'select' | 'update' = 'select'
  const b: Record<string, unknown> = {}
  b.from = (t: string) => {
    table = t
    op = 'select'
    return b
  }
  b.select = () => b
  b.eq = () => b
  b.is = () => b
  b.update = (updates?: unknown) => {
    op = 'update'
    cfg.onUpdate?.(updates)
    return b
  }
  b.rpc = async (name: string) => {
    if (name === 'is_staff') return { data: true, error: null }
    if (name === 'get_allowlisted_workspaces') return { data: [], error: null }
    return { data: null, error: null }
  }
  b.maybeSingle = () =>
    Promise.resolve({ data: cfg.regulated ? { jurisdiction: 'AE' } : null, error: null })
  b.single = () => {
    if (table === 'content_outputs' && op === 'select') {
      return Promise.resolve({
        data: {
          id: CO,
          review_status: 'pending_review',
          client_workspace_id: WS,
          content: { body: 'sample' },
          carousel_copy: cfg.carouselCopy,
          hero_image: cfg.heroImage ?? null,
          runs: { publisher_id: CLIENT },
        },
        error: null,
      })
    }
    if (table === 'content_outputs' && op === 'update') {
      return Promise.resolve({
        data: {
          id: CO,
          review_status: 'approved',
          reviewed_by: STAFF,
          reviewed_at: 't',
          rejection_reason: null,
        },
        error: null,
      })
    }
    return Promise.resolve({ data: null, error: null })
  }
  return b
}

beforeEach(() => {
  vi.clearAllMocks()
  afterMock.mockImplementation((_fn: () => unknown) => {
    // Capture scheduling only — do not run learning inline in the unit harness.
  })
  getUser.mockResolvedValue({ data: { user: { id: STAFF } } })
  vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as never)
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true,
    workspace: { id: WS, created_by: CLIENT },
    client: {} as never,
    workspaceId: WS,
    actorUserId: STAFF,
    via: 'staff',
  } as never)
})

describe('content-feed review route (U13)', () => {
  it('lets a staffer approve a client-generated NON-regulated output (service client → 200)', async () => {
    const onUpdate = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(makeService({ regulated: false, onUpdate }) as never)
    const res = await POST(req({ action: 'approve' }), PARAMS)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.contentOutput.review_status).toBe('approved')
    expect(onUpdate).toHaveBeenCalledTimes(1) // the update actually ran (not RLS-0-rowed into a 404)
    // ENG-1197 — an approval schedules one after-response job: an accepted morning slideshow may start.
    expect(afterMock).toHaveBeenCalledTimes(1)
  })

  it('routes a REGULATED workspace to the compliance gate (403), never a review_status flip', async () => {
    const onUpdate = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(makeService({ regulated: true, onUpdate }) as never)
    const res = await POST(req({ action: 'approve' }), PARAMS)
    expect(res.status).toBe(403)
    expect((await res.json()).error).toMatch(/regulated/i)
    expect(onUpdate).not.toHaveBeenCalled() // no shadow approval
  })

  it('blocks a regulated REJECT via this path too', async () => {
    const onUpdate = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(makeService({ regulated: true, onUpdate }) as never)
    const res = await POST(req({ action: 'reject', rejection_reason: 'off-brand' }), PARAMS)
    expect(res.status).toBe(403)
    expect(onUpdate).not.toHaveBeenCalled()
    expect(afterMock).not.toHaveBeenCalled()
  })

  it('schedules rejection learning via after() so the distill survives the response', async () => {
    const onUpdate = vi.fn()
    const service = makeService({ regulated: false, onUpdate })
    const originalSingle = service.single as () => Promise<{
      data: Record<string, unknown> | null
      error: null
    }>
    service.single = () =>
      originalSingle.call(service).then((res) => {
        if (res.data && 'content' in res.data) return res
        return {
          data: {
            id: CO,
            review_status: 'rejected',
            reviewed_by: STAFF,
            reviewed_at: 't',
            rejection_reason: 'off-brand tone',
          },
          error: null,
        }
      })
    vi.mocked(createServiceClient).mockResolvedValue(service as never)

    const res = await POST(req({ action: 'reject', rejection_reason: 'off-brand tone' }), PARAMS)
    expect(res.status).toBe(200)
    expect(onUpdate).toHaveBeenCalledTimes(1)
    expect(afterMock).toHaveBeenCalledTimes(1)

    // Run the scheduled callback — proves we handed after() a real learning invocation.
    const scheduled = afterMock.mock.calls[0][0] as () => Promise<void>
    await scheduled()
    expect(recordRejectionLearning).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: WS,
        contentOutputId: CO,
        createdBy: STAFF,
        rejectionReason: 'off-brand tone',
      }),
    )
  })

  it('ENG-588: saves a rejection reason quoting a signed picture link with the stored pointer', async () => {
    vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://proj.supabase.co')
    try {
      const onUpdate = vi.fn()
      vi.mocked(createServiceClient).mockResolvedValue(makeService({ regulated: false, onUpdate }) as never)
      const signed = 'https://proj.supabase.co/storage/v1/object/sign/hero-images/run-1/hero.png?token=eyJh.eyJ1.c2ln'
      const res = await POST(req({ action: 'reject', rejection_reason: `Wrong face in ${signed}` }), PARAMS)
      expect(res.status).toBe(200)
      expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
        rejection_reason: 'Wrong face in https://proj.supabase.co/storage/v1/object/public/hero-images/run-1/hero.png',
      }))
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('refuses approval of a THIS-PIPELINE carousel until a QA snapshot exists', async () => {
    const onUpdate = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(makeService({
      regulated: false,
      onUpdate,
      carouselCopy: {
        slides: [{ content: { headline: 'Incomplete render' } }],
        // The renderer key is what puts a carousel under the gate at all.
        render_metadata: { renderer: 'html_css', version: 2 },
      },
    }) as never)

    const res = await POST(req({ action: 'approve' }), PARAMS)
    expect(res.status).toBe(422)
    expect(await res.json()).toMatchObject({ code: 'carousel_qa_required' })
    expect(onUpdate).not.toHaveBeenCalled()
  })

  it('ENG-859 — refuses approval while an article\'s pictures are still being made', async () => {
    for (const heroImage of [
      { status: 'generating' },
      { status: 'completed', image_url: 'https://x/h.png', body_images: 'pending' },
    ]) {
      const onUpdate = vi.fn()
      vi.mocked(createServiceClient).mockResolvedValue(makeService({ regulated: false, onUpdate, heroImage }) as never)
      const res = await POST(req({ action: 'approve' }), PARAMS)
      expect(res.status).toBe(409)
      const body = await res.json()
      expect(body.code).toBe('pictures_pending')
      expect(body.error).toMatch(/still being made\. Approve it once they are in/)
      expect(onUpdate).not.toHaveBeenCalled()
    }
  })

  it('ENG-859 — a FAILED cover does not hold approval, and reject is never held', async () => {
    const onApprove = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(
      makeService({ regulated: false, onUpdate: onApprove, heroImage: { status: 'failed', error: 'x' } }) as never,
    )
    expect((await POST(req({ action: 'approve' }), PARAMS)).status).toBe(200)
    expect(onApprove).toHaveBeenCalledTimes(1)

    const onReject = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(
      makeService({ regulated: false, onUpdate: onReject, heroImage: { status: 'generating' } }) as never,
    )
    await POST(req({ action: 'reject', rejection_reason: 'off-brand' }), PARAMS)
    expect(onReject).toHaveBeenCalledTimes(1)
  })

  it('GRANDFATHERS a pre-ENG-197 carousel — no renderer key, approval proceeds', async () => {
    // 979 live carousels look exactly like this; 35 were awaiting review when this was measured.
    const onUpdate = vi.fn()
    vi.mocked(createServiceClient).mockResolvedValue(makeService({
      regulated: false,
      onUpdate,
      carouselCopy: { slides: [{ content: { headline: 'Made before this feature existed' } }] },
    }) as never)

    const res = await POST(req({ action: 'approve' }), PARAMS)
    expect(res.status).not.toBe(422)
    expect(onUpdate).toHaveBeenCalled()
  })
})
