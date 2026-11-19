/**
 * ENG-708 (PR C) — a targeted edit is queued at the picture's own size.
 *
 * A 1:1 Graphic edited at the carousel's 1080x1350 comes back as a centre-cropped 4:5 of itself.
 * The size read from the source variant's `render_metadata` goes to the queue. A carousel slide
 * with no stored size is read from its first slide: 1080x1350 still queues. A 3:4 slide, or a
 * slide that cannot be read, is refused before the job is queued.
 */
import sharp from 'sharp'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/ai/seedream-layer-runtime', () => ({ assertSeedreamLayerRuntimeSafe: () => undefined }))
vi.mock('@/lib/ai/seedream-targeted-edit', () => ({ requireSeedreamTargetedEditApiKey: () => undefined }))
vi.mock('@/lib/ai/seedream-image-edit-dispatch', () => ({ dispatchSeedreamImageEditSafely: vi.fn(async () => undefined) }))
const slideProbe = vi.hoisted(() => ({
  download: vi.fn(async (_url?: string): Promise<{ base64: string; mime: string } | null> => null),
}))
vi.mock('@/lib/storage/stored-picture-fetch', async (original) => {
  const actual = await original<typeof import('@/lib/storage/stored-picture-fetch')>()
  return { ...actual, downloadStoredImageAsBase64: (url: string) => slideProbe.download(url) }
})
// ENG-1152 — the queue reads who pays for the workspace; this double has no client_workspaces.
vi.mock('@/lib/usage/workspace-payer', async (importOriginal) =>
  (await import('@/lib/usage/__tests__/payer-test-double')).clientPaysDouble(await importOriginal()))

import { queueCarouselSeedreamImageEdit, resolveEditableCarouselVariant } from '@/lib/ai/seedream-image-edit-jobs'

function clientWith(variant: Record<string, unknown> | null) {
  const rpc = vi.fn(async () => ({ data: [{ id: 'job-1', status: 'queued', created_at: 'now', reused: false }], error: null }))
  const query = {
    select: vi.fn(() => query),
    eq: vi.fn(() => query),
    in: vi.fn(() => query),
    maybeSingle: vi.fn(async () => ({ data: variant, error: null })),
  }
  const client = { from: vi.fn(() => query), rpc }
  return { client, rpc }
}

const base = {
  publisherId: 'pub-1',
  workspaceId: 'ws-1',
  contentOutputId: 'out-1',
  sourceVariantId: 'var-1',
  slideNumber: 1,
  instruction: 'make the arrows bigger',
  selection: { type: 'bbox' as const, x1: 0, y1: 0, x2: 999, y2: 999 },
  protectedAreas: [],
  requestKey: '11111111-1111-4111-8111-111111111111',
}

describe('resolveEditableCarouselVariant (ENG-732)', () => {
  it('a mismatched pair is refused with the message naming the editable variant of that piece', async () => {
    const query = {
      select: vi.fn(() => query), eq: vi.fn(() => query), in: vi.fn(() => query),
      order: vi.fn(() => query), limit: vi.fn(() => query),
      maybeSingle: vi.fn()
        .mockResolvedValueOnce({ data: null, error: null })
        .mockResolvedValueOnce({ data: { id: 'var-selected' }, error: null }),
    }
    const client = { from: vi.fn(() => query) }
    await expect(resolveEditableCarouselVariant(client as never, {
      workspaceId: 'ws-1', contentOutputId: 'out-1', sourceVariantId: 'var-wrong',
    })).rejects.toThrow(/editable render of that piece is variant var-selected — call edit_carousel_image again with variant_id "var-selected"/)
  })

  it('a piece with no completed AI render says so instead of naming a variant', async () => {
    const query = {
      select: vi.fn(() => query), eq: vi.fn(() => query), in: vi.fn(() => query),
      order: vi.fn(() => query), limit: vi.fn(() => query),
      maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
    }
    const client = { from: vi.fn(() => query) }
    await expect(resolveEditableCarouselVariant(client as never, {
      workspaceId: 'ws-1', contentOutputId: 'out-1', sourceVariantId: 'var-wrong',
    })).rejects.toThrow(/has no completed AI \+ references render in this workspace/)
  })
})

describe('queueCarouselSeedreamImageEdit size', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    slideProbe.download.mockResolvedValue(null)
  })

  async function png(height: number): Promise<string> {
    const bytes = await sharp({ create: { width: 1080, height, channels: 3, background: '#112233' } }).png().toBuffer()
    return bytes.toString('base64')
  }

  it('a square Graphic queues at 1080x1080', async () => {
    const { client, rpc } = clientWith({
      id: 'var-1', image_urls: ['https://x/slide-1.png'], status: 'needs_review', method: 'ai_reference',
      render_metadata: { graphic: true, width: 1080, height: 1080, aspect_ratio: '1:1' },
    })
    await queueCarouselSeedreamImageEdit({ ...base, client: client as never })
    expect(rpc).toHaveBeenCalledWith('queue_seedream_image_edit', expect.objectContaining({ p_size: '1080x1080' }))
  })

  it('a carousel slide with no recorded shape queues at 1080x1350 when the first slide is 4:5', async () => {
    slideProbe.download.mockResolvedValue({ base64: await png(1350), mime: 'image/png' })
    const { client, rpc } = clientWith({
      id: 'var-1', image_urls: ['https://x/slide-1.png'], status: 'needs_review', method: 'ai_reference',
      render_metadata: { renderer: 'ai_reference' },
    })
    await queueCarouselSeedreamImageEdit({ ...base, client: client as never })
    expect(rpc).toHaveBeenCalledWith('queue_seedream_image_edit', expect.objectContaining({ p_size: '1080x1350' }))
  })

  it('does not queue a job when the unsized deck is 3:4 or its first slide cannot be read', async () => {
    const unsized = {
      id: 'var-1', image_urls: ['https://x/slide-1.png'], status: 'needs_review', method: 'ai_reference',
      render_metadata: { renderer: 'ai_reference' },
    }
    const unreadable = clientWith(unsized)
    await expect(queueCarouselSeedreamImageEdit({ ...base, client: unreadable.client as never })).rejects.toThrow(/different shape/)
    expect(unreadable.rpc).not.toHaveBeenCalled()

    slideProbe.download.mockResolvedValue({ base64: await png(1440), mime: 'image/png' })
    const tall = clientWith(unsized)
    await expect(queueCarouselSeedreamImageEdit({ ...base, client: tall.client as never })).rejects.toThrow(/different shape/)
    expect(tall.rpc).not.toHaveBeenCalled()
  })
})
