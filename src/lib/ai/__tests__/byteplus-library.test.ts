import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Seedance2Reference } from '@/lib/ai/ai-video-providers'
import {
  applyLibraryToReferences,
  byteplusAssetUri,
  isBytePlusAssetUri,
  prepareStaffSeedanceReferences,
  registerOwnedVirtualPortrait,
  registrationDecision,
  releaseVirtualPortraits,
  settlePendingLibraryOptions,
  type LibraryAssetRow,
} from '@/lib/ai/byteplus-library'

vi.mock('@/lib/ai/byteplus-openapi', () => ({
  getArkAssetStatus: vi.fn(async () => 'active'),
  deleteArkAsset: vi.fn(async () => undefined),
  createArkAsset: vi.fn(async () => 'Asset-new'),
  listAigcAssetGroups: vi.fn(async () => []),
  createAigcAssetGroup: vi.fn(async () => 'group-1'),
  arkAssetAlreadyGone: vi.fn(() => false),
}))

import { createAigcAssetGroup, createArkAsset, deleteArkAsset, getArkAssetStatus, listAigcAssetGroups } from '@/lib/ai/byteplus-openapi'

const USER = 'user-1'
const OWN = (name: string) =>
  `https://projectref.supabase.co/storage/v1/object/sign/ai_videos/${USER}/uploads/${name}?token=abc`
const pathOf = (url: string) => {
  const marker = `/ai_videos/${USER}/uploads/`
  const start = url.indexOf(marker)
  if (start < 0) return null
  return `${USER}/uploads/${url.slice(start + marker.length).split('?')[0]}`
}
const image = (name: string): Seedance2Reference => ({
  type: 'image',
  role: 'reference_image',
  url: OWN(name),
})

describe('applyLibraryToReferences', () => {
  it('swaps an active photo for asset:// and leaves an unknown photo alone', () => {
    const rows: LibraryAssetRow[] = [{ source_path: `${USER}/uploads/face.png`, byteplus_asset_id: 'Asset-1', status: 'active' }]
    const result = applyLibraryToReferences([image('face.png'), image('other.png')], rows, pathOf)
    expect(result.rejected).toBeNull()
    expect(result.pending).toBe(false)
    expect(result.references[0].url).toBe('asset://Asset-1')
    expect(result.references[0].previewPath).toBe(`${USER}/uploads/face.png`)
    expect(result.references[1].url).toContain('other.png')
  })

  it('waits while a photo is still processing', () => {
    const rows: LibraryAssetRow[] = [{ source_path: `${USER}/uploads/face.png`, byteplus_asset_id: 'Asset-1', status: 'processing' }]
    const result = applyLibraryToReferences([image('face.png')], rows, pathOf)
    expect(result.pending).toBe(true)
    expect(result.references[0].url).toContain('face.png')
  })

  it('rejects a photo BytePlus already refused', () => {
    const rows: LibraryAssetRow[] = [{ source_path: `${USER}/uploads/face.png`, byteplus_asset_id: null, status: 'failed' }]
    const result = applyLibraryToReferences([image('face.png'), image('other.png')], rows, pathOf)
    expect(result.rejected).toMatch(/did not accept/)
    expect(result.references).toHaveLength(2)
  })

  it('leaves an existing asset:// reference untouched', () => {
    const reference = { ...image('face.png'), url: byteplusAssetUri('Asset-9') }
    const result = applyLibraryToReferences([reference], [], pathOf)
    expect(result.references[0].url).toBe('asset://Asset-9')
    expect(isBytePlusAssetUri(result.references[0].url)).toBe(true)
  })
})

describe('registrationDecision', () => {
  it('creates once, reuses a live row, and does not retry a rejection', () => {
    expect(registrationDecision(null)).toBe('create')
    expect(registrationDecision('processing')).toBe('reuse')
    expect(registrationDecision('active')).toBe('reuse')
    expect(registrationDecision('failed')).toBe('reject')
  })
})

