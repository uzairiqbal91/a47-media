/**
 * ENG-705 — one rule for every writer: an asset that leaves the usable pool (switched off, scored
 * text-heavy, deleted) leaves the style selection and loses its Cover / Content / Ending role.
 * The write is guarded by the kit's `updated_at`, so two writers cannot put each other's roles back.
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { StyleReferenceConflictError, dropStyleReferences, restoreVisualIdentity, roleLabel } from '../style-reference-roles'

const WS = '11111111-1111-1111-1111-111111111111'

/**
 * A kit row with optimistic concurrency: an UPDATE matches only while the caller's `updated_at`
 * is current. `interfere` runs after each read and may move the row on, like a concurrent writer.
 */
function kitClient(
  visualIdentity: Record<string, unknown> | null,
  options: { interfereBeforeWrite?: (writes: number) => void; failWrite?: boolean } = {},
) {
  const updates: Array<Record<string, unknown>> = []
  const state = { identity: visualIdentity, updatedAt: '2026-09-17T00:00:00.000Z', reads: 0, writes: 0 }
  const client = {
    from(table: string) {
      if (table !== 'brand_kits') throw new Error(`unexpected table ${table}`)
      return {
        select: () => ({
          eq: () => ({
            maybeSingle: async () => {
              state.reads += 1
              return {
                data: state.identity === null ? null : { id: 'kit-1', updated_at: state.updatedAt, visual_identity: state.identity },
                error: null,
              }
            },
          }),
        }),
        update: (payload: Record<string, unknown>) => {
          const filters: Record<string, unknown> = {}
          const chain = {
            eq: (col: string, value: unknown) => { filters[col] = value; return chain },
            is: (col: string, value: unknown) => { filters[col] = value; return chain },
            select: async () => {
              if (options.failWrite) return { data: null, error: { message: 'boom' } }
              state.writes += 1
              // A concurrent writer lands between this caller's read and its write.
              options.interfereBeforeWrite?.(state.writes)
              if (filters.updated_at !== state.updatedAt) return { data: [], error: null }
              updates.push(payload)
              state.identity = payload.visual_identity as Record<string, unknown>
              state.updatedAt = payload.updated_at as string
              return { data: [{ id: 'kit-1' }], error: null }
            },
          }
          return chain
        },
      }
    },
  } as unknown as SupabaseClient
  return { client, updates, state }
}

