/**
 * ENG-705 — a picture switched off for AI cannot be a style, and loses the role it holds.
 *
 * Two halves of the same rule on the PATCH route: the style body refuses a switched-off id (the
 * Look screen hides the controls, this is for a caller that skips the screen), and the eye toggle
 * drops the role BEFORE the flag lands — and puts it back if the flag does not.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const getUserMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
vi.mock('@/lib/ingest/score-brand-asset', () => ({ scoreUploadedBrandAsset: vi.fn() }))
const dropMock = vi.fn()
const restoreMock = vi.fn()
vi.mock('@/lib/ingest/style-reference-roles', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/style-reference-roles')>()
  return {
    ...actual,
    dropStyleReferences: (...args: unknown[]) => dropMock(...args),
    restoreVisualIdentity: (...args: unknown[]) => restoreMock(...args),
  }
})

import { DELETE, PATCH } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { StyleReferenceConflictError } from '@/lib/ingest/style-reference-roles'

const WS = '11111111-1111-1111-1111-111111111111'
const USER = 'user-1'
const ON = '38af71a3-ed1d-4446-8a01-09049d722590'
const OFF = '48af71a3-ed1d-4446-8a01-09049d722591'

/** The tables the style PATCH and the eye toggle touch: owned assets with their eye, and the kit. */
function client(
  assets: Array<{ id: string; is_usable: boolean | null }>,
  options: { assetUpdateMatches?: boolean; assetUpdateError?: string; storedIdentity?: Record<string, unknown> } = {},
) {
  const kitUpdates: Array<Record<string, unknown>> = []
  const assetUpdates: Array<Record<string, unknown>> = []
  const order: string[] = []
  let deletes = 0
  return {
    updates: { kit: kitUpdates, asset: assetUpdates },
    order,
    get deletes() { return deletes },
    client: {
      from(table: string) {
        if (table === 'brand_kit_assets') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  in: async () => ({ data: assets, error: null }),
                  maybeSingle: async () => ({ data: assets[0] ? { id: assets[0].id, storage_path: 'p' } : null, error: null }),
                }),
              }),
            }),
            update: (row: Record<string, unknown>) => {
              assetUpdates.push(row)
              order.push('asset-update')
              return {
                eq: () => ({
                  eq: () => ({
                    select: async () =>
                      options.assetUpdateError
                        ? { data: null, error: { message: options.assetUpdateError } }
                        : { data: options.assetUpdateMatches === false ? [] : [{ id: OFF }], error: null },
                  }),
                }),
              }
            },
            delete: () => ({ eq: () => ({ eq: async () => { deletes += 1; return { error: null } } }) }),
          }
        }
        if (table === 'brand_kits') {
          return {
            select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'kit-1', visual_identity: {} }, error: null }) }) }),
            // The style save reads the row back: what the database's BEFORE trigger stored, which a
            // test can make differ from what was written (`storedIdentity`).
            update: (row: Record<string, unknown>) => {
              kitUpdates.push(row)
              return { eq: () => ({ select: async () => ({ data: [{ visual_identity: options.storedIdentity ?? row.visual_identity }], error: null }) }) }
            },
          }
        }
        throw new Error(`unexpected table ${table}`)
      },
    },
  }
}

function req(body: unknown) {
  return { json: async () => body } as never
}
const params = Promise.resolve({ workspaceId: WS })

const PRUNED = { style_reference_asset_ids: [ON], style_reference_assignments: [{ asset_id: ON, slide_class: 'cover' }] }
const DROPPED = { prior: { was: true }, next: PRUNED, droppedRoles: [{ asset_id: OFF, slide_class: 'cover' }], kitId: 'kit-1', stamp: '2026-09-17T00:00:00.000Z' }

beforeEach(() => {
  vi.clearAllMocks()
  dropMock.mockResolvedValue(null)
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
})

function actorWith(c: unknown) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({
    ok: true, client: c, actorUserId: USER, workspaceId: WS, via: 'owner',
  } as never)
}

