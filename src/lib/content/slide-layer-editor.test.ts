// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-2237 — saving an on-slide edit: refused edits leave nothing behind, a repeated save makes one version, a
 * published piece is never changed, and the new version records how the slide was edited.
 */

const mocks = vi.hoisted(() => ({
  source: null as unknown as Record<string, unknown>,
  variants: new Map<string, Record<string, unknown>>(),
  piece: { review_status: 'pending_review' } as Record<string, unknown>,
  splits: [] as Array<Record<string, unknown>>,
  assets: [] as Array<Record<string, unknown>>,
  create: vi.fn(),
  complete: vi.fn(),
  apply: vi.fn(),
  compose: vi.fn(),
  upload: vi.fn(),
  queue: vi.fn(),
  select: vi.fn(),
  backToReview: vi.fn(),
  showing: { id: 'v-saved', render_metadata: {} } as Record<string, unknown> | null,
}))

vi.mock('./edit-seedream-carousel-variant', () => ({
  loadSlideEditSource: vi.fn(async () => mocks.source),
  uploadSwappedSlide: mocks.upload,
}))
vi.mock('./carousel-render-variants', () => ({
  createCarouselRenderVariant: mocks.create,
  completeCarouselRenderVariant: mocks.complete,
  selectCarouselRenderVariant: mocks.select,
}))
vi.mock('./apply-seedream-carousel-edit', () => ({ applySeedreamCarouselEdit: mocks.apply, backToReview: mocks.backToReview }))
vi.mock('./compose-slide-layer-edits', () => ({ composeSlideLayerEdits: mocks.compose }))
vi.mock('./run-seedream-canva-slide', () => ({ stableSeedreamRequestKey: (parts: string[]) => `key:${parts.join('|')}` }))
vi.mock('@/lib/ai/seedream-layer-jobs', () => ({ queueCarouselSlideLayerJob: mocks.queue }))
vi.mock('@/lib/net/safe-fetch', () => ({ safeFetch: vi.fn(async () => new Response(new Uint8Array([1]))) }))

import { loadSlideLayerEditor, saveSlideLayerEdits, startSlideLayerSplit, SlideLayerEditorError, undoSlideLayerEdit } from './slide-layer-editor'

const HEADLINE = '00000000-0000-4000-8000-000000000003'
const PHOTO = '00000000-0000-4000-8000-000000000001'
const BASE = '00000000-0000-4000-8000-000000000000'

function fakeClient(): SupabaseClient {
  return {
    from(table: string) {
      const filters: Record<string, unknown> = {}
      const builder: Record<string, unknown> = {}
      for (const method of ['select', 'order', 'limit', 'is', 'in']) builder[method] = () => builder
      builder.eq = (column: string, value: unknown) => { filters[column] = value; return builder }
      const rows = () => {
        if (table === 'image_layer_decompositions') return mocks.splits.filter((row) => !filters.id || row.id === filters.id)
        if (table === 'image_layer_assets') return mocks.assets
        if (table === 'content_render_variants') {
          if (filters.is_selected === true) return [mocks.showing].filter(Boolean)
          return [mocks.variants.get(filters.id as string)].filter(Boolean)
        }
        return []
      }
      builder.maybeSingle = async () => ({ data: table === 'content_outputs' ? mocks.piece : rows()[0] ?? null, error: null })
      builder.then = (resolve: (value: unknown) => unknown) => resolve({ data: rows(), error: null })
      return builder
    },
    storage: { from: () => ({ download: async () => ({ data: new Blob([new Uint8Array([1])]), error: null }) }) },
  } as unknown as SupabaseClient
}

