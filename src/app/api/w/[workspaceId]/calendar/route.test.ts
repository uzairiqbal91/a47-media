/**
 * ENG-1073 — GET /api/w/[workspaceId]/calendar: who may read it, which windows it accepts, and that
 * the response carries only the whitelisted fields.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest, NextResponse } from 'next/server'

const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111'
const USER_ID = '33333333-3333-4333-8333-333333333333'

const mocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  resolveWorkspaceActor: vi.fn(),
  assertCanReview: vi.fn(),
}))

vi.mock('@/lib/supabase/server', () => ({ createClient: mocks.createClient }))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/workspace/resolve-workspace-actor')>()),
  resolveWorkspaceActor: mocks.resolveWorkspaceActor,
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ assertCanReview: mocks.assertCanReview }))

import { GET } from './route'

const params = { params: Promise.resolve({ workspaceId: WORKSPACE_ID }) }

function request(query: string) {
  return new NextRequest(`http://localhost/api/w/${WORKSPACE_ID}/calendar${query}`)
}

const WEEK = '?from=2026-10-05T00:00:00.000Z&to=2026-10-12T00:00:00.000Z'

/** Rows as the store holds them — internal fields included, so a leak would show. */
function storeClient() {
  const rows: Record<string, unknown> = {
    daily_plan_items: [
      {
        id: 'item-1', kind: 'pick', decision: 'keep', swapped_from_item_id: null, position: 0,
        headline: 'Oat cold brew launch', slot_at: '2026-10-06T09:00:00.000Z', execution_status: 'failed',
        content_output_id: 'out-1', published_at: null, published_url: null,
        failure_reason: 'SECRET_FAILURE_REASON', sources: [{ url: 'https://internal.example' }], scores: { x: 1 },
        post_id: 'sp_secret', agent_task_id: 'task-secret',
      },
    ],
    content_output_posts: [
      {
        id: 'post-2', content_output_id: 'out-2', platform: 'instagram', status: 'failed', url: null,
        updated_at: '2026-10-07T10:00:00.000Z', error_message: 'SECRET_ERROR_MESSAGE',
      },
    ],
    content_outputs: [
      { id: 'out-1', review_status: 'approved', generated_image_urls: ['https://cdn.example/1.png'], hero_image: null, carousel_copy: null },
      { id: 'out-2', review_status: 'approved', generated_image_urls: [], hero_image: null, carousel_copy: null },
    ],
    editorial_routines: { timezone: 'Asia/Dubai', slot_times: ['09:00:00', '13:00:00'], paused_at: null, status: 'active', platforms: ['instagram'] },
  }
  return {
    from(table: string) {
      let select = ''
      const builder: Record<string, unknown> = {}
      for (const method of ['eq', 'in', 'gte', 'lt', 'order', 'limit']) builder[method] = () => builder
      builder.select = (columns: string) => {
        select = columns
        return builder
      }
      const result = () => ({
        // The "planned elsewhere" lookup finds nothing.
        data: table === 'daily_plan_items' && select === 'content_output_id' ? [] : rows[table],
        error: null,
      })
      builder.maybeSingle = async () => result()
      builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(result()).then(resolve)
      return builder
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: { id: USER_ID } } }) } })
  mocks.resolveWorkspaceActor.mockResolvedValue({ ok: true, client: storeClient(), workspaceId: WORKSPACE_ID })
  mocks.assertCanReview.mockResolvedValue(null)
})

