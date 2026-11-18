/**
 * ENG-785 — a reference SET as the chosen style, on the assets route.
 *
 * PATCH `{ style_reference_set_id }`: the server derives the selection from the set's rows (never
 * from request fields), refuses an empty set, and answers with what was stored plus the roles
 * nobody holds. POST with `set_id`: the uploaded picture joins the set as it lands.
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
const scoreMock = vi.fn()
vi.mock('@/lib/ingest/score-brand-asset', () => ({ scoreUploadedBrandAsset: (...args: unknown[]) => scoreMock(...args) }))
const persistMock = vi.fn()
vi.mock('@/lib/ingest/mirror-images', async (orig) => {
  const actual = await orig<typeof import('@/lib/ingest/mirror-images')>()
  return { ...actual, persistAsset: (...args: unknown[]) => persistMock(...args) }
})
const lib = vi.hoisted(() => ({
  loadReferenceSet: vi.fn(),
  selectReferenceSetAsStyle: vi.fn(),
  appendReferenceSetItem: vi.fn(),
  restoreSwitchedOffPictures: vi.fn(),
}))
vi.mock('@/lib/brand/reference-sets', async (orig) => {
  const actual = await orig<typeof import('@/lib/brand/reference-sets')>()
  return { ...actual, ...lib }
})

import { PATCH, POST } from './route'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { ReferenceSetError } from '@/lib/brand/reference-sets'

const WS = '11111111-1111-1111-1111-111111111111'
const KIT = '33333333-3333-3333-3333-333333333333'
const SET = '22222222-2222-2222-2222-222222222222'
const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1'
const B = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2'
const C = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3'
const D = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4'
const USER = 'user-1'
const params = Promise.resolve({ workspaceId: WS })
const req = (body: unknown) => ({ json: async () => body }) as never

const item = (assetId: string, position: number, role: 'cover' | 'closing' | null = null, enabled = true) =>
  ({ assetId, position, role, enabled, restoredFromGrader: false })
const aSet = {
  id: SET, name: 'Upload 22 Sep', origin: 'upload', sourcePostUrl: null, ingestRunId: null, createdAt: 't', updatedAt: 't',
  items: [item(A, 0, 'cover'), item(B, 1), item(C, 2, null, false), item(D, 3, 'closing')],
}

/** The kit read + the guarded write; the write echoes what it was given (the DB trigger is the real thing). */
function kitClient(identity: Record<string, unknown> = {}) {
  const kitUpdates: Array<Record<string, unknown>> = []
  return {
    kitUpdates,
    client: {
      from(table: string) {
        if (table !== 'brand_kits') throw new Error(`unexpected table ${table}`)
        return {
          select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: KIT, visual_identity: identity }, error: null }) }) }),
          update: (row: Record<string, unknown>) => {
            kitUpdates.push(row)
            return { eq: () => ({ select: async () => ({ data: [{ visual_identity: row.visual_identity }], error: null }) }) }
          },
        }
      },
    },
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  getUserMock.mockResolvedValue({ data: { user: { id: USER } } })
})

function actorWith(client: unknown) {
  vi.mocked(resolveWorkspaceActor).mockResolvedValue({ ok: true, client, actorUserId: USER, workspaceId: WS, via: 'owner' } as never)
}

