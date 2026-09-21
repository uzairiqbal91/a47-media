/**
 * ENG-785 — the reference-sets route: the actor gate first, then each verb hands a validated
 * body to the library and answers with the set. The library's own behaviour is pinned in
 * `src/lib/brand/__tests__/reference-sets.test.ts`; here the body shapes and the refusals are.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getUserMock = vi.fn()
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({ auth: { getUser: getUserMock } }),
}))
vi.mock('@/lib/workspace/resolve-workspace-actor', async (orig) => {
  const actual = await orig<typeof import('@/lib/workspace/resolve-workspace-actor')>()
  return { ...actual, resolveWorkspaceActor: vi.fn() }
})
const lib = vi.hoisted(() => ({
  loadReferenceSets: vi.fn(),
  createReferenceSet: vi.fn(),
  materialiseCarouselSet: vi.fn(),
  renameReferenceSet: vi.fn(),
  reorderReferenceSet: vi.fn(),
  setReferenceSetItemRole: vi.fn(),
  setReferenceSetItemEnabled: vi.fn(),
  removeReferenceSetItem: vi.fn(),
  moveReferenceSetItem: vi.fn(),
  deleteReferenceSet: vi.fn(),
}))
vi.mock('@/lib/brand/reference-sets', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/reference-sets')>()
  return { ...actual, ...lib }
})

import { DELETE, GET, PATCH, POST } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { ReferenceSetError } from '@/lib/brand/reference-sets'

const WS = '11111111-1111-1111-1111-111111111111'
const KIT = '33333333-3333-3333-3333-333333333333'
const SET = '22222222-2222-2222-2222-222222222222'
const OTHER_SET = '55555555-5555-5555-5555-555555555555'
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const RUN = '44444444-4444-4444-4444-444444444444'
const USER = 'user-1'
const params = Promise.resolve({ workspaceId: WS })
const req = (body: unknown) => ({ json: async () => body }) as never
const aSet = { id: SET, name: 'Upload 22 Sep', origin: 'upload', sourcePostUrl: null, ingestRunId: null, createdAt: 't', updatedAt: 't', items: [] }

const client = {
  from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { brand_kit_id: KIT }, error: null }) }) }) }),
}

beforeEach(() => {
  vi.clearAllMocks()
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, actorUserId: USER, workspaceId: WS, via: 'owner' } as never)
})

describe('the actor gate', () => {
  it('a signed-out caller is 401 and nothing is read', async () => {
    getUserMock.mockResolvedValue({ data: { user: null } })
    expect((await GET({} as never, { params })).status).toBe(401)
    expect(lib.loadReferenceSets).not.toHaveBeenCalled()
  })
  it('a non-actor is refused before any write', async () => {
    vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: false, reason: 'not_authorized' } as never)
    expect((await POST(req({ asset_ids: [A] }), { params })).status).toBe(403)
    expect((await PATCH(req({ set_id: SET, action: 'rename', name: 'x' }), { params })).status).toBe(403)
    expect((await DELETE(req({ set_id: SET }), { params })).status).toBe(403)
    expect(lib.createReferenceSet).not.toHaveBeenCalled()
    expect(lib.renameReferenceSet).not.toHaveBeenCalled()
    expect(lib.deleteReferenceSet).not.toHaveBeenCalled()
  })
})

describe('GET', () => {
  it('lists the workspace’s sets', async () => {
    lib.loadReferenceSets.mockResolvedValue([aSet])
    const res = await GET({} as never, { params })
    expect(await res.json()).toEqual({ sets: [aSet] })
    expect(lib.loadReferenceSets).toHaveBeenCalledWith(client, WS)
  })
})

describe('POST — a set from loose pictures', () => {
  it('creates an upload set named after the day when no name is given', async () => {
    lib.createReferenceSet.mockResolvedValue(aSet)
    const res = await POST(req({ asset_ids: [A, B] }), { params })
    expect(res.status).toBe(201)
    expect(lib.createReferenceSet).toHaveBeenCalledWith(client, expect.objectContaining({
      workspaceId: WS, brandKitId: KIT, origin: 'upload', assetIds: [A, B], name: expect.stringMatching(/^Upload \d{1,2} [A-Z][a-z]{2}$/),
    }))
  })
  it('a typed name is used', async () => {
    lib.createReferenceSet.mockResolvedValue(aSet)
    await POST(req({ asset_ids: [A], name: '  Launch deck ' }), { params })
    expect(lib.createReferenceSet).toHaveBeenCalledWith(client, expect.objectContaining({ name: 'Launch deck' }))
  })
  it('an empty set is allowed — a multi-file upload makes the set first, then sends each file into it', async () => {
    lib.createReferenceSet.mockResolvedValue({ ...aSet, items: [] })
    expect((await POST(req({ asset_ids: [] }), { params })).status).toBe(201)
    expect(lib.createReferenceSet).toHaveBeenCalledWith(client, expect.objectContaining({ assetIds: [] }))
  })
  it('refuses a malformed id list, and a name past the limit', async () => {
    expect((await POST(req({ asset_ids: 'nope' }), { params })).status).toBe(400)
    expect((await POST(req({ asset_ids: [A, 'nope'] }), { params })).status).toBe(400)
    expect((await POST(req({ asset_ids: [A], name: 'x'.repeat(121) }), { params })).status).toBe(400)
    expect(lib.createReferenceSet).not.toHaveBeenCalled()
  })
  it('a library refusal keeps its status and message', async () => {
    lib.createReferenceSet.mockRejectedValue(new ReferenceSetError('One or more pictures were not found', 404))
    const res = await POST(req({ asset_ids: [A] }), { params })
    expect(res.status).toBe(404)
    expect(await res.json()).toEqual({ error: 'One or more pictures were not found' })
  })
})

describe('POST — a scraped carousel becomes a set', () => {
  it('materialises by run + post key and reports whether it was made now', async () => {
    lib.materialiseCarouselSet.mockResolvedValue({ set: aSet, created: false, restoredAssetIds: [B] })
    const res = await POST(req({ from_carousel: { ingestRunId: RUN, postKey: 'X1' } }), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, set: aSet, created: false, restored_asset_ids: [B] })
    expect(lib.materialiseCarouselSet).toHaveBeenCalledWith(client, { workspaceId: WS, brandKitId: KIT, ingestRunId: RUN, postKey: 'X1' })
  })
  it('a fresh set answers 201', async () => {
    lib.materialiseCarouselSet.mockResolvedValue({ set: aSet, created: true, restoredAssetIds: [] })
    expect((await POST(req({ from_carousel: { ingestRunId: RUN, postKey: 'X1' } }), { params })).status).toBe(201)
  })
  it('refuses a malformed carousel key', async () => {
    expect((await POST(req({ from_carousel: { ingestRunId: 'run', postKey: 'X1' } }), { params })).status).toBe(400)
    expect((await POST(req({ from_carousel: { ingestRunId: RUN } }), { params })).status).toBe(400)
    expect(lib.materialiseCarouselSet).not.toHaveBeenCalled()
  })
})

describe('PATCH — one action per call', () => {
  it('needs a set id and an action', async () => {
    expect((await PATCH(req({ action: 'rename', name: 'x' }), { params })).status).toBe(400)
    expect((await PATCH(req({ set_id: SET }), { params })).status).toBe(400)
    expect((await PATCH(req({ set_id: SET, action: 'explode' }), { params })).status).toBe(400)
  })
  it('rename', async () => {
    lib.renameReferenceSet.mockResolvedValue({ ...aSet, name: 'Renamed' })
    const res = await PATCH(req({ set_id: SET, action: 'rename', name: ' Renamed ' }), { params })
    expect(await res.json()).toEqual({ success: true, set: { ...aSet, name: 'Renamed' } })
    expect(lib.renameReferenceSet).toHaveBeenCalledWith(client, WS, SET, 'Renamed')
    expect((await PATCH(req({ set_id: SET, action: 'rename', name: '' }), { params })).status).toBe(400)
  })
  it('reorder', async () => {
    lib.reorderReferenceSet.mockResolvedValue(aSet)
    await PATCH(req({ set_id: SET, action: 'reorder', asset_ids: [B, A] }), { params })
    expect(lib.reorderReferenceSet).toHaveBeenCalledWith(client, WS, SET, [B, A])
    expect((await PATCH(req({ set_id: SET, action: 'reorder', asset_ids: [B, 'x'] }), { params })).status).toBe(400)
  })
  it('set_role — cover, closing, or none', async () => {
    lib.setReferenceSetItemRole.mockResolvedValue(aSet)
    await PATCH(req({ set_id: SET, action: 'set_role', asset_id: A, role: 'cover' }), { params })
    expect(lib.setReferenceSetItemRole).toHaveBeenCalledWith(client, WS, SET, A, 'cover')
    await PATCH(req({ set_id: SET, action: 'set_role', asset_id: A, role: null }), { params })
    expect(lib.setReferenceSetItemRole).toHaveBeenLastCalledWith(client, WS, SET, A, null)
    expect((await PATCH(req({ set_id: SET, action: 'set_role', asset_id: A, role: 'content' }), { params })).status).toBe(400)
  })
  it('set_enabled names the role a switched-off slide lost', async () => {
    lib.setReferenceSetItemEnabled.mockResolvedValue({ set: aSet, droppedRole: 'cover' })
    const res = await PATCH(req({ set_id: SET, action: 'set_enabled', asset_id: A, enabled: false }), { params })
    expect(await res.json()).toEqual({ success: true, set: aSet, dropped_role: 'cover' })
    expect((await PATCH(req({ set_id: SET, action: 'set_enabled', asset_id: A, enabled: 'no' }), { params })).status).toBe(400)
  })
  it('remove_item and move_item', async () => {
    lib.removeReferenceSetItem.mockResolvedValue(aSet)
    await PATCH(req({ set_id: SET, action: 'remove_item', asset_id: A }), { params })
    expect(lib.removeReferenceSetItem).toHaveBeenCalledWith(client, WS, SET, A)
    lib.moveReferenceSetItem.mockResolvedValue({ from: aSet, to: { ...aSet, id: OTHER_SET } })
    const res = await PATCH(req({ set_id: SET, action: 'move_item', asset_id: A, to_set_id: OTHER_SET }), { params })
    expect(await res.json()).toEqual({ success: true, set: aSet, to_set: { ...aSet, id: OTHER_SET } })
    expect(lib.moveReferenceSetItem).toHaveBeenCalledWith(client, WS, SET, OTHER_SET, A)
  })
  it('a library refusal keeps its status', async () => {
    lib.setReferenceSetItemRole.mockRejectedValue(new ReferenceSetError('This slide is switched off', 400))
    const res = await PATCH(req({ set_id: SET, action: 'set_role', asset_id: A, role: 'cover' }), { params })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'This slide is switched off' })
  })
})

describe('DELETE', () => {
  it('deletes the set (its pictures stay — the library never touches assets)', async () => {
    lib.deleteReferenceSet.mockResolvedValue(undefined)
    const res = await DELETE(req({ set_id: SET }), { params })
    expect(await res.json()).toEqual({ success: true })
    expect(lib.deleteReferenceSet).toHaveBeenCalledWith(client, WS, SET)
  })
  it('needs a set id', async () => {
    expect((await DELETE(req({}), { params })).status).toBe(400)
  })
})
