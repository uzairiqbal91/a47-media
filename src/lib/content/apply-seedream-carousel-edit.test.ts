import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * ENG-2010 — an in-memory carousel: rows of `content_render_variants` and one piece. The variant
 * helpers are faked over the same rows, so the test reads what the apply did to them.
 */
type Row = Record<string, unknown> & { id: string; render_metadata: Record<string, unknown> }
const store = vi.hoisted(() => ({
  variants: new Map<string, Record<string, unknown>>(),
  piece: { id: 'p', review_status: 'pending_review' } as Record<string, unknown>,
  selected: [] as string[],
}))

vi.mock('./carousel-render-variants', async () => {
  const actual = await vi.importActual<typeof import('./carousel-render-variants')>('./carousel-render-variants')
  const map = (row: Record<string, unknown>) => actual.mapCarouselRenderVariant(row)
  return {
    ...actual,
    createCarouselRenderVariant: vi.fn(async (params: { id: string; contentOutputId: string; runId: string; clientWorkspaceId: string; method: string }) => {
      const existing = store.variants.get(params.id)
      if (existing) return map(existing)
      const row = { id: params.id, content_output_id: params.contentOutputId, run_id: params.runId, client_workspace_id: params.clientWorkspaceId, method: params.method, status: 'rendering', is_selected: false, image_urls: [], render_metadata: {}, created_at: 'n', updated_at: 'n' }
      store.variants.set(params.id, row)
      return map(row)
    }),
    completeCarouselRenderVariant: vi.fn(async (params: { variantId: string; status: string; imageUrls: string[]; renderMetadata?: Record<string, unknown> }) => {
      const row = { ...store.variants.get(params.variantId)!, status: params.status, image_urls: params.imageUrls, render_metadata: params.renderMetadata ?? {} }
      store.variants.set(params.variantId, row)
      return map(row)
    }),
    selectCarouselRenderVariant: vi.fn(async (params: { variantId: string }) => {
      for (const [id, row] of store.variants) store.variants.set(id, { ...row, is_selected: id === params.variantId })
      store.selected.push(params.variantId)
      store.piece = { ...store.piece, review_status: 'draft' }
    }),
    updateCarouselRenderVariantMetadataIf: vi.fn(async (params: { variantId: string; buildPatch: (v: ReturnType<typeof map>) => Record<string, unknown> | null }) => {
      const row = store.variants.get(params.variantId)!
      const patch = params.buildPatch(map(row))
      if (!patch) return { variant: map(row), applied: false }
      const next = { ...row, render_metadata: { ...(row.render_metadata as object), ...patch } }
      store.variants.set(params.variantId, next)
      return { variant: map(next), applied: true }
    }),
  }
})

import { applySeedreamCarouselEdit, stackedVariantId } from './apply-seedream-carousel-edit'

/** Just the reads and the one write the apply makes itself. */
function fakeClient(): SupabaseClient {
  return {
    from(table: string) {
      const filters: Record<string, unknown> = {}
      let update: Record<string, unknown> | null = null
      const builder = {
        select: () => builder,
        update: (values: Record<string, unknown>) => { update = values; return builder },
        eq: (column: string, value: unknown) => {
          filters[column] = value
          if (update && table === 'content_outputs' && 'review_status' in filters) {
            if (store.piece.review_status === filters.review_status) store.piece = { ...store.piece, ...update }
            return Promise.resolve({ error: null })
          }
          return builder
        },
        maybeSingle: async () => {
          if (table === 'content_outputs') return { data: store.piece, error: null }
          const rows = [...store.variants.values()].filter((row) => Object.entries(filters).every(([key, value]) => row[key] === value))
          return { data: rows[0] ?? null, error: null }
        },
      }
      return builder
    },
  } as unknown as SupabaseClient
}

