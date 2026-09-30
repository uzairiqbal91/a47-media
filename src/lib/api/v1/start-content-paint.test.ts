/**
 * ENG-917 (review round 1, scope) — a v1 paint start is a machine run: nobody in chat can be asked,
 * so on a "no illustrations" deck the render is UNATTENDED (artwork plus a review note), decided by
 * the route and never by a request field. The strict body schema refuses any such field outright.
 */
import { NextRequest } from 'next/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ renderVariants: vi.fn(), renderHtml: vi.fn() }))
vi.mock('@/lib/api/v1/machine-auth', async (orig) => ({
  ...(await orig<typeof import('@/lib/api/v1/machine-auth')>()),
  verifyMachineBearerToken: () => true,
  logV1Request: () => {},
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async () => ({ ok: true, actorUserId: ACTOR, workspaceId: 'ws-1' })),
}))
vi.mock('@/lib/workspace/mc-capability-gates', () => ({ forbidIfLimited: vi.fn(async () => null) }))
vi.mock('@/lib/content/render-carousel-variants', () => ({ renderCarouselVariantsForRun: (...a: unknown[]) => mocks.renderVariants(...a) }))
vi.mock('@/lib/content/render-html-carousel', () => ({ renderHtmlCarouselForRun: (...a: unknown[]) => mocks.renderHtml(...a) }))
vi.mock('@/lib/content/carousel-render-events', () => ({ recordCarouselRenderEvent: vi.fn(async () => {}) }))
vi.mock('@/lib/api/v1/generation-status', () => ({
  readContentRenderStatus: vi.fn(async () => ({ ok: true, data: { status: 'complete' } })),
}))
vi.mock('@/lib/supabase/server', () => ({
  createServiceClient: async () => {
    const query = {
      select: () => query,
      eq: () => query,
      maybeSingle: async () => ({
        data: { id: OUTPUT, run_id: 'run-1', client_workspace_id: 'ws-1', runs: { metadata: {}, format_specs: { spec_name: CAROUSEL } } },
        error: null,
      }),
    }
    return { from: () => query }
  },
}))

import { CAROUSEL_FORMATS } from '@/lib/wizard/format-config'
import { handleV1ContentPaintStart } from '@/lib/api/v1/start-content-paint'

const ACTOR = '11111111-1111-4111-8111-111111111111'
const OUTPUT = '22222222-2222-4222-8222-222222222222'
const CAROUSEL = CAROUSEL_FORMATS[0]

const request = (body: unknown) => new NextRequest(`https://a47.example/api/v1/content/${OUTPUT}/render`, {
  method: 'POST',
  headers: { 'x-actor-id': ACTOR, 'content-type': 'application/json' },
  body: JSON.stringify(body),
})

beforeEach(() => {
  vi.clearAllMocks()
  mocks.renderVariants.mockResolvedValue({ ok: true, rendered: 3, total: 3, imageUrls: [], variants: [] })
  mocks.renderHtml.mockResolvedValue({ ok: true, rendered: 3, total: 3, imageUrls: ['a', 'b', 'c'] })
})

describe('ENG-917 — a v1 paint start renders unattended', () => {
  it('a full render: artwork for the no-photo slides, with the note — set by the route', async () => {
    const response = await handleV1ContentPaintStart(request({ method: 'ai_reference' }), { route: 'test', contentOutputId: OUTPUT, mode: 'render', maxDurationSeconds: 300 })
    expect(response.status).toBe(200)
    expect(mocks.renderVariants).toHaveBeenCalledWith(expect.objectContaining({ runId: 'run-1', unattended: true, actorUserId: ACTOR }))
  })

  it('a slide re-render: the same', async () => {
    await handleV1ContentPaintStart(request({ slideIndex: 1 }), { route: 'test', contentOutputId: OUTPUT, mode: 'slide', maxDurationSeconds: 300 })
    expect(mocks.renderHtml).toHaveBeenCalledWith('run-1', expect.anything(), 'ws-1', expect.objectContaining({ unattended: true }))
  })

  it('a caller cannot choose it: a request field for it is refused by the strict body', async () => {
    const response = await handleV1ContentPaintStart(request({ method: 'ai_reference', unattended: false }), { route: 'test', contentOutputId: OUTPUT, mode: 'render', maxDurationSeconds: 300 })
    expect(response.status).toBe(400)
    expect(mocks.renderVariants).not.toHaveBeenCalled()
  })
})