describe('dropStyleReferences', () => {
  it('removes the asset from the selection, drops its role, forgets the derived profile, and returns before/after', async () => {
    const { client, updates } = kitClient({
      style_reference_asset_ids: ['a-cover', 'a-content', 'a-closing'],
      style_reference_slide_count: 3,
      style_reference_complete: true,
      style_reference_kind: 'multi_seed_set',
      style_reference_assignments: [
        { asset_id: 'a-cover', slide_class: 'cover' },
        { asset_id: 'a-content', slide_class: 'content' },
        { asset_id: 'a-closing', slide_class: 'closing' },
      ],
      carousel_style_profile: { anything: true },
      palette: ['#000'],
    })

    const dropped = await dropStyleReferences(client, WS, ['a-cover'])

    expect(dropped?.droppedRoles).toEqual([{ asset_id: 'a-cover', slide_class: 'cover' }])
    expect(dropped?.prior).toMatchObject({ style_reference_asset_ids: ['a-cover', 'a-content', 'a-closing'] })
    // The write it made, for a guarded restore.
    expect(dropped?.kitId).toBe('kit-1')
    expect(dropped?.stamp).toBe(updates[0].updated_at)
    const next = updates[0].visual_identity as Record<string, unknown>
    expect(dropped?.next).toBe(next)
    expect(next.style_reference_asset_ids).toEqual(['a-content', 'a-closing'])
    expect(next.style_reference_assignments).toEqual([
      { asset_id: 'a-content', slide_class: 'content' },
      { asset_id: 'a-closing', slide_class: 'closing' },
    ])
    // The profile described the old selection — DELETED, not nulled. A seed set with roles left is
    // still a seed set (with roles missing), never a two-slide "complete carousel".
    expect('carousel_style_profile' in next).toBe(false)
    expect(next.style_reference_kind).toBe('multi_seed_set')
    expect(next.style_reference_slide_count).toBe(3)
    expect(next.style_reference_complete).toBe(false)
    // Unrelated keys survive.
    expect(next.palette).toEqual(['#000'])
  })

  it('a complete carousel that loses a slide is the same carousel, incomplete — never a kind-less list that reads as a smaller complete deck', async () => {
    const { client, updates } = kitClient({
      style_reference_asset_ids: ['s-1', 's-2', 's-3'],
      style_reference_slide_count: 3,
      style_reference_complete: true,
      style_reference_kind: 'complete_carousel',
      carousel_style_profile: { anything: true },
    })

    await dropStyleReferences(client, WS, ['s-2'])

    const next = updates[0].visual_identity as Record<string, unknown>
    expect(next.style_reference_asset_ids).toEqual(['s-1', 's-3'])
    expect('carousel_style_profile' in next).toBe(false)
    expect(next.style_reference_kind).toBe('complete_carousel')
    expect(next.style_reference_slide_count).toBe(3)
    expect(next.style_reference_complete).toBe(false)
  })

  it('a selection that never declared a kind, or loses its last picture, becomes no selection at all', async () => {
    const kindless = kitClient({ style_reference_asset_ids: ['x-1', 'x-2'], style_reference_assignments: [{ asset_id: 'x-1', slide_class: 'cover' }] })
    await dropStyleReferences(kindless.client, WS, ['x-2'])
    const next = kindless.updates[0].visual_identity as Record<string, unknown>
    for (const key of ['style_reference_asset_ids', 'style_reference_assignments', 'style_reference_kind']) {
      expect(key in next).toBe(false)
    }
  })

  it('deletes the selection keys outright when the last selected picture goes', async () => {
    const { client, updates } = kitClient({
      style_reference_asset_ids: ['a-1'],
      style_reference_assignments: [{ asset_id: 'a-1', slide_class: 'cover' }],
      style_reference_kind: 'single_image_seed',
    })

    const dropped = await dropStyleReferences(client, WS, ['a-1'])

    expect(dropped?.droppedRoles).toHaveLength(1)
    const next = updates[0].visual_identity as Record<string, unknown>
    expect('style_reference_asset_ids' in next).toBe(false)
    expect('style_reference_assignments' in next).toBe(false)
    expect('style_reference_kind' in next).toBe(false)
  })

  it('does nothing — no write, null back — when the asset is not part of the selection', async () => {
    const { client, updates } = kitClient({
      style_reference_asset_ids: ['a-1'],
      style_reference_assignments: [{ asset_id: 'a-1', slide_class: 'cover' }],
    })

    await expect(dropStyleReferences(client, WS, ['a-other'])).resolves.toBeNull()
    expect(updates).toHaveLength(0)
  })

  it('does nothing when the kit has no identity, or nothing was asked', async () => {
    const none = kitClient(null)
    await expect(dropStyleReferences(none.client, WS, ['a-1'])).resolves.toBeNull()
    const some = kitClient({ style_reference_asset_ids: ['a-1'] })
    await expect(dropStyleReferences(some.client, WS, [])).resolves.toBeNull()
    expect(some.updates).toHaveLength(0)
  })

  it('reports no dropped role for a flat selection with no assignments', async () => {
    const { client } = kitClient({ style_reference_asset_ids: ['a-1', 'a-2'], style_reference_kind: 'complete_carousel' })

    const dropped = await dropStyleReferences(client, WS, ['a-2'])

    expect(dropped?.droppedRoles).toEqual([])
  })

  it('re-reads and retries once when another writer moved the kit on — the other writer’s change survives', async () => {
    // Between this caller's read and write, someone else drops a-2. The first UPDATE misses;
    // the re-read sees a-2 already gone and the second UPDATE removes only a-1.
    const { client, state, updates } = kitClient(
      {
        style_reference_asset_ids: ['a-1', 'a-2', 'a-3'],
        style_reference_kind: 'multi_seed_set',
        style_reference_assignments: [
          { asset_id: 'a-1', slide_class: 'cover' },
          { asset_id: 'a-2', slide_class: 'content' },
        ],
      },
      {
        interfereBeforeWrite: (writes) => {
          if (writes === 1) {
            state.identity = {
              style_reference_asset_ids: ['a-1', 'a-3'],
              style_reference_kind: 'multi_seed_set',
              style_reference_assignments: [{ asset_id: 'a-1', slide_class: 'cover' }],
            }
            state.updatedAt = '2026-09-17T00:00:01.000Z'
          }
        },
      },
    )

    const dropped = await dropStyleReferences(client, WS, ['a-1'])

    expect(dropped?.droppedRoles).toEqual([{ asset_id: 'a-1', slide_class: 'cover' }])
    expect(state.identity).toEqual({ style_reference_asset_ids: ['a-3'], style_reference_kind: 'multi_seed_set', style_reference_complete: false })
    // Two attempts, one write landed: the first matched nothing and wrote nothing.
    expect(state.writes).toBe(2)
    expect(updates).toHaveLength(1)
  })

  it('throws when the write fails, so a caller never reports a state it did not reach', async () => {
    const { client } = kitClient({ style_reference_asset_ids: ['a-1'] }, { failWrite: true })
    await expect(dropStyleReferences(client, WS, ['a-1'])).rejects.toThrow(/could not write the brand kit: boom/)
  })

  it('throws a named conflict when the kit moves on under both attempts, so a route can answer 409', async () => {
    const { client, state } = kitClient(
      { style_reference_asset_ids: ['a-1', 'a-2'] },
      { interfereBeforeWrite: (writes) => { state.updatedAt = `2026-09-17T00:00:0${writes}.000Z` } },
    )
    await expect(dropStyleReferences(client, WS, ['a-1'])).rejects.toBeInstanceOf(StyleReferenceConflictError)
  })
})

describe('restoreVisualIdentity / roleLabel', () => {
  it('puts the prior identity back only while its own prune is the last write; a no-op on null', async () => {
    const { client, updates, state } = kitClient({
      style_reference_asset_ids: ['a-1', 'a-2'],
      style_reference_assignments: [{ asset_id: 'a-1', slide_class: 'cover' }],
    })
    const dropped = await dropStyleReferences(client, WS, ['a-1'])
    await restoreVisualIdentity(client, dropped)
    expect(updates).toHaveLength(2)
    expect(state.identity).toEqual(dropped?.prior)

    // Someone else wrote the kit after the prune: the stale snapshot must NOT go back over them.
    const again = await dropStyleReferences(client, WS, ['a-1'])
    state.identity = { style_reference_asset_ids: ['a-2', 'a-9'] }
    state.updatedAt = '2026-09-17T09:00:00.000Z'
    await restoreVisualIdentity(client, again)
    expect(state.identity).toEqual({ style_reference_asset_ids: ['a-2', 'a-9'] })

    await restoreVisualIdentity(client, null)
    expect(updates).toHaveLength(3)
  })

  it('labels roles the way the Look screen does', () => {
    expect([roleLabel('cover'), roleLabel('content'), roleLabel('closing')]).toEqual(['Cover', 'Content', 'Ending'])
    expect(vi.isMockFunction(roleLabel)).toBe(false)
  })
})