describe('prepareStaffSeedanceReferences', () => {
  it('reads the library for a customer and leaves a photo with no portrait as a normal link', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    const from = vi.fn((table: string) => {
      if (table === 'byteplus_library_people') {
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                maybeSingle: async () => ({ data: null, error: null }),
              }),
            }),
          }),
        }
      }
      return {
        select: () => ({
          eq: () => ({
            in: async () => ({ data: [], error: null }),
          }),
        }),
      }
    })
    const references = [image('face.png')]
    const result = await prepareStaffSeedanceReferences({ from } as never, USER, references)
    expect(result).toEqual({ references, pending: false, rejected: null })
    expect(from).toHaveBeenCalledWith('byteplus_library_people')
    expect(from).toHaveBeenCalledWith('byteplus_library_assets')
  })
})

describe('settlePendingLibraryOptions', () => {
  it('returns ready immediately when the job is not waiting on the library', async () => {
    const options = { duration: 5 }
    const result = await settlePendingLibraryOptions({} as never, USER, options)
    expect(result).toEqual({ state: 'ready', options })
  })

  it('keeps waiting while GetAsset is still processing', async () => {
    vi.mocked(getArkAssetStatus).mockResolvedValueOnce('processing')
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    const client = {
      from: (table: string) => {
        if (table === 'byteplus_library_people') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { group_id: 'group-virtual' }, error: null }),
                }),
              }),
            }),
          }
        }
        return {
          select: () => ({
            eq: () => ({
              in: async () => ({
                data: [{ source_path: `${USER}/uploads/face.png`, byteplus_asset_id: 'Asset-1', status: 'processing', group_id: 'group-virtual' }],
                error: null,
              }),
            }),
          }),
          update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
        }
      },
    }
    const result = await settlePendingLibraryOptions(client as never, USER, {
      byteplusLibraryPending: true,
      references: [image('face.png')],
    })
    expect(result.state).toBe('wait')
  })
})

