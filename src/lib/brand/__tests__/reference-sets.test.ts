/**
 * ENG-785 — reference sets: the derivation the route needs before it writes, the names, and the
 * write helpers' refusals (a wrong reorder, a role on a switched-off slide, a picture from another
 * workspace). The database's own copy of the derivation is proven in
 * `__tests__/integration/style-selection-triggers.test.ts`.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  appendReferenceSetItem,
  carouselSetName,
  defaultUploadSetName,
  deriveReferenceSetSelection,
  materialiseCarouselSet,
  normaliseSetName,
  ReferenceSetError,
  reorderReferenceSet,
  selectReferenceSetAsStyle,
  setReferenceSetItemEnabled,
  setReferenceSetItemRole,
} from '@/lib/brand/reference-sets'

const WS = '11111111-1111-1111-1111-111111111111'
const KIT = '33333333-3333-3333-3333-333333333333'
const SET = '22222222-2222-2222-2222-222222222222'
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const C = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
const D = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4'

const item = (assetId: string, position: number, extra: Partial<{ role: 'cover' | 'closing' | null; enabled: boolean }> = {}) => ({
  assetId,
  position,
  role: extra.role ?? null,
  enabled: extra.enabled ?? true,
  restoredFromGrader: false,
})

describe('deriveReferenceSetSelection — the rule the database also applies', () => {
  it('enabled, usable slides in position order; cover / closing where set, content otherwise', () => {
    const selection = deriveReferenceSetSelection(
      { items: [item(A, 0, { role: 'cover' }), item(B, 1), item(C, 2, { enabled: false }), item(D, 3, { role: 'closing' })] },
      new Map([[A, null], [B, true], [C, true], [D, null]]),
    )
    expect(selection.assetIds).toEqual([A, B, D])
    expect(selection.assignments).toEqual([
      { asset_id: A, slide_class: 'cover' },
      { asset_id: B, slide_class: 'content' },
      { asset_id: D, slide_class: 'closing' },
    ])
    expect(selection.slideCount).toBe(3)
    expect(selection.missingRoles).toEqual([])
  })

  it('a picture switched off for AI, or gone, is left out even when its item is enabled', () => {
    const selection = deriveReferenceSetSelection(
      { items: [item(A, 0), item(B, 1), item(C, 2)] },
      new Map([[A, false], [B, true]]),
    )
    expect(selection.assetIds).toEqual([B])
  })

  it('names the roles nobody holds — Cover and Ending are optional, the screen warns', () => {
    const selection = deriveReferenceSetSelection({ items: [item(A, 0), item(B, 1)] }, new Map([[A, null], [B, null]]))
    expect(selection.missingRoles).toEqual(['cover', 'closing'])
    expect(selection.assignments.every((entry) => entry.slide_class === 'content')).toBe(true)
  })

  it('a Cover whose slide is switched off does not count as a Cover', () => {
    const selection = deriveReferenceSetSelection(
      { items: [item(A, 0, { role: 'cover', enabled: false }), item(B, 1)] },
      new Map([[A, null], [B, null]]),
    )
    expect(selection.missingRoles).toContain('cover')
  })
})

describe('names', () => {
  it('a multi-file upload is named after the day', () => {
    expect(defaultUploadSetName(new Date('2026-09-22T03:00:00Z'))).toBe('Upload 22 Sep')
  })
  it('a scraped carousel is named after its handle and post date', () => {
    expect(carouselSetName('2026-09-20T10:00:00Z', 'https://www.instagram.com/restofworld/p/ABC123/')).toBe('@restofworld · 20 Sep')
    expect(carouselSetName(null, 'https://www.instagram.com/p/ABC123/')).toBe('Carousel')
  })
  it('a typed name is trimmed and bounded', () => {
    expect(normaliseSetName('  My   set ')).toBe('My set')
    expect(normaliseSetName('')).toBeNull()
    expect(normaliseSetName('x'.repeat(121))).toBeNull()
    expect(normaliseSetName(42)).toBeNull()
  })
})

/** A client that answers the set + items reads and records every write. */
function fakeClient(opts: {
  set?: Record<string, unknown> | null
  items?: Array<Record<string, unknown>>
  assets?: Array<{ id: string; is_usable: boolean | null }>
  occurrences?: Array<Record<string, unknown>>
  existingSetForPost?: { id: string } | null
}) {
  const writes: Array<{ table: string; op: string; payload?: unknown; filters: Array<[string, unknown]> }> = []
  const rpc = vi.fn(async () => ({ data: 1, error: null }))
  const readSet = { id: SET, name: 'Set', origin: 'upload', source_post_url: null, ingest_run_id: null, created_at: 't', updated_at: 't', ...opts.set }
  function builder(table: string) {
    const filters: Array<[string, unknown]> = []
    const b: Record<string, unknown> = {}
    let op = 'select'
    let payload: unknown
    const finish = async () => {
      if (op !== 'select') {
        writes.push({ table, op, payload, filters })
        // A set insert answers with the row it made (`.select().single()`), as PostgREST does.
        return { data: op === 'insert' && table === 'brand_kit_reference_sets' ? readSet : null, error: null }
      }
      if (table === 'brand_kit_reference_sets') return { data: opts.set === null ? null : readSet, error: null }
      if (table === 'brand_kit_reference_set_items') return { data: opts.items ?? [], error: null }
      if (table === 'brand_kit_assets') return { data: opts.assets ?? [], error: null }
      if (table === 'brand_kit_asset_sources') return { data: opts.occurrences ?? [], error: null }
      return { data: null, error: null }
    }
    b.select = () => b
    b.insert = (row: unknown) => { op = 'insert'; payload = row; return b }
    b.update = (row: unknown) => { op = 'update'; payload = row; return b }
    b.delete = () => { op = 'delete'; return b }
    b.eq = (col: string, val: unknown) => { filters.push([col, val]); return b }
    b.neq = (col: string, val: unknown) => { filters.push([`!${col}`, val]); return b }
    b.in = (col: string, val: unknown) => { filters.push([col, val]); return b }
    b.order = () => b
    b.single = finish
    b.maybeSingle = async () => {
      if (table === 'brand_kit_reference_sets' && filters.some(([col]) => col === 'source_post_url')) {
        return { data: opts.existingSetForPost ?? null, error: null }
      }
      return finish()
    }
    b.then = (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => finish().then(resolve, reject)
    return b
  }
  return { client: { from: builder, rpc } as never, writes, rpc }
}

describe('reorderReferenceSet', () => {
  it('refuses an order that does not name every slide exactly once, before touching the database', async () => {
    const { client, rpc } = fakeClient({ items: [{ set_id: SET, asset_id: A, position: 0, role: null, enabled: true, restored_from_grader: false }, { set_id: SET, asset_id: B, position: 1, role: null, enabled: true, restored_from_grader: false }] })
    await expect(reorderReferenceSet(client, WS, SET, [A])).rejects.toBeInstanceOf(ReferenceSetError)
    await expect(reorderReferenceSet(client, WS, SET, [A, A])).rejects.toBeInstanceOf(ReferenceSetError)
    await expect(reorderReferenceSet(client, WS, SET, [A, C])).rejects.toBeInstanceOf(ReferenceSetError)
    expect(rpc).not.toHaveBeenCalled()
  })

  it('hands a complete order to the one-statement reorder function', async () => {
    const { client, rpc } = fakeClient({ items: [{ set_id: SET, asset_id: A, position: 0, role: null, enabled: true, restored_from_grader: false }, { set_id: SET, asset_id: B, position: 1, role: null, enabled: true, restored_from_grader: false }] })
    await reorderReferenceSet(client, WS, SET, [B, A])
    expect(rpc).toHaveBeenCalledWith('brand_kit_reference_set_reorder', { p_set_id: SET, p_asset_ids: [B, A] })
  })

  it('a set from another workspace is not found', async () => {
    const { client } = fakeClient({ set: null })
    await expect(reorderReferenceSet(client, WS, SET, [A])).rejects.toMatchObject({ status: 404 })
  })
})

describe('roles and the eye (ENG-705 inside a set)', () => {
  const items = [
    { set_id: SET, asset_id: A, position: 0, role: 'cover', enabled: true, restored_from_grader: false },
    { set_id: SET, asset_id: B, position: 1, role: null, enabled: false, restored_from_grader: false },
  ]

  it('a switched-off slide cannot become the Cover or Ending', async () => {
    const { client, writes } = fakeClient({ items })
    await expect(setReferenceSetItemRole(client, WS, SET, B, 'closing')).rejects.toMatchObject({ status: 400 })
    expect(writes).toHaveLength(0)
  })

  it('giving a role clears its previous holder first — one Cover per set', async () => {
    const { client, writes } = fakeClient({ items: [...items, { set_id: SET, asset_id: C, position: 2, role: null, enabled: true, restored_from_grader: false }] })
    await setReferenceSetItemRole(client, WS, SET, C, 'cover')
    const roleWrites = writes.filter((w) => w.table === 'brand_kit_reference_set_items')
    expect(roleWrites[0]).toMatchObject({ op: 'update', payload: { role: null }, filters: expect.arrayContaining([['role', 'cover'], ['!asset_id', C]]) })
    expect(roleWrites[1]).toMatchObject({ op: 'update', payload: { role: 'cover' }, filters: expect.arrayContaining([['asset_id', C]]) })
  })

  it('switching a slide off takes its role away and says which', async () => {
    const { client, writes } = fakeClient({ items })
    const result = await setReferenceSetItemEnabled(client, WS, SET, A, false)
    expect(result.droppedRole).toBe('cover')
    expect(writes.find((w) => w.table === 'brand_kit_reference_set_items')).toMatchObject({ payload: { enabled: false, role: null } })
  })

  it('switching a slide on leaves roles alone', async () => {
    const { client, writes } = fakeClient({ items })
    const result = await setReferenceSetItemEnabled(client, WS, SET, B, true)
    expect(result.droppedRole).toBeNull()
    expect(writes.find((w) => w.table === 'brand_kit_reference_set_items')).toMatchObject({ payload: { enabled: true } })
  })
})

describe('appendReferenceSetItem', () => {
  it('appends after the last position; a picture already in the set is a no-op', async () => {
    const { client, writes } = fakeClient({
      items: [{ set_id: SET, asset_id: A, position: 4, role: null, enabled: true, restored_from_grader: false }],
      assets: [{ id: B, is_usable: null }],
    })
    await appendReferenceSetItem(client, WS, SET, B)
    expect(writes.find((w) => w.op === 'insert')).toMatchObject({ payload: { set_id: SET, asset_id: B, position: 5 } })
    writes.length = 0
    await appendReferenceSetItem(client, WS, SET, A)
    expect(writes).toHaveLength(0)
  })

  it('a picture the workspace does not own is not found', async () => {
    const { client } = fakeClient({ items: [], assets: [] })
    await expect(appendReferenceSetItem(client, WS, SET, B)).rejects.toMatchObject({ status: 404 })
  })
})

describe('materialiseCarouselSet — a scraped carousel becomes a set on first edit', () => {
  const RUN = '44444444-4444-4444-4444-444444444444'
  const occurrences = [
    { asset_id: B, source_post_url: 'https://www.instagram.com/p/X1/', slide_index: 1, slide_count: 3, source_timestamp: '2026-09-20T10:00:00Z' },
    { asset_id: A, source_post_url: 'https://www.instagram.com/p/X1/', slide_index: 0, slide_count: 3, source_timestamp: '2026-09-20T10:00:00Z' },
    { asset_id: C, source_post_url: 'https://www.instagram.com/p/X1/', slide_index: 2, slide_count: 3, source_timestamp: '2026-09-20T10:00:00Z' },
  ]

  it('copies the slides in slide order, keyed by the post, and switches grader-off slides back on (ENG-788)', async () => {
    const { client, writes } = fakeClient({
      occurrences,
      assets: [{ id: A, is_usable: null }, { id: B, is_usable: false }, { id: C, is_usable: true }],
      // What the re-read finds after the insert: the rows below are what the insert wrote.
      items: [
        { set_id: SET, asset_id: B, position: 0, role: null, enabled: true, restored_from_grader: true },
        { set_id: SET, asset_id: A, position: 1, role: null, enabled: true, restored_from_grader: false },
        { set_id: SET, asset_id: C, position: 2, role: null, enabled: true, restored_from_grader: false },
      ],
    })
    const result = await materialiseCarouselSet(client, { workspaceId: WS, brandKitId: KIT, ingestRunId: RUN, postKey: 'X1' })
    expect(result.created).toBe(true)
    expect(result.restoredAssetIds).toEqual([B])
    expect(writes.find((w) => w.table === 'brand_kit_assets')).toMatchObject({ op: 'update', payload: { is_usable: true, text_density_checked_at: expect.any(String) }, filters: expect.arrayContaining([['id', [B]]]) })
    expect(writes.find((w) => w.table === 'brand_kit_reference_sets' && w.op === 'insert')).toMatchObject({
      payload: { origin: 'instagram_carousel', source_post_url: 'https://www.instagram.com/p/X1/', ingest_run_id: RUN, name: 'Carousel · 20 Sep' },
    })
    // The occurrence rows arrive ordered by slide_index from the query; the fixture is deliberately
    // not, so this pins that the ORDER the query asked for is what the items get.
    const itemInsert = writes.find((w) => w.table === 'brand_kit_reference_set_items' && w.op === 'insert')
    expect((itemInsert?.payload as Array<{ asset_id: string; position: number; restored_from_grader: boolean }>).map((row) => [row.asset_id, row.position, row.restored_from_grader]))
      .toEqual([[B, 0, true], [A, 1, false], [C, 2, false]])
  })

  it('the second edit finds the set the first made — nothing is written', async () => {
    const { client, writes } = fakeClient({ occurrences, existingSetForPost: { id: SET }, items: [] })
    const result = await materialiseCarouselSet(client, { workspaceId: WS, brandKitId: KIT, ingestRunId: RUN, postKey: 'X1' })
    expect(result.created).toBe(false)
    expect(writes).toHaveLength(0)
  })

  it('a carousel that is not there is not found', async () => {
    const { client } = fakeClient({ occurrences: [] })
    await expect(materialiseCarouselSet(client, { workspaceId: WS, brandKitId: KIT, ingestRunId: RUN, postKey: 'nope' })).rejects.toMatchObject({ status: 404 })
  })
})

describe('ENG-788 — a picture inside a set is never off by the grader\'s hand', () => {
  it('a set made from loose pictures switches grader-off members back on and marks the items', async () => {
    const { client, writes } = fakeClient({ assets: [{ id: A, is_usable: null }, { id: B, is_usable: false }], items: [] })
    const { createReferenceSet } = await import('@/lib/brand/reference-sets')
    await createReferenceSet(client, { workspaceId: WS, brandKitId: KIT, name: 'Upload 22 Sep', origin: 'upload', assetIds: [A, B] })
    expect(writes.find((w) => w.table === 'brand_kit_assets')).toMatchObject({ op: 'update', payload: { is_usable: true }, filters: expect.arrayContaining([['id', [B]]]) })
    const itemInsert = writes.find((w) => w.table === 'brand_kit_reference_set_items' && w.op === 'insert')
    expect((itemInsert?.payload as Array<{ asset_id: string; restored_from_grader: boolean }>).map((row) => [row.asset_id, row.restored_from_grader]))
      .toEqual([[A, false], [B, true]])
  })

  it('a picture appended to a set comes back on the same way', async () => {
    const { client, writes } = fakeClient({ items: [], assets: [{ id: B, is_usable: false }] })
    await appendReferenceSetItem(client, WS, SET, B)
    expect(writes.find((w) => w.table === 'brand_kit_assets')).toMatchObject({ op: 'update', payload: { is_usable: true } })
    expect(writes.find((w) => w.op === 'insert')).toMatchObject({ payload: { asset_id: B, restored_from_grader: true } })
  })
})

describe('selectReferenceSetAsStyle — the kit write (ENG-785)', () => {
  const items = [
    { set_id: SET, asset_id: A, position: 0, role: 'cover', enabled: true, restored_from_grader: false },
    { set_id: SET, asset_id: B, position: 1, role: null, enabled: true, restored_from_grader: false },
    { set_id: SET, asset_id: C, position: 2, role: null, enabled: false, restored_from_grader: false },
    { set_id: SET, asset_id: D, position: 3, role: 'closing', enabled: true, restored_from_grader: false },
  ]
  /** The fake above answers assets and items; the kit read + guarded write are added here. */
  function kitAwareClient(assets: Array<{ id: string; is_usable: boolean | null }>, identity: Record<string, unknown> = {}) {
    const base = fakeClient({ items, assets })
    const kitUpdates: Array<Record<string, unknown>> = []
    const inner = base.client as unknown as { from: (table: string) => unknown }
    const client = {
      from(table: string) {
        if (table !== 'brand_kits') return inner.from(table)
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: KIT, visual_identity: identity }, error: null }) }) }),
          update: (row: Record<string, unknown>) => {
            kitUpdates.push(row)
            return { eq: () => ({ select: async () => ({ data: [{ visual_identity: row.visual_identity }], error: null }) }) }
          },
        }
      },
    } as never
    return { client, kitUpdates, writes: base.writes }
  }

  it('writes enabled + usable slides in position order, roles cover / content / closing, count, and the set keys; drops the stale profile', async () => {
    const { client, kitUpdates } = kitAwareClient([{ id: A, is_usable: null }, { id: B, is_usable: true }, { id: C, is_usable: true }, { id: D, is_usable: null }], { palette: ['#000'], carousel_style_profile: { stale: true } })
    const result = await selectReferenceSetAsStyle(client, WS, SET)
    const written = kitUpdates[0].visual_identity as Record<string, unknown>
    expect(written).toMatchObject({
      palette: ['#000'],
      style_reference_kind: 'reference_set',
      style_reference_asset_ids: [A, B, D],
      style_reference_slide_count: 3,
      style_reference_complete: true,
      style_reference_assignments: [
        { asset_id: A, slide_class: 'cover' },
        { asset_id: B, slide_class: 'content' },
        { asset_id: D, slide_class: 'closing' },
      ],
      style_reference_set_id: SET,
      style_reference_set_name: 'Set',
    })
    expect('carousel_style_profile' in written).toBe(false)
    expect(result.selection.missingRoles).toEqual([])
    expect(result.switchedOffNow).toEqual([])
  })

  it('ENG-1653: the chosen set also becomes the brand\'s default style set', async () => {
    const { client, writes } = kitAwareClient([{ id: A, is_usable: null }, { id: B, is_usable: true }, { id: C, is_usable: true }, { id: D, is_usable: null }])
    await selectReferenceSetAsStyle(client, WS, SET)
    expect(writes).toContainEqual({
      table: 'brand_kit_reference_sets',
      op: 'update',
      payload: { is_style_default: true },
      filters: [['id', SET], ['client_workspace_id', WS]],
    })
  })

  it('a picture switched off for AI is left out even though its slide is on, and its role is then missing', async () => {
    const { client } = kitAwareClient([{ id: A, is_usable: false }, { id: B, is_usable: true }, { id: C, is_usable: true }, { id: D, is_usable: null }])
    const result = await selectReferenceSetAsStyle(client, WS, SET)
    expect(result.selection.assetIds).toEqual([B, D])
    expect(result.selection.missingRoles).toEqual(['cover'])
  })

  it('refuses a set with nothing that can be a style, and a set that is not this workspace\'s', async () => {
    const { client, kitUpdates } = kitAwareClient([{ id: A, is_usable: false }, { id: B, is_usable: false }, { id: C, is_usable: true }, { id: D, is_usable: false }])
    await expect(selectReferenceSetAsStyle(client, WS, SET)).rejects.toMatchObject({ status: 400 })
    expect(kitUpdates).toHaveLength(0)
    const missing = fakeClient({ set: null })
    await expect(selectReferenceSetAsStyle(missing.client, WS, SET)).rejects.toMatchObject({ status: 404 })
  })
})