const variant = (id: string, urls: string[], over: Partial<Row> = {}): Row => ({
  id, content_output_id: 'p', run_id: 'run', client_workspace_id: 'w', method: 'ai_reference', status: 'needs_review',
  is_selected: false, image_urls: urls, render_metadata: { expected_count: urls.length }, created_at: 'n', updated_at: 'n', ...over,
})
const edited = (id: string, parent: string, urls: string[], slideIndex: number) =>
  variant(id, urls, { render_metadata: { expected_count: urls.length, parent_variant_id: parent, edited_slide_index: slideIndex, instruction: 'remove the box' } })

const client = fakeClient()
const outcome = (id: string) => (store.variants.get(id)!.render_metadata as Record<string, unknown>).edit_apply as Record<string, unknown>

beforeEach(() => {
  store.variants.clear()
  store.selected = []
  store.piece = { id: 'p', review_status: 'pending_review' }
})

describe('applySeedreamCarouselEdit (ENG-2010)', () => {
  it('puts the edit in use when the version it started from is still showing, and keeps the piece in review', async () => {
    store.variants.set('s', variant('s', ['a', 'b', 'c'], { is_selected: true }))
    store.variants.set('r', edited('r', 's', ['a', 'B2', 'c'], 1))
    const result = await applySeedreamCarouselEdit(client, { editId: 'e1', resultVariantId: 'r', actorUserId: 'u', waitMs: 0 })
    expect(result).toMatchObject({ status: 'applied', variant_id: 'r' })
    expect(store.selected).toEqual(['r'])
    expect(outcome('r')).toMatchObject({ status: 'applied', variant_id: 'r' })
    expect(store.piece.review_status).toBe('pending_review')
    expect((store.variants.get('s')!.render_metadata as Record<string, unknown>).slide_change_claim).toBeNull()
  })

  it('stacks on an earlier edit that landed first: both slides end up in one version', async () => {
    store.variants.set('s', variant('s', ['a', 'b', 'c']))
    store.variants.set('r1', edited('r1', 's', ['A1', 'b', 'c'], 0))
    store.variants.set('r1', { ...store.variants.get('r1')!, is_selected: true })
    store.variants.set('r2', edited('r2', 's', ['a', 'b', 'C3'], 2))
    const result = await applySeedreamCarouselEdit(client, { editId: 'e2', resultVariantId: 'r2', actorUserId: 'u', waitMs: 0 })
    const stacked = stackedVariantId('e2')
    expect(result).toMatchObject({ status: 'applied', variant_id: stacked })
    expect(store.variants.get(stacked)!.image_urls).toEqual(['A1', 'b', 'C3'])
    expect(store.variants.get(stacked)!.render_metadata).toMatchObject({ parent_variant_id: 'r1', stacked_from_variant_id: 'r2', edited_slide_index: 2, expected_count: 3 })
    expect(store.selected).toEqual([stacked])
  })

  it('ENG-2237 — an on-slide edit stacked on a newer version keeps that version\'s hold reasons and its own edit record', async () => {
    const { completeCarouselRenderVariant } = await import('./carousel-render-variants')
    const layerRecord = { original_url: 'C', decomposition_id: 'd', result_url: 'C3', logo_box: null, edits: [], saved_at: 'n' }
    store.variants.set('s', variant('s', ['a', 'b', 'C']))
    store.variants.set('r1', variant('r1', ['A1', 'b', 'C'], {
      is_selected: true,
      qa_snapshot: { reasonCodes: ['slide_words_hard_to_read'] },
      render_metadata: {
        expected_count: 3,
        slides: [{ position: 3, logo_stamp: { box: {} }, text_geometry: {} }],
        seedream_canva: { slides: [{ position: 1 }, { position: 3 }] },
      },
    }))
    store.variants.set('r2', variant('r2', ['a', 'b', 'C3'], { render_metadata: {
      expected_count: 3, parent_variant_id: 's', edited_slide_index: 2, renderer: 'slide_layers', slide_layer_edits: { 3: layerRecord },
    } }))
    const result = await applySeedreamCarouselEdit(client, { editId: 'e6', resultVariantId: 'r2', actorUserId: 'u', waitMs: 0 })
    const stacked = stackedVariantId('e6')
    expect(result).toMatchObject({ status: 'applied', variant_id: stacked })
    const metadata = store.variants.get(stacked)!.render_metadata as Record<string, unknown>
    expect(metadata).toMatchObject({ renderer: 'slide_layers', slide_layer_edits: { 3: layerRecord }, seedream_canva: { slides: [{ position: 1 }] } })
    expect(metadata.slides).toEqual([{ position: 3 }])
    const write = vi.mocked(completeCarouselRenderVariant).mock.calls.at(-1)![0] as { qaSnapshot: { reasonCodes: string[] } }
    expect(write.qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['slide_words_hard_to_read', 'slide_layers_edit']))
  })

  it('ENG-2231 — a box edit stacked on a newer version keeps that version\'s hold reasons beside its own, and the edited slide\'s record', async () => {
    const { completeCarouselRenderVariant } = await import('./carousel-render-variants')
    store.variants.set('s', variant('s', ['a', 'b', 'C']))
    store.variants.set('r1', variant('r1', ['A1', 'b', 'C'], {
      is_selected: true,
      qa_snapshot: { reasonCodes: ['slide_words_hard_to_read'] },
      render_metadata: { expected_count: 3, slides: [{ position: 1, reason_codes: ['x', 'slide_words_hard_to_read'] }, { position: 3, reason_codes: [] }] },
    }))
    const editedSlide = { position: 3, reason_codes: ['painted_person_without_source'], edit_people_check: { mode: 'person_check', status: 'figure', what: 'cricketer' } }
    store.variants.set('r2', variant('r2', ['a', 'b', 'C3'], {
      // The edit started from `s`, whose slide 1 was a template (`html_fallback`); r1 has since repainted it.
      qa_snapshot: { reasonCodes: ['html_fallback', 'seedream_targeted_edit', 'human_review_required', 'painted_person_without_source'] },
      render_metadata: {
        expected_count: 3, parent_variant_id: 's', edited_slide_index: 2, instruction: 'show MS Dhoni', slides: [{ position: 1 }, editedSlide],
        edit_reason_codes: ['seedream_targeted_edit', 'human_review_required', 'painted_person_without_source'],
      },
    }))
    const result = await applySeedreamCarouselEdit(client, { editId: 'e7', resultVariantId: 'r2', actorUserId: 'u', waitMs: 0 })
    const stacked = stackedVariantId('e7')
    expect(result).toMatchObject({ status: 'applied', variant_id: stacked })
    const metadata = store.variants.get(stacked)!.render_metadata as Record<string, unknown>
    // Slide 1's record is the version showing's; slide 3's is the edit's.
    expect(metadata.slides).toEqual([{ position: 1, reason_codes: ['x', 'slide_words_hard_to_read'] }, editedSlide])
    const write = vi.mocked(completeCarouselRenderVariant).mock.calls.at(-1)![0] as { qaSnapshot: { reasonCodes: string[] } }
    expect(write.qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['slide_words_hard_to_read', 'seedream_targeted_edit', 'painted_person_without_source']))
    // The older source's cleared hold does not come back.
    expect(write.qaSnapshot.reasonCodes).not.toContain('html_fallback')
    // ENG-2273 — the per-slide checks are the showing version's, with the edited slide's, never the older source's.
    expect((write.qaSnapshot as unknown as { slides: unknown }).slides).toEqual(metadata.slides)
  })

  it('ENG-2273 — a stacked box edit keeps ai_person_likeness when the edited slide still carries it', async () => {
    const { completeCarouselRenderVariant } = await import('./carousel-render-variants')
    store.variants.set('s', variant('s', ['a', 'b', 'C']))
    store.variants.set('r1', variant('r1', ['A1', 'b', 'C'], {
      is_selected: true,
      qa_snapshot: { reasonCodes: ['ai_person_likeness'] },
      render_metadata: { expected_count: 3, slides: [{ position: 1, reason_codes: [] }, { position: 3, reason_codes: ['ai_person_likeness'] }] },
    }))
    const editedSlide = { position: 3, reason_codes: ['ai_person_likeness', 'edited_person_drawn'] }
    store.variants.set('r2', variant('r2', ['a', 'b', 'C3'], {
      qa_snapshot: { reasonCodes: ['ai_person_likeness', 'seedream_targeted_edit', 'human_review_required', 'edited_person_drawn'] },
      render_metadata: {
        expected_count: 3, parent_variant_id: 's', edited_slide_index: 2, instruction: 'change only the background', slides: [{ position: 1 }, editedSlide],
        edit_reason_codes: ['seedream_targeted_edit', 'human_review_required', 'edited_person_drawn'],
      },
    }))
    expect(await applySeedreamCarouselEdit(client, { editId: 'e11', resultVariantId: 'r2', actorUserId: 'u', waitMs: 0 })).toMatchObject({ status: 'applied' })
    const write = vi.mocked(completeCarouselRenderVariant).mock.calls.at(-1)![0] as { qaSnapshot: { reasonCodes: string[]; slides: unknown[] } }
    expect(write.qaSnapshot.reasonCodes).toEqual(expect.arrayContaining(['ai_person_likeness', 'edited_person_drawn']))
    expect(write.qaSnapshot.slides).toEqual([{ position: 1, reason_codes: [] }, editedSlide])
  })

  it('keeps the edit aside when that slide changed meanwhile', async () => {
    store.variants.set('s', variant('s', ['a', 'b']))
    store.variants.set('other', variant('other', ['a', 'B-other'], { is_selected: true }))
    store.variants.set('r', edited('r', 's', ['a', 'B-mine'], 1))
    const result = await applySeedreamCarouselEdit(client, { editId: 'e3', resultVariantId: 'r', actorUserId: 'u', waitMs: 0 })
    expect(result).toMatchObject({ status: 'kept', reason: 'slide_changed' })
    expect(store.selected).toEqual([])
  })

  it('never changes a published piece', async () => {
    store.piece = { id: 'p', review_status: 'published' }
    store.variants.set('s', variant('s', ['a'], { is_selected: true }))
    store.variants.set('r', edited('r', 's', ['A'], 0))
    expect(await applySeedreamCarouselEdit(client, { editId: 'e4', resultVariantId: 'r', actorUserId: 'u', waitMs: 0 })).toMatchObject({ status: 'kept', reason: 'published' })
    expect(store.selected).toEqual([])
  })

  it('waits out, then keeps aside, while another change holds the carousel', async () => {
    const held = { owner: 'fix-slides:x', expires_at: new Date(Date.now() + 60_000).toISOString() }
    store.variants.set('s', variant('s', ['a'], { is_selected: true, render_metadata: { expected_count: 1, slide_change_claim: held } }))
    store.variants.set('r', edited('r', 's', ['A'], 0))
    expect(await applySeedreamCarouselEdit(client, { editId: 'e5', resultVariantId: 'r', actorUserId: 'u', waitMs: 0 })).toMatchObject({ status: 'kept', reason: 'busy' })
    expect((store.variants.get('s')!.render_metadata as Record<string, unknown>).slide_change_claim).toEqual(held)
  })

  it('an edit made from a version an earlier edit switched in is switched in too (review r1)', async () => {
    store.variants.set('s', variant('s', ['a', 'b', 'c']))
    // E1 is showing, and records its own outcome; E2 was made from E1 and copied its metadata.
    const e1Outcome = { status: 'applied', variant_id: 'r1', at: '', edit_id: 'e1' }
    store.variants.set('r1', variant('r1', ['A1', 'b', 'c'], { is_selected: true, render_metadata: { expected_count: 3, parent_variant_id: 's', edited_slide_index: 0, edit_apply: e1Outcome } }))
    store.variants.set('r2', variant('r2', ['A1', 'b', 'C3'], { render_metadata: { expected_count: 3, parent_variant_id: 'r1', edited_slide_index: 2, edit_apply: e1Outcome } }))
    const result = await applySeedreamCarouselEdit(client, { editId: 'e2', resultVariantId: 'r2', actorUserId: 'u', waitMs: 0 })
    expect(result).toMatchObject({ status: 'applied', variant_id: 'r2', edit_id: 'e2' })
    expect(store.selected).toEqual(['r2'])
  })

  it('waits out an artwork repaint that holds the carousel (review r1)', async () => {
    const claim = { owner: 'no-photo:x', slides: [1], state: 'submitted', claimed_by: 'u', claimed_at: new Date().toISOString(), expires_at: new Date(Date.now() + 60_000).toISOString() }
    store.variants.set('s', variant('s', ['a'], { is_selected: true, render_metadata: { expected_count: 1, no_photo_claim: claim } }))
    store.variants.set('r', edited('r', 's', ['A'], 0))
    expect(await applySeedreamCarouselEdit(client, { editId: 'e7', resultVariantId: 'r', actorUserId: 'u', waitMs: 0 })).toMatchObject({ status: 'kept', reason: 'busy' })
    expect(store.selected).toEqual([])
  })

  it('a replay after the selection but before the outcome was written says applied (review r1)', async () => {
    store.piece = { id: 'p', review_status: 'draft' }
    store.variants.set('s', variant('s', ['a', 'b']))
    store.variants.set('r', { ...edited('r', 's', ['a', 'B'], 1), is_selected: true })
    const result = await applySeedreamCarouselEdit(client, { editId: 'e8', resultVariantId: 'r', actorUserId: 'u', waitMs: 0 })
    expect(result).toMatchObject({ status: 'applied', variant_id: 'r' })
    expect(store.selected).toEqual([])
    expect(store.piece.review_status).toBe('pending_review')
  })

  it('a replay returns the first outcome and selects nothing again', async () => {
    store.variants.set('s', variant('s', ['a'], { is_selected: true }))
    store.variants.set('r', edited('r', 's', ['A'], 0))
    await applySeedreamCarouselEdit(client, { editId: 'e6', resultVariantId: 'r', actorUserId: 'u', waitMs: 0 })
    const again = await applySeedreamCarouselEdit(client, { editId: 'e6', resultVariantId: 'r', actorUserId: 'u', waitMs: 0 })
    expect(again).toMatchObject({ status: 'applied', variant_id: 'r' })
    expect(store.selected).toEqual(['r'])
  })

  it('ENG-2133 — an edit that looks the same where it was asked is switched in, flagged', async () => {
    store.variants.set('s', variant('s', ['a', 'b'], { is_selected: true }))
    const flagged = edited('r', 's', ['a', 'B'], 1)
    flagged.render_metadata.edit_visible_change = { changed_ratio: 0, unchanged: true }
    store.variants.set('r', flagged)
    const result = await applySeedreamCarouselEdit(client, { editId: 'e9', resultVariantId: 'r', actorUserId: 'u', waitMs: 0 })
    expect(result).toMatchObject({ status: 'applied', variant_id: 'r', no_visible_change: true })
    expect(outcome('r')).toMatchObject({ no_visible_change: true })
    expect(store.selected).toEqual(['r'])
  })

  it('ENG-2133 — a changed or unchecked edit carries no flag, and a stacked version takes the edit\'s own check', async () => {
    store.variants.set('s', variant('s', ['a', 'b', 'c']))
    // The version showing was an earlier edit that changed nothing: its check is not the stacked one's.
    const earlier = { ...edited('r1', 's', ['A1', 'b', 'c'], 0), is_selected: true }
    earlier.render_metadata.edit_visible_change = { changed_ratio: 0, unchanged: true }
    store.variants.set('r1', earlier)
    const changed = edited('r2', 's', ['a', 'b', 'C3'], 2)
    changed.render_metadata.edit_visible_change = { changed_ratio: 0.4, unchanged: false }
    store.variants.set('r2', changed)
    const result = await applySeedreamCarouselEdit(client, { editId: 'e10', resultVariantId: 'r2', actorUserId: 'u', waitMs: 0 })
    expect(result).toMatchObject({ status: 'applied', variant_id: stackedVariantId('e10') })
    expect(result).not.toHaveProperty('no_visible_change')
    expect(store.variants.get(stackedVariantId('e10'))!.render_metadata).toMatchObject({ edit_visible_change: { changed_ratio: 0.4, unchanged: false } })
  })
})