const client = fakeClient()
const base = { client, userId: 'u', workspaceId: 'w', contentOutputId: 'p', variantId: 's', position: 2, saveId: '00000000-0000-4000-8000-0000000000aa' }
const headlineBox = { x: 0.1, y: 0.6, width: 0.8, height: 0.1 }
const moved = { layerId: HEADLINE, box: { ...headlineBox, y: 0.3 }, tone: 'original' as const, color: null, shadow: false, backing: 'none' as const, hidden: false }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.piece = { review_status: 'pending_review' }
  mocks.variants.clear()
  mocks.source = {
    id: 's', runId: 'run', imageUrls: ['one.png', 'two.png'], qaSnapshot: { reasonCodes: ['painted_text_mismatch'] },
    renderMetadata: { width: 1080, height: 1350, slides: [{ position: 2, logo_stamp: { box: { x: 0.8, y: 0.04, width: 0.15, height: 0.07 } } }] },
  }
  mocks.splits = [{ id: 'd1', status: 'ready', workspace_id: 'w', source_image_url: 'two.png', error_message: null }]
  mocks.assets = [
    { id: BASE, kind: 'base', z_index: 0, name: null, description: null, storage_bucket: 'b', storage_path: 'base', bounding_box_normalized: null },
    { id: PHOTO, kind: 'layer', z_index: 1, name: 'Background photo', description: null, storage_bucket: 'b', storage_path: 'photo', bounding_box_normalized: [0, 0, 1000, 500] },
    { id: HEADLINE, kind: 'layer', z_index: 2, name: 'Headline text', description: null, storage_bucket: 'b', storage_path: 'head', bounding_box_normalized: [100, 600, 900, 700] },
  ]
  mocks.create.mockImplementation(async (params: { id: string }) => {
    const row = mocks.variants.get(params.id) ?? { id: params.id, status: 'rendering', renderMetadata: {} }
    mocks.variants.set(params.id, row)
    return row
  })
  mocks.complete.mockImplementation(async (params: { variantId: string; status: string; renderMetadata: Record<string, unknown>; imageUrls: string[] }) => {
    const row = { id: params.variantId, status: params.status, renderMetadata: params.renderMetadata, image_urls: params.imageUrls, render_metadata: params.renderMetadata }
    mocks.variants.set(params.variantId, row)
    return row
  })
  mocks.upload.mockResolvedValue(['one.png', 'edited.png'])
  mocks.compose.mockResolvedValue(Buffer.from('png'))
  mocks.apply.mockImplementation(async (_client: unknown, input: { resultVariantId: string }) => ({ status: 'applied', variant_id: input.resultVariantId, at: 'n' }))
})

