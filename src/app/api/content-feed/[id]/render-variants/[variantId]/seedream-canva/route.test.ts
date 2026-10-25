import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const mocks = vi.hoisted(() => ({
  variant: {
    id: '11111111-1111-4111-8111-111111111111',
    contentOutputId: 'output-1', runId: 'run-1', clientWorkspaceId: 'workspace-1',
    method: 'ai_reference', status: 'needs_review', attemptNumber: 1, isSelected: true,
    imageUrls: ['https://assets.example/slide-1.png', 'https://assets.example/slide-2.png'],
    qaSnapshot: null, renderMetadata: {},
    model: 'gpt-image-2', promptVersion: 'v4', createdAt: '2026-01-01', updatedAt: '2026-01-01',
  } as Record<string, unknown>,
  updateMetadataIf: vi.fn(),
  start: vi.fn(),
}))

function query(result: () => unknown) {
  const builder: Record<string, unknown> = {}
  for (const method of ['select', 'eq']) builder[method] = vi.fn(() => builder)
  builder.single = vi.fn(async () => ({ data: result() }))
  return builder
}

vi.mock('workflow/api', () => ({ start: mocks.start }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(async () => ({ auth: { getUser: async () => ({ data: { user: { id: 'user-1' } } }) } })),
  createServiceClient: vi.fn(async () => ({
    from: vi.fn((table: string) => query(() => table === 'content_outputs'
      ? { id: 'output-1', client_workspace_id: 'workspace-1' }
      : mocks.variant)),
  })),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', () => ({
  resolveWorkspaceActor: vi.fn(async () => ({ ok: true })),
  workspaceActorErrorResponse: vi.fn(() => Response.json({ error: 'Forbidden' }, { status: 403 })),
}))
vi.mock('@/lib/content/carousel-render-variants', () => ({
  mapCarouselRenderVariant: vi.fn((value) => value),
  updateCarouselRenderVariantMetadataIf: mocks.updateMetadataIf,
}))
vi.mock('@/workflows/seedream-canva-slide', () => ({ seedreamCanvaSlideWorkflow: vi.fn() }))
vi.mock('@/lib/storage/sign-display-links', () => ({
  signDisplayLinks: vi.fn(async (_client: unknown, value: unknown) => value),
}))
vi.mock('@/lib/content/run-seedream-canva-slide', () => ({
  startSeedreamCanvaSlide: vi.fn(async () => true),
  continueSeedreamCanvaSlide: vi.fn(async () => true),
}))

import { continueSeedreamCanvaSlide, startSeedreamCanvaSlide } from '@/lib/content/run-seedream-canva-slide'
import { signDisplayLinks } from '@/lib/storage/sign-display-links'
import { GET, POST } from './route'

const params = Promise.resolve({ id: 'output-1', variantId: '11111111-1111-4111-8111-111111111111' })
const post = (body: unknown) => POST(
  new NextRequest('http://localhost/api/seedream-canva', { method: 'POST', body: JSON.stringify(body) }),
  { params },
)
const recent = () => new Date().toISOString()
const slide = (overrides: Record<string, unknown>) => ({
  position: 1, runToken: 'old-token', updatedAt: recent(),
  sourceImageUrl: 'https://assets.example/slide-1.png', ...overrides,
})
const fix = { imageUrl: 'https://assets.example/fixed.png', beforeImageUrl: 'https://assets.example/slide-1.png', changes: ['Totoro on shirt 3'] }
const flag = { label: 'Totoro on shirt 3', reason: 'franchise', box: { x: 0.1, y: 0.1, width: 0.2, height: 0.2 } }