describe('PATCH brand-kit/assets — a switched-off picture cannot be a style (ENG-705)', () => {
  it('refuses a style body that names a switched-off picture, before writing anything', async () => {
    const c = client([{ id: ON, is_usable: true }, { id: OFF, is_usable: false }])
    actorWith(c.client)

    const res = await PATCH(req({
      style_reference_asset_ids: [ON, OFF],
      style_reference_slide_count: 3,
      style_reference_complete: false,
      style_reference_kind: 'multi_seed_set',
      style_reference_assignments: [
        { asset_id: ON, slide_class: 'cover' },
        { asset_id: OFF, slide_class: 'content' },
      ],
    }), { params })

    expect(res.status).toBe(400)
    const body = await res.json()
    expect(body.switched_off_asset_ids).toEqual([OFF])
    expect(body.error).toMatch(/switched off for AI — turn it on to use it as a style/)
    expect(body.error).toContain(OFF)
    expect(c.updates.kit).toHaveLength(0)
  })

  it('still accepts a style body whose pictures are all on, including an unscored one', async () => {
    const c = client([{ id: ON, is_usable: true }, { id: OFF, is_usable: null }])
    actorWith(c.client)

    const res = await PATCH(req({
      style_reference_asset_ids: [ON, OFF],
      style_reference_slide_count: 3,
      style_reference_complete: false,
      style_reference_kind: 'multi_seed_set',
      style_reference_assignments: [
        { asset_id: ON, slide_class: 'cover' },
        { asset_id: OFF, slide_class: 'content' },
      ],
    }), { params })

    expect(res.status).toBe(200)
    expect(c.updates.kit).toHaveLength(1)
    expect(dropMock).not.toHaveBeenCalled()
  })

  it('answers with what the database stored, and names a picture the scorer switched off between the check and the write', async () => {
    // Before the write both pass the check; the BEFORE trigger strips OFF as the row is written.
    const c = client(
      [{ id: ON, is_usable: true }, { id: OFF, is_usable: null }],
      { storedIdentity: { style_reference_asset_ids: [ON], style_reference_kind: 'multi_seed_set', style_reference_slide_count: 3, style_reference_complete: false, style_reference_assignments: [{ asset_id: ON, slide_class: 'cover' }] } },
    )
    actorWith(c.client)

    const res = await PATCH(req({
      style_reference_asset_ids: [ON, OFF],
      style_reference_slide_count: 3,
      style_reference_complete: false,
      style_reference_kind: 'multi_seed_set',
      style_reference_assignments: [
        { asset_id: ON, slide_class: 'cover' },
        { asset_id: OFF, slide_class: 'content' },
      ],
    }), { params })

    expect(res.status).toBe(200)
    expect(dropMock).not.toHaveBeenCalled()
    await expect(res.json()).resolves.toEqual({
      success: true,
      switched_off_asset_ids: [OFF],
      style_reference_asset_ids: [ON],
      style_reference_slide_count: 3,
      style_reference_complete: false,
      style_reference_kind: 'multi_seed_set',
      style_reference_assignments: [{ asset_id: ON, slide_class: 'cover' }],
    })
  })
})

describe('PATCH brand-kit/assets — switching the eye off drops the role (ENG-705)', () => {
  it('prunes first, then writes the flag, and returns the roles dropped and the kit as it now is', async () => {
    const c = client([])
    actorWith(c.client)
    dropMock.mockImplementation(async () => { c.order.push('prune'); return DROPPED })

    const res = await PATCH(req({ id: OFF, is_usable: false }), { params })

    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toEqual({
      success: true,
      is_usable: false,
      dropped_roles: [{ asset_id: OFF, slide_class: 'cover', label: 'Cover' }],
      visual_identity: PRUNED,
    })
    expect(dropMock).toHaveBeenCalledWith(c.client, WS, [OFF])
    expect(c.order).toEqual(['prune', 'asset-update'])
    expect(c.updates.asset).toEqual([{ is_usable: false }])
    expect(restoreMock).not.toHaveBeenCalled()
  })

  it('puts the prune back (guarded, by the prune it made) when the flag write fails', async () => {
    const c = client([], { assetUpdateError: 'boom' })
    actorWith(c.client)
    dropMock.mockResolvedValue(DROPPED)

    const res = await PATCH(req({ id: OFF, is_usable: false }), { params })

    expect(res.status).toBe(500)
    expect(restoreMock).toHaveBeenCalledWith(c.client, DROPPED)
  })

  it('leaves the prune in place when the picture is not there: a dangling id in the selection stays pruned', async () => {
    const c = client([], { assetUpdateMatches: false })
    actorWith(c.client)
    dropMock.mockResolvedValue(DROPPED)

    const res = await PATCH(req({ id: OFF, is_usable: false }), { params })

    expect(res.status).toBe(404)
    expect(restoreMock).not.toHaveBeenCalled()
  })

  it('answers 409 with a retry hint, not a blank 500, when the kit was written twice under the prune', async () => {
    const c = client([])
    actorWith(c.client)
    dropMock.mockRejectedValue(new StyleReferenceConflictError())

    const res = await PATCH(req({ id: OFF, is_usable: false }), { params })

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({ retry: true })
    expect(c.updates.asset).toHaveLength(0)
  })

  it('reports no dropped role when the picture held none, and never touches roles when switching ON', async () => {
    const c = client([])
    actorWith(c.client)

    const off = await PATCH(req({ id: OFF, is_usable: false }), { params })
    await expect(off.json()).resolves.toEqual({ success: true, is_usable: false, dropped_roles: [] })

    dropMock.mockClear()
    const on = await PATCH(req({ id: OFF, is_usable: true }), { params })
    await expect(on.json()).resolves.toEqual({ success: true, is_usable: true, dropped_roles: [] })
    expect(dropMock).not.toHaveBeenCalled()
  })
})

describe('DELETE brand-kit/assets — a prune that cannot land is a 409, and nothing is removed (ENG-705)', () => {
  it('answers 409 with a retry hint when the kit was written twice under the prune', async () => {
    const c = client([{ id: OFF, is_usable: true }])
    actorWith(c.client)
    dropMock.mockRejectedValue(new StyleReferenceConflictError())

    const res = await DELETE(req({ id: OFF }), { params })

    expect(res.status).toBe(409)
    await expect(res.json()).resolves.toMatchObject({ retry: true, error: expect.stringMatching(/nothing was removed/) })
    expect(c.deletes).toBe(0)
  })
})