describe('saveSlideLayerEdits', () => {
  it('saves a new version with slide 2 swapped, its hold reasons kept and how it was edited recorded', async () => {
    const result = await saveSlideLayerEdits({ ...base, edits: [moved] })
    expect(result).toMatchObject({ outcome: { status: 'applied' }, imageUrl: 'edited.png', previousVariantId: 's' })
    const write = mocks.complete.mock.calls[0][0] as { qaSnapshot: { reasonCodes: string[] }; renderMetadata: Record<string, unknown> }
    expect(write.qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['painted_text_mismatch', 'slide_layers_edit']))
    expect(write.renderMetadata).toMatchObject({
      renderer: 'slide_layers',
      parent_variant_id: 's',
      edited_slide_index: 1,
      slide_layer_edits: { 2: { original_url: 'two.png', decomposition_id: 'd1', result_url: 'edited.png', edits: [moved] } },
    })
    // The slide's old logo stamp is gone from its record; the record keeps where it was for reopening.
    expect(write.renderMetadata.slides).toEqual([{ position: 2 }])
    expect((write.renderMetadata.slide_layer_edits as Record<string, { logo_box: unknown }>)[2].logo_box).toEqual({ x: 0.8, y: 0.04, width: 0.15, height: 0.07 })
  })

  it('does not carry an earlier picture edit\'s "no visible change" check or instruction into the save', async () => {
    mocks.source = { ...mocks.source, renderMetadata: { ...(mocks.source.renderMetadata as object), edit_visible_change: { unchanged: true }, instruction: 'remove the box', selection: { type: 'point' } } }
    await saveSlideLayerEdits({ ...base, edits: [moved] })
    const write = mocks.complete.mock.calls[0][0] as { renderMetadata: Record<string, unknown> }
    expect(write.renderMetadata).toMatchObject({ edit_visible_change: null, instruction: null, selection: null })
  })

  it('makes one version for a repeated save', async () => {
    await saveSlideLayerEdits({ ...base, edits: [moved] })
    await saveSlideLayerEdits({ ...base, edits: [moved] })
    expect(mocks.compose).toHaveBeenCalledTimes(1)
    expect(mocks.create.mock.calls[0][0].id).toBe(mocks.create.mock.calls[1][0].id)
  })

  it('leaves nothing behind for a locked part, or for no change', async () => {
    await expect(saveSlideLayerEdits({ ...base, edits: [{ ...moved, layerId: PHOTO, box: { x: 0, y: 0, width: 1, height: 0.5 }, shadow: true }] })).rejects.toBeInstanceOf(SlideLayerEditorError)
    await expect(saveSlideLayerEdits({ ...base, edits: [{ ...moved, box: headlineBox }] })).rejects.toThrow(/Nothing was changed/)
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('never changes a published piece', async () => {
    mocks.piece = { review_status: 'published' }
    await expect(saveSlideLayerEdits({ ...base, edits: [moved] })).rejects.toThrow(/published/)
    expect(mocks.create).not.toHaveBeenCalled()
  })

  it('refuses a split of another picture', async () => {
    mocks.splits = [{ id: 'd1', status: 'ready', workspace_id: 'w', source_image_url: 'other.png', error_message: null }]
    await expect(saveSlideLayerEdits({ ...base, edits: [moved] })).rejects.toThrow(/not ready/)
  })
})

describe('startSlideLayerSplit', () => {
  it('reuses a split of the same picture instead of paying for another', async () => {
    expect(await startSlideLayerSplit(base)).toEqual({ state: 'ready', decompositionId: 'd1' })
    expect(mocks.queue).not.toHaveBeenCalled()
  })

  it('does not start a second split while the service has not answered for the first', async () => {
    mocks.splits = [{ id: 'd1', status: 'provider_unknown', workspace_id: 'w', source_image_url: 'two.png', error_message: null }]
    expect(await startSlideLayerSplit(base)).toEqual({ state: 'unknown', decompositionId: 'd1' })
    expect(mocks.queue).not.toHaveBeenCalled()
  })

  it('starts a split when the slide has none', async () => {
    mocks.splits = []
    mocks.queue.mockResolvedValue({ id: 'd2', status: 'queued' })
    expect(await startSlideLayerSplit(base)).toEqual({ state: 'working', decompositionId: 'd2', status: 'queued' })
    expect(mocks.queue).toHaveBeenCalledWith(expect.objectContaining({ sourceVariantId: 's', slideNumber: 2, size: 'auto', publisherId: 'u' }))
  })
})

describe('undoSlideLayerEdit', () => {
  beforeEach(() => {
    mocks.showing = { id: 'v-saved', render_metadata: {} }
  })

  it('puts the earlier version back and keeps the piece in review', async () => {
    mocks.variants.set('s', { id: 's' })
    await undoSlideLayerEdit({ client, userId: 'u', workspaceId: 'w', contentOutputId: 'p', toVariantId: 's', fromVariantId: 'v-saved' })
    expect(mocks.select).toHaveBeenCalledWith(expect.objectContaining({ variantId: 's', contentOutputId: 'p' }))
    expect(mocks.backToReview).toHaveBeenCalledWith(client, 'p', 'pending_review')
  })

  it('never changes a published piece', async () => {
    mocks.piece = { review_status: 'published' }
    await expect(undoSlideLayerEdit({ client, userId: 'u', workspaceId: 'w', contentOutputId: 'p', toVariantId: 's', fromVariantId: 'v-saved' })).rejects.toThrow(/published/)
    expect(mocks.select).not.toHaveBeenCalled()
  })

  it('never undoes a change put in use after the save, or one being made now', async () => {
    mocks.variants.set('s', { id: 's' })
    mocks.showing = { id: 'v-newer', render_metadata: {} }
    await expect(undoSlideLayerEdit({ client, userId: 'u', workspaceId: 'w', contentOutputId: 'p', toVariantId: 's', fromVariantId: 'v-saved' })).rejects.toThrow(/changed after your save/)
    mocks.showing = { id: 'v-saved', render_metadata: { slide_change_claim: { owner: 'fix', expires_at: new Date(Date.now() + 60_000).toISOString() } } }
    await expect(undoSlideLayerEdit({ client, userId: 'u', workspaceId: 'w', contentOutputId: 'p', toVariantId: 's', fromVariantId: 'v-saved' })).rejects.toThrow(/being made right now/)
    expect(mocks.select).not.toHaveBeenCalled()
  })
})

describe('a slide whose saved edit lost its layers', () => {
  it('says the layers are gone instead of offering a split that cannot run', async () => {
    mocks.source = { ...mocks.source, imageUrls: ['one.png', 'edited.png'], renderMetadata: { width: 1080, height: 1350, slide_layer_edits: { 2: { original_url: 'two.png', decomposition_id: 'd1', result_url: 'edited.png', edits: [] } } } }
    mocks.splits = [{ id: 'd1', status: 'expired', workspace_id: 'w', source_image_url: 'two.png', error_message: null }]
    expect(await startSlideLayerSplit(base)).toEqual({ state: 'gone' })
    expect(mocks.queue).not.toHaveBeenCalled()
    expect((await loadSlideLayerEditor(base)).split).toEqual({ state: 'gone' })
  })

  it('answers 404 for a slide the carousel does not have', async () => {
    await expect(loadSlideLayerEditor({ ...base, position: 9 })).rejects.toMatchObject({ status: 404 })
  })
})