describe('Seedream Canva slide route', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.variant.renderMetadata = {}
    mocks.start.mockResolvedValue({ runId: 'workflow-1' })
    mocks.updateMetadataIf.mockImplementation(async ({ buildPatch }: { buildPatch: (value: unknown) => Record<string, unknown> | null }) => {
      const patch = buildPatch(mocks.variant)
      if (!patch) return { applied: false, variant: mocks.variant }
      mocks.variant = { ...mocks.variant, renderMetadata: { ...(mocks.variant.renderMetadata as object), ...patch } }
      return { applied: true, variant: mocks.variant }
    })
  })

  it('ENG-588: serves the slide pictures signed for this carousel\'s run, and stores the stored links', async () => {
    mocks.variant.renderMetadata = { seedream_canva: { version: 1, slides: [slide({ status: 'fix_review', copyrightFlags: [flag], pendingFix: fix })] } }
    vi.mocked(signDisplayLinks).mockImplementationOnce(async (_client, value) =>
      JSON.parse(JSON.stringify(value).replaceAll('https://assets.example/', 'https://signed.example/')))
    const response = await GET(new NextRequest('http://localhost/api/seedream-canva'), { params })
    const [served] = (await response.json()).slides
    expect(served).toMatchObject({ sourceImageUrl: 'https://signed.example/slide-1.png', pendingFix: { imageUrl: 'https://signed.example/fixed.png' } })
    expect(signDisplayLinks).toHaveBeenCalledWith(expect.anything(), expect.any(Array), { runIds: ['run-1'] })

    // An action stores the stored links, never the signed ones it just served.
    await post({ action: 'approve_fix', positions: [1] })
    const stored = (mocks.variant.renderMetadata as { seedream_canva: { slides: Array<Record<string, unknown>> } }).seedream_canva.slides[0]
    expect(JSON.stringify(stored)).not.toContain('signed.example')
  })

  it('lists no slides before anything was prepared', async () => {
    const response = await GET(new NextRequest('http://localhost/api/seedream-canva'), { params })
    await expect(response.json()).resolves.toEqual({ slideCount: 2, slides: [] })
  })

  it('starts a copyright check and a durable job for every slide on "prepare all"', async () => {
    const response = await post({ action: 'prepare' })
    expect(response.status).toBe(202)
    const body = await response.json()
    expect(body.slides.map((candidate: { status: string }) => candidate.status)).toEqual(['checking', 'checking'])
    expect(mocks.start).toHaveBeenCalledTimes(2)
    expect(mocks.start).toHaveBeenCalledWith(expect.any(Function), [expect.objectContaining({ position: 2, action: 'prepare' })])
  })

  it('does not restart a slide that is still running', async () => {
    mocks.variant.renderMetadata = { seedream_canva: { version: 1, slides: [slide({ status: 'layering' })] } }
    const response = await post({ action: 'prepare', positions: [1] })
    expect(response.status).toBe(409)
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('approving a fix splits the approved image into layers', async () => {
    mocks.variant.renderMetadata = { seedream_canva: { version: 1, slides: [slide({ status: 'fix_review', copyrightFlags: [flag], pendingFix: fix })] } }
    const response = await post({ action: 'approve_fix', positions: [1] })
    expect(response.status).toBe(202)
    const [stored] = (await response.json()).slides
    expect(stored).toMatchObject({ status: 'layering', approvedFix: fix })
    expect(stored).not.toHaveProperty('pendingFix')
    expect(mocks.start).toHaveBeenCalledWith(expect.any(Function), [expect.objectContaining({ action: 'prepare' })])
  })

  it('discarding a fix returns to the copyright choices without starting work', async () => {
    mocks.variant.renderMetadata = { seedream_canva: { version: 1, slides: [slide({ status: 'fix_review', copyrightFlags: [flag], pendingFix: fix })] } }
    const response = await post({ action: 'reject_fix', positions: [1] })
    expect((await response.json()).slides[0]).toMatchObject({ status: 'flagged', copyrightFlags: [flag] })
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('regenerates a slide Seedream could not split, and discarding the redraw returns to that failure', async () => {
    mocks.variant.renderMetadata = { seedream_canva: { version: 1, slides: [slide({ status: 'failed', errorKind: 'seedream_unprocessable', error: 'x' })] } }
    const response = await post({ action: 'regenerate', positions: [1] })
    expect(response.status).toBe(202)
    expect((await response.json()).slides[0]).toMatchObject({ status: 'fixing', fixReason: 'unprocessable' })
    expect(mocks.start).toHaveBeenCalledWith(expect.any(Function), [expect.objectContaining({ action: 'regenerate' })])

    const current = (mocks.variant.renderMetadata as { seedream_canva: { slides: Array<Record<string, unknown>> } }).seedream_canva.slides[0]
    mocks.variant.renderMetadata = { seedream_canva: { version: 1, slides: [{ ...current, status: 'fix_review', updatedAt: recent(), pendingFix: { ...fix, reason: 'unprocessable' } }] } }
    const discarded = await post({ action: 'reject_fix', positions: [1] })
    expect((await discarded.json()).slides[0]).toMatchObject({ status: 'failed', errorKind: 'seedream_unprocessable' })
  })

  it('offers regenerate only for a slide Seedream could not split', async () => {
    mocks.variant.renderMetadata = { seedream_canva: { version: 1, slides: [slide({ status: 'failed', errorKind: 'unexpected' })] } }
    expect((await post({ action: 'regenerate', positions: [1] })).status).toBe(409)
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('lets a slide stuck far past its normal time be started again', async () => {
    const eightMinutesAgo = new Date(Date.now() - 8 * 60_000).toISOString()
    mocks.variant.renderMetadata = { seedream_canva: { version: 1, slides: [slide({ status: 'layering', updatedAt: eightMinutesAgo, approvedFix: fix })] } }
    const listed = await GET(new NextRequest('http://localhost/api/seedream-canva'), { params })
    expect((await listed.json()).slides[0]).toMatchObject({ status: 'layering', overdue: true })

    const response = await post({ action: 'prepare', positions: [1] })
    expect(response.status).toBe(202)
    expect((await response.json()).slides[0]).toMatchObject({ status: 'layering', approvedFix: fix })
    expect(mocks.start).toHaveBeenCalledWith(expect.any(Function), [expect.objectContaining({ action: 'prepare' })])
  })

  it('never re-runs paid work whose outcome is unknown, and hides the job ids', async () => {
    const decompositionId = '0f8fad5b-d9cb-469f-a165-70867728950e'
    mocks.variant.renderMetadata = { seedream_canva: { version: 1, slides: [slide({ status: 'provider_unknown', errorKind: 'unexpected', error: 'unknown', publisherId: 'user-1', decompositionId })] } }
    for (const action of ['prepare', 'fix', 'regenerate']) {
      expect((await post({ action, positions: [1] })).status).toBe(409)
    }
    expect(mocks.start).not.toHaveBeenCalled()
    const listed = await (await GET(new NextRequest('http://localhost/api/seedream-canva'), { params })).json()
    expect(listed.slides[0]).toMatchObject({ status: 'provider_unknown' })
    expect(JSON.stringify(listed)).not.toContain(decompositionId)
    expect(JSON.stringify(listed)).not.toContain('user-1')
  })

  it('remembers a discarded fix so asking again does not reuse that result', async () => {
    const editJobId = '7c9e6679-7425-40de-944b-e07fc1f90ae7'
    mocks.variant.renderMetadata = { seedream_canva: { version: 1, slides: [slide({ status: 'fix_review', copyrightFlags: [flag], pendingFix: fix, editJobId })] } }
    await post({ action: 'reject_fix', positions: [1] })
    const stored = (mocks.variant.renderMetadata as { seedream_canva: { slides: Array<Record<string, unknown>> } }).seedream_canva.slides[0]
    expect(stored.rejectedEditJobIds).toEqual([editJobId])
  })

  it('records who started paid work so credits are reserved against them', async () => {
    await post({ action: 'prepare', positions: [1] })
    const stored = (mocks.variant.renderMetadata as { seedream_canva: { slides: Array<Record<string, unknown>> } }).seedream_canva.slides[0]
    expect(stored.publisherId).toBe('user-1')
  })

  it('refuses to approve a fix that is not waiting for review', async () => {
    mocks.variant.renderMetadata = { seedream_canva: { version: 1, slides: [slide({ status: 'flagged', copyrightFlags: [flag] })] } }
    const response = await post({ action: 'approve_fix', positions: [1] })
    expect(response.status).toBe(409)
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it('rebuilds from paid layers in this process and does not start the workflow', async () => {
    vi.mocked(continueSeedreamCanvaSlide).mockResolvedValueOnce(false)
    const response = await post({ action: 'prepare', positions: [1] })
    expect(response.status).toBe(202)
    expect(startSeedreamCanvaSlide).toHaveBeenCalled()
    expect(mocks.start).not.toHaveBeenCalled()
  })
})