describe('PATCH { style_reference_set_id } — the set is the style', () => {
  // The derivation itself (enabled + usable slides in position order, roles, missing roles) lives
  // in `selectReferenceSetAsStyle` and is pinned in `src/lib/brand/__tests__/reference-sets.test.ts`;
  // here the route's own job is pinned: the id check, the answer's shape, and the refusals' status.
  it('answers with what was stored plus the roles nobody holds', async () => {
    const { client } = kitClient()
    actorWith(client)
    lib.selectReferenceSetAsStyle.mockResolvedValue({
      set: aSet,
      selection: { assetIds: [A, B, D], assignments: [], slideCount: 3, missingRoles: [] },
      stored: {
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
        style_reference_set_name: 'Upload 22 Sep',
      },
      switchedOffNow: [],
    })

    const res = await PATCH(req({ style_reference_set_id: SET }), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toMatchObject({
      success: true,
      style_reference_kind: 'reference_set',
      style_reference_asset_ids: [A, B, D],
      style_reference_slide_count: 3,
      style_reference_complete: true,
      style_reference_set_id: SET,
      style_reference_set_name: 'Upload 22 Sep',
      missing_roles: [],
    })
    expect(lib.selectReferenceSetAsStyle).toHaveBeenCalledWith(client, WS, SET)
  })

  it('names the roles nobody holds and the slides the database left out', async () => {
    const { client } = kitClient()
    actorWith(client)
    lib.selectReferenceSetAsStyle.mockResolvedValue({
      set: aSet,
      selection: { assetIds: [A, B], assignments: [], slideCount: 2, missingRoles: ['cover', 'closing'] },
      stored: { style_reference_asset_ids: [B] },
      switchedOffNow: [A],
    })
    const body = await (await PATCH(req({ style_reference_set_id: SET }), { params })).json()
    expect(body.missing_roles).toEqual(['cover', 'closing'])
    expect(body.switched_off_asset_ids).toEqual([A])
    expect(body.style_reference_asset_ids).toEqual([B])
  })

  it('a library refusal keeps its status and message; a malformed id never reaches the library', async () => {
    const { client } = kitClient()
    actorWith(client)
    lib.selectReferenceSetAsStyle.mockRejectedValue(new ReferenceSetError('Set not found', 404))
    expect((await PATCH(req({ style_reference_set_id: SET }), { params })).status).toBe(404)
    lib.selectReferenceSetAsStyle.mockRejectedValue(new ReferenceSetError('This set has no slide that can be a style — switch at least one on', 400))
    expect((await PATCH(req({ style_reference_set_id: SET }), { params })).status).toBe(400)
    lib.selectReferenceSetAsStyle.mockClear()
    expect((await PATCH(req({ style_reference_set_id: 'nope' }), { params })).status).toBe(400)
    expect(lib.selectReferenceSetAsStyle).not.toHaveBeenCalled()
  })

  it('the flat-list body cannot claim the set kind — the server derives that kind, never accepts it', async () => {
    const { client, kitUpdates } = kitClient()
    actorWith(client)
    const res = await PATCH(req({
      style_reference_asset_ids: [A, B],
      style_reference_slide_count: 2,
      style_reference_complete: true,
      style_reference_kind: 'reference_set',
    }), { params })
    expect(res.status).toBe(400)
    expect(kitUpdates).toHaveLength(0)
    expect(lib.selectReferenceSetAsStyle).not.toHaveBeenCalled()
  })
})

describe('POST with set_id — the upload joins the set as it lands', () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])
  function uploadClient(priorEye: boolean | null = null) {
    const storageUploads: string[] = []
    return {
      storageUploads,
      client: {
        from(table: string) {
          if (table === 'client_workspaces') {
            return { select: () => ({ eq: () => ({ single: async () => ({ data: { brand_kit_id: KIT }, error: null }) }) }) }
          }
          if (table === 'brand_kit_assets') {
            // The prior-eye read after persist (a sha1 dedupe may have found a switched-off row), and
            // (ENG-2173) a loose single's read of the kit by sha1 first, then its graded state: none
            // of these bytes are in the kit yet.
            return {
              select: () => ({
                eq: (column: string) => ({
                  eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
                  maybeSingle: async () => ({ data: column === 'id' ? { is_usable: priorEye } : null, error: null }),
                }),
              }),
            }
          }
          throw new Error(`unexpected table ${table}`)
        },
        storage: {
          from: () => ({
            upload: async (path: string) => { storageUploads.push(path); return { error: null } },
            remove: async () => ({ error: null }),
          }),
        },
      },
    }
  }
  function formRequest(fields: Record<string, string>) {
    const form = new FormData()
    form.set('file', new File([png], 'slide.png', { type: 'image/png' }))
    for (const [key, value] of Object.entries(fields)) form.set(key, value)
    return { formData: async () => form } as never
  }

  it('appends the stored picture to the set, switched ON and never graded (ENG-788), and answers with both ids', async () => {
    const { client } = uploadClient()
    actorWith(client)
    lib.loadReferenceSet.mockResolvedValue(aSet)
    persistMock.mockResolvedValue({ id: B })
    lib.appendReferenceSetItem.mockResolvedValue(aSet)
    const res = await POST(formRequest({ set_id: SET }), { params })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true, kind: 'image', asset_id: B, set_id: SET })
    expect(lib.restoreSwitchedOffPictures).toHaveBeenCalledWith(client, WS, [B])
    expect(lib.appendReferenceSetItem).toHaveBeenCalledWith(client, WS, SET, B, { restoredFromGrader: false })
    expect(scoreMock).not.toHaveBeenCalled()
  })

  it('a re-uploaded picture the grader had switched off joins the set back on, and the item says so', async () => {
    const { client } = uploadClient(false)
    actorWith(client)
    lib.loadReferenceSet.mockResolvedValue(aSet)
    persistMock.mockResolvedValue({ id: B })
    lib.appendReferenceSetItem.mockResolvedValue(aSet)
    await POST(formRequest({ set_id: SET }), { params })
    expect(lib.appendReferenceSetItem).toHaveBeenCalledWith(client, WS, SET, B, { restoredFromGrader: true })
    expect(scoreMock).not.toHaveBeenCalled()
  })

  it('a set that is not this workspace’s is refused BEFORE the bytes are stored', async () => {
    const { client, storageUploads } = uploadClient()
    actorWith(client)
    lib.loadReferenceSet.mockResolvedValue(null)
    const res = await POST(formRequest({ set_id: SET }), { params })
    expect(res.status).toBe(404)
    expect(storageUploads).toHaveLength(0)
    expect(persistMock).not.toHaveBeenCalled()
  })

  it('a logo cannot join a set, and a malformed set id is refused', async () => {
    const { client } = uploadClient()
    actorWith(client)
    expect((await POST(formRequest({ set_id: SET, kind: 'logo' }), { params })).status).toBe(400)
    expect((await POST(formRequest({ set_id: 'nope' }), { params })).status).toBe(400)
    expect(persistMock).not.toHaveBeenCalled()
  })

  it('a stored picture that could not join says so, with its id, rather than reporting a lost upload', async () => {
    const { client } = uploadClient()
    actorWith(client)
    lib.loadReferenceSet.mockResolvedValue(aSet)
    persistMock.mockResolvedValue({ id: B })
    lib.appendReferenceSetItem.mockRejectedValue(new ReferenceSetError('A set holds at most 20 slides', 400))
    const res = await POST(formRequest({ set_id: SET }), { params })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: 'A set holds at most 20 slides', asset_id: B })
  })

  it('without set_id the upload is the loose single it always was', async () => {
    const { client } = uploadClient()
    actorWith(client)
    persistMock.mockResolvedValue({ id: B })
    const res = await POST(formRequest({}), { params })
    expect(await res.json()).toEqual({ success: true, kind: 'image', asset_id: B })
    expect(lib.loadReferenceSet).not.toHaveBeenCalled()
    expect(lib.appendReferenceSetItem).not.toHaveBeenCalled()
    // A loose upload keeps today's rule: graded, and switched off when text-heavy.
    expect(scoreMock).toHaveBeenCalledWith(client, { brandKitId: KIT, sha1: expect.any(String) })
    expect(lib.restoreSwitchedOffPictures).not.toHaveBeenCalled()
  })
})