describe('releaseVirtualPortraits', () => {
  it('deletes the portrait after the video is stored and marks the release done', async () => {
    vi.mocked(deleteArkAsset).mockClear()
    const updates: unknown[] = []
    const client = {
      from(table: string) {
        if (table === 'byteplus_library_people') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { group_id: 'group-virtual' }, error: null }),
                }),
              }),
            }),
          }
        }
        if (table === 'byteplus_library_assets') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { id: 'row-1', group_id: 'group-virtual' }, error: null }),
                }),
              }),
            }),
            delete: () => ({
              eq: () => ({
                eq: async () => ({ error: null }),
              }),
            }),
          }
        }
        return {
          select: () => ({
            eq: () => ({
              in: () => ({
                neq: () => ({
                  limit: async () => ({ data: [], error: null }),
                }),
              }),
            }),
          }),
          update: (payload: unknown) => ({
            eq: () => ({
              eq: async () => {
                updates.push(payload)
                return { error: null }
              },
            }),
          }),
        }
      },
    }
    await releaseVirtualPortraits(client as never, USER, 'job-1', {
      virtualPortraitRelease: 'pending',
      references: [{ type: 'image', role: 'reference_image', url: 'asset://Asset-1' }],
    })
    expect(vi.mocked(deleteArkAsset).mock.calls[0]?.[0]).toBe('Asset-1')
    expect(updates).toEqual([{
      options: {
        virtualPortraitRelease: 'done',
        references: [{ type: 'image', role: 'reference_image', url: 'asset://Asset-1' }],
      },
    }])
  })

  it('sends BytePlus nothing and saves no row when the file cannot be signed', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    process.env.BYTEPLUS_ACCOUNT_AKS = 'ak-0,ak-1'
    process.env.BYTEPLUS_ACCOUNT_SKS = 'sk-0,sk-1'
    vi.mocked(createArkAsset).mockClear()
    const writes: string[] = []
    const queues: Record<string, Array<{ data?: unknown; error: unknown }>> = {
      byteplus_library_people: [{ data: { id: 'person-1', group_id: 'group-1' }, error: null }],
      byteplus_library_assets: [{ data: null, error: null }],
    }
    const client = {
      storage: {
        from: () => ({ createSignedUrls: async () => ({ data: null, error: { message: 'storage down' } }) }),
      },
      from(table: string) {
        const queue = queues[table] ?? []
        const take = () => queue.shift() ?? { data: null, error: null }
        const builder: Record<string, unknown> = {}
        const passthrough = () => builder
        for (const name of ['select', 'eq', 'in', 'delete']) builder[name] = passthrough
        for (const name of ['insert', 'update']) builder[name] = () => { writes.push(`${table}.${name}`); return builder }
        builder.maybeSingle = async () => take()
        builder.single = async () => take()
        builder.then = (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
          Promise.resolve(take()).then(onFulfilled, onRejected)
        return builder
      },
    }

    await expect(registerOwnedVirtualPortrait(client as never, USER, OWN('face.mp4'), 'video', 1))
      .rejects.toThrow('Could not prepare that file for BytePlus.')
    expect(createArkAsset).not.toHaveBeenCalled()
    expect(writes.filter(write => write.startsWith('byteplus_library_assets'))).toEqual([])
  })

  it('uploads and deletes a position 1 portrait with the second key pair', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    process.env.BYTEPLUS_ACCOUNT_AKS = 'ak-0,ak-1'
    process.env.BYTEPLUS_ACCOUNT_SKS = 'sk-0,sk-1'
    const pair = { accessKey: 'ak-1', secretKey: 'sk-1' }
    vi.mocked(createArkAsset).mockClear()
    vi.mocked(deleteArkAsset).mockClear()
    vi.mocked(listAigcAssetGroups).mockClear()
    vi.mocked(createAigcAssetGroup).mockClear()

    const queues: Record<string, Array<{ data?: unknown; error: unknown }>> = {
      byteplus_library_people: [
        { data: null, error: null },
        { data: { id: 'person-1' }, error: null },
      ],
      byteplus_library_assets: [
        { data: null, error: null },
        { data: { id: 'row-1' }, error: null },
        { error: null },
      ],
    }
    const signedPaths: string[][] = []
    const client = {
      storage: {
        from: (bucket: string) => ({
          createSignedUrls: async (paths: string[]) => {
            signedPaths.push([bucket, ...paths])
            return { data: paths.map(path => ({ path, signedUrl: `https://projectref.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=fresh`, error: null })), error: null }
          },
        }),
      },
      from(table: string) {
        const queue = queues[table] ?? []
        const take = () => queue.shift() ?? { data: null, error: null }
        const builder: Record<string, unknown> = {}
        const passthrough = () => builder
        for (const name of ['select', 'eq', 'in', 'insert', 'update', 'delete']) builder[name] = passthrough
        builder.maybeSingle = async () => take()
        builder.single = async () => take()
        builder.then = (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
          Promise.resolve(take()).then(onFulfilled, onRejected)
        return builder
      },
    }

    await registerOwnedVirtualPortrait(client as never, USER, OWN('face.png'), 'image', 1)
    expect(listAigcAssetGroups).toHaveBeenCalledWith(pair)
    expect(createAigcAssetGroup).toHaveBeenCalledWith('a47-virtual-portraits', pair)
    // BytePlus fetches the file itself; the private bucket needs a fresh signed link, never the plain one.
    expect(signedPaths).toEqual([['ai_videos', `${USER}/uploads/face.png`]])
    expect(createArkAsset).toHaveBeenCalledWith(
      'group-1',
      `https://projectref.supabase.co/storage/v1/object/sign/ai_videos/${USER}/uploads/face.png?token=fresh`,
      'Image',
      pair,
    )
    expect(getArkAssetStatus).toHaveBeenCalledWith('Asset-new', pair)

    const releaseClient = {
      from(table: string) {
        if (table === 'byteplus_library_people') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { group_id: 'group-1' }, error: null }),
                }),
              }),
            }),
          }
        }
        if (table === 'byteplus_library_assets') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => ({
                  maybeSingle: async () => ({ data: { id: 'row-1', group_id: 'group-1' }, error: null }),
                }),
              }),
            }),
            delete: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
          }
        }
        return {
          select: () => ({
            eq: () => ({
              in: () => ({
                neq: () => ({
                  limit: async () => ({ data: [], error: null }),
                }),
              }),
            }),
          }),
          update: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
        }
      },
    }
    await releaseVirtualPortraits(releaseClient as never, USER, 'job-1', {
      virtualPortraitRelease: 'pending',
      references: [{ type: 'image', role: 'reference_image', url: 'asset://Asset-1' }],
    }, 1)
    expect(deleteArkAsset).toHaveBeenCalledWith('Asset-1', pair)
    delete process.env.BYTEPLUS_ACCOUNT_AKS
    delete process.env.BYTEPLUS_ACCOUNT_SKS
  })
})