describe('GET /api/w/[workspaceId]/calendar', () => {
  it('401 without a user', async () => {
    mocks.createClient.mockResolvedValue({ auth: { getUser: async () => ({ data: { user: null } }) } })
    const res = await GET(request(WEEK), params)
    expect(res.status).toBe(401)
    expect(mocks.resolveWorkspaceActor).not.toHaveBeenCalled()
  })

  it('403 when the actor may not open the workspace', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: false, reason: 'not_authorized' })
    const res = await GET(request(WEEK), params)
    expect(res.status).toBe(403)
    expect(mocks.assertCanReview).not.toHaveBeenCalled()
  })

  it('500 when the actor lookup fails', async () => {
    mocks.resolveWorkspaceActor.mockResolvedValue({ ok: false, reason: 'infra_error', error: 'db down' })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const res = await GET(request(WEEK), params)
    expect(res.status).toBe(500)
  })

  it('returns the review refusal (403)', async () => {
    mocks.assertCanReview.mockResolvedValue(NextResponse.json({ error: 'Forbidden' }, { status: 403 }))
    const res = await GET(request(WEEK), params)
    expect(res.status).toBe(403)
    expect(mocks.assertCanReview).toHaveBeenCalledWith(expect.anything(), USER_ID, WORKSPACE_ID)
  })

  it('returns the unavailable access check (503)', async () => {
    mocks.assertCanReview.mockResolvedValue(
      NextResponse.json({ error: 'access_check_unavailable' }, { status: 503, headers: { 'Retry-After': '5' } }),
    )
    const res = await GET(request(WEEK), params)
    expect(res.status).toBe(503)
  })

  it.each([
    ['missing from', '?to=2026-10-12T00:00:00.000Z'],
    ['missing to', '?from=2026-10-05T00:00:00.000Z'],
    ['unparseable', '?from=yesterday&to=2026-10-12T00:00:00.000Z'],
    ['a bare date', '?from=2026-10-05&to=2026-10-12'],
    ['not a real instant', '?from=2026-13-45T00:00:00Z&to=2026-10-12T00:00:00.000Z'],
    ['repeated', '?from=2026-10-05T00:00:00Z&from=2026-10-06T00:00:00Z&to=2026-10-12T00:00:00Z'],
    ['inverted', '?from=2026-10-12T00:00:00.000Z&to=2026-10-05T00:00:00.000Z'],
    ['empty', '?from=2026-10-05T00:00:00.000Z&to=2026-10-05T00:00:00.000Z'],
    ['longer than 42 days', '?from=2026-10-01T00:00:00.000Z&to=2026-11-12T00:00:01.000Z'],
  ])('400 for a %s range', async (_name, query) => {
    const res = await GET(request(query), params)
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'invalid_range' })
  })

  it('accepts exactly 42 days', async () => {
    const res = await GET(request('?from=2026-10-01T00:00:00.000Z&to=2026-11-12T00:00:00.000Z'), params)
    expect(res.status).toBe(200)
  })

  it('200 with whitelisted fields only', async () => {
    const res = await GET(request(WEEK), params)
    expect(res.status).toBe(200)
    const text = await res.text()
    const body = JSON.parse(text)

    expect(Object.keys(body).sort()).toEqual(['entries', 'postingTimes', 'range', 'truncated'])
    expect(body.range).toEqual({ from: '2026-10-05T00:00:00.000Z', to: '2026-10-12T00:00:00.000Z' })
    expect(body.postingTimes).toEqual({ timezone: 'Asia/Dubai', slotTimes: ['09:00', '13:00'], paused: false })
    expect(body.truncated).toBe(false)
    expect(body.entries).toHaveLength(2)
    for (const entry of body.entries) {
      expect(Object.keys(entry).sort()).toEqual(
        ['at', 'contentOutputId', 'key', 'platform', 'postUrl', 'status', 'thumbnailUrl', 'title'],
      )
    }
    expect(body.entries.map((e: { key: string; status: string }) => [e.key, e.status])).toEqual([
      ['item:item-1', 'failed'],
      ['post:out-2:instagram', 'failed'],
    ])

    for (const secret of ['SECRET_FAILURE_REASON', 'SECRET_ERROR_MESSAGE', 'sp_secret', 'task-secret', 'internal.example']) {
      expect(text).not.toContain(secret)
    }
    for (const field of ['failure_reason', 'error_message', 'sources', 'scores', 'post_id', 'agent_task_id']) {
      expect(text).not.toContain(field)
    }
  })

  it('500 when the store fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    mocks.resolveWorkspaceActor.mockResolvedValue({
      ok: true,
      workspaceId: WORKSPACE_ID,
      client: {
        from() {
          const builder: Record<string, unknown> = {}
          for (const method of ['select', 'eq', 'in', 'gte', 'lt', 'order', 'limit']) builder[method] = () => builder
          const failed = { data: null, error: { code: '57014', message: 'statement timeout' } }
          builder.maybeSingle = async () => failed
          builder.then = (resolve: (value: unknown) => unknown) => Promise.resolve(failed).then(resolve)
          return builder
        },
      },
    })
    const res = await GET(request(WEEK), params)
    expect(res.status).toBe(500)
    expect(await res.text()).not.toContain('statement timeout')
  })
})
