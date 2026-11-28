import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Seedance2Reference } from '@/lib/ai/ai-video-providers'
import {
  applyLibraryToReferences,
  byteplusAssetUri,
  carriedPortraitRelease,
  discardCreatedPortraits,
  PORTRAIT_RELEASE_GIVE_UP_MS,
  isBytePlusAssetUri,
  pollCreatedAsset,
  portraitAssetDecisionOnAccount,
  prepareStaffSeedanceReferences,
  faceLibraryFailureMessage,
  PORTRAIT_UPLOAD_IN_FLIGHT_MS,
  portraitUploadInFlight,
  registerOwnedVirtualPortrait,
  ORPHAN_PORTRAIT_AGE_MS,
  registrationDecision,
  releaseVirtualPortraits,
  settlePendingLibraryOptions,
  sweepOrphanPortraits,
  VIRTUAL_PORTRAIT_GROUP_NAME,
  withPortraitReferencePreviews,
  type LibraryAssetRow,
} from '@/lib/ai/byteplus-library'
import { BytePlusArkError } from '@/lib/ai/byteplus-openapi'

vi.mock('@/lib/ai/byteplus-openapi', () => ({
  BytePlusArkError: class BytePlusArkError extends Error {
    constructor(readonly code: string, message: string) {
      super(message)
      this.name = 'BytePlusArkError'
    }
  },
  getArkAssetStatus: vi.fn(async () => 'active'),
  deleteArkAsset: vi.fn(async () => undefined),
  CREATE_ARK_ASSET_RETRY_BUDGET_MS: 45_000,
  createArkAsset: vi.fn(async () => 'Asset-new'),
  listAigcAssetGroups: vi.fn(async () => []),
  createAigcAssetGroup: vi.fn(async () => 'group-1'),
  arkAssetAlreadyGone: vi.fn((err: unknown) => {
    if (!err || typeof err !== 'object') return false
    const code = 'code' in err ? String((err as { code: unknown }).code) : ''
    const message = 'message' in err ? String((err as { message: unknown }).message) : ''
    return /not.?found|not.?exist|invalidparameter\.id|404/i.test(`${code} ${message}`)
  }),
}))

import { arkAssetAlreadyGone, createAigcAssetGroup, createArkAsset, deleteArkAsset, getArkAssetStatus, listAigcAssetGroups } from '@/lib/ai/byteplus-openapi'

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
    expect(registrationDecision('processing', 'Asset-1')).toBe('reuse')
    expect(registrationDecision('active', 'Asset-1')).toBe('reuse')
    expect(registrationDecision('failed', 'Asset-1')).toBe('reject')
    expect(registrationDecision('processing', null)).toBe('create')
    expect(registrationDecision('active', null)).toBe('create')
  })
})

describe('portraitAssetDecisionOnAccount (ENG-2422 / ENG-2426)', () => {
  it('re-uploads when GetAsset says the saved id is gone on this account', async () => {
    vi.mocked(getArkAssetStatus).mockRejectedValueOnce(new BytePlusArkError('NotFound', 'The asset does not exist'))
    await expect(portraitAssetDecisionOnAccount('active', 'Asset-foreign')).resolves.toBe('create')
  })

  it('reuses when GetAsset still sees the asset', async () => {
    vi.mocked(getArkAssetStatus).mockResolvedValueOnce('active')
    await expect(portraitAssetDecisionOnAccount('active', 'Asset-1')).resolves.toBe('reuse')
  })

  it('reuses a processing asset without calling GetAsset (no duplicate upload)', async () => {
    vi.mocked(getArkAssetStatus).mockClear()
    await expect(portraitAssetDecisionOnAccount('processing', 'Asset-processing')).resolves.toBe('reuse')
    expect(getArkAssetStatus).not.toHaveBeenCalled()
  })

  it('reuses on a transient GetAsset error instead of throwing', async () => {
    vi.mocked(getArkAssetStatus).mockRejectedValueOnce(new BytePlusArkError('InternalError', 'temporary'))
    await expect(portraitAssetDecisionOnAccount('active', 'Asset-1')).resolves.toBe('reuse')
  })
})

describe('pollCreatedAsset (ENG-2426)', () => {
  afterEach(() => {
    vi.mocked(getArkAssetStatus).mockReset()
    vi.mocked(getArkAssetStatus).mockResolvedValue('active')
  })

  it('waits with backoff until Active within the budget', async () => {
    vi.mocked(getArkAssetStatus).mockReset()
    vi.mocked(getArkAssetStatus)
      .mockResolvedValueOnce('processing')
      .mockResolvedValueOnce('processing')
      .mockResolvedValueOnce('active')
    const sleeps: number[] = []
    const status = await pollCreatedAsset('Asset-1', undefined, {
      budgetMs: 10_000,
      sleep: async (ms) => { sleeps.push(ms) },
    })
    expect(status).toBe('active')
    expect(getArkAssetStatus).toHaveBeenCalledTimes(3)
    expect(sleeps.length).toBe(2)
    expect(sleeps[0]).toBeGreaterThanOrEqual(800)
    expect(sleeps[1]).toBeGreaterThan(sleeps[0]!)
  })

  it('returns processing when the budget runs out so the video can queue', async () => {
    vi.mocked(getArkAssetStatus).mockReset()
    vi.mocked(getArkAssetStatus).mockResolvedValue('processing')
    let t = 0
    const status = await pollCreatedAsset('Asset-1', undefined, {
      budgetMs: 1_500,
      now: () => t,
      sleep: async (ms) => { t += ms },
    })
    expect(status).toBe('processing')
    expect(vi.mocked(getArkAssetStatus).mock.calls.length).toBeGreaterThanOrEqual(2)
  })
})

describe('faceLibraryFailureMessage (ENG-2426)', () => {
  it('includes error name, provider code, and a cleaned message', () => {
    const err = new BytePlusArkError('InvalidParameter', 'group https://evil.example/x?token=secret missing')
    expect(faceLibraryFailureMessage(err)).toBe(
      'Could not check the face library: BytePlusArkError — InvalidParameter — group <url> missing. Try again.',
    )
  })

  it('falls back when the error is empty', () => {
    expect(faceLibraryFailureMessage(null)).toBe('Could not check the face library. Try again.')
  })

  it('never shows a database or code error to the caller', () => {
    expect(faceLibraryFailureMessage(new Error('duplicate key value violates unique constraint "byteplus_library_assets_pkey"')))
      .toBe('Could not check the face library. Try again.')
    expect(faceLibraryFailureMessage({ code: '23505', message: 'relation "byteplus_library_people"' }))
      .toBe('Could not check the face library. Try again.')
  })
})

describe('prepareStaffSeedanceReferences', () => {
  it('reads the library for a customer and leaves a photo with no portrait as a normal link', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    const from = vi.fn((table: string) => {
      if (table === 'byteplus_library_people') {
        const end = { maybeSingle: async () => ({ data: null, error: null }) }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({
                ...end,
                limit: () => end,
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

  it('ENG-2422: a group-filter miss only falls back to portraits on the same BytePlus account', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    const assets = [
      { source_path: `${USER}/uploads/a.png`, byteplus_asset_id: 'Asset-here', status: 'active', group_id: 'group-old-0' },
      { source_path: `${USER}/uploads/b.png`, byteplus_asset_id: 'Asset-there', status: 'active', group_id: 'group-acct-1' },
    ]
    const from = vi.fn((table: string) => {
      if (table === 'byteplus_library_people') {
        const end = { maybeSingle: async () => ({ data: { group_id: 'group-live-0' }, error: null }) }
        return {
          select: () => ({
            eq: () => ({
              eq: () => ({ ...end, limit: () => end }),
              in: async () => ({
                data: [
                  { group_id: 'group-old-0', byted_token: `virtual:${USER}` },
                  { group_id: 'group-acct-1', byted_token: `virtual:${USER}:1` },
                ],
                error: null,
              }),
            }),
          }),
        }
      }
      return { select: () => ({ eq: () => ({ in: async () => ({ data: assets, error: null }) }) }) }
    })
    const result = await prepareStaffSeedanceReferences({ from } as never, USER, [image('a.png'), image('b.png')], 0)
    expect(result.references[0].url).toBe('asset://Asset-here')
    // Account 1's asset id would answer NotFound on account 0: the photo stays a normal link.
    expect(result.references[1].url).toBe(image('b.png').url)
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
                eq: () => {
                  const end = { maybeSingle: async () => ({ data: { group_id: 'group-virtual' }, error: null }) }
                  return { ...end, limit: () => end }
                },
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
                eq: () => {
                  const end = { maybeSingle: async () => ({ data: { group_id: 'group-virtual' }, error: null }) }
                  return { ...end, limit: () => end }
                },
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
    vi.mocked(listAigcAssetGroups).mockResolvedValueOnce([{ id: 'group-1', name: VIRTUAL_PORTRAIT_GROUP_NAME }])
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
        for (const name of ['select', 'eq', 'in', 'delete', 'limit']) builder[name] = passthrough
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
    vi.mocked(listAigcAssetGroups).mockReset()
    vi.mocked(listAigcAssetGroups).mockResolvedValue([])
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
        for (const name of ['select', 'eq', 'is', 'in', 'insert', 'update', 'delete', 'limit']) builder[name] = passthrough
        builder.maybeSingle = async () => take()
        builder.single = async () => take()
        builder.then = (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
          Promise.resolve(take()).then(onFulfilled, onRejected)
        return builder
      },
    }

    await registerOwnedVirtualPortrait(client as never, USER, OWN('face.png'), 'image', 1, {
      poll: { budgetMs: 50, sleep: async () => undefined },
    })
    expect(listAigcAssetGroups).toHaveBeenCalledWith(pair)
    expect(createAigcAssetGroup).toHaveBeenCalledWith('a47-virtual-portraits', pair)
    // BytePlus fetches the file itself; the private bucket needs a fresh signed link, never the plain one.
    expect(signedPaths).toEqual([['ai_videos', `${USER}/uploads/face.png`]])
    expect(createArkAsset).toHaveBeenCalledWith(
      'group-1',
      `https://projectref.supabase.co/storage/v1/object/sign/ai_videos/${USER}/uploads/face.png?token=fresh`,
      'Image',
      pair,
      { budgetMs: 45_000 },
    )
    expect(getArkAssetStatus).toHaveBeenCalledWith('Asset-new', pair)

    const releaseClient = {
      from(table: string) {
        if (table === 'byteplus_library_people') {
          return {
            select: () => ({
              eq: () => ({
                eq: () => {
                  const end = { maybeSingle: async () => ({ data: { group_id: 'group-1' }, error: null }) }
                  return { ...end, limit: () => end }
                },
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

describe('discardCreatedPortraits (ENG-1688)', () => {
  const STAMP = '2026-10-25T10:00:00.000Z'

  /** Library rows by id with their current stamp; a delete only matches the stamp it names. */
  function discardClient(opts: { openJobs?: { id: string; options: unknown }[]; rows?: Record<string, string> } = {}) {
    const rows = new Map(Object.entries(opts.rows ?? { 'row-1': STAMP, 'row-2': STAMP }))
    const deletedRows: string[] = []
    const reinserted: unknown[] = []
    const client = {
      from(table: string) {
        if (table === 'byteplus_library_assets') {
          const filters: Record<string, unknown> = {}
          const chain: Record<string, unknown> = {}
          chain.eq = (col: string, value: unknown) => { filters[col] = value; return chain }
          chain.select = () => chain
          chain.maybeSingle = async () => {
            const id = filters.id as string
            if (rows.get(id) !== filters.updated_at) return { data: null, error: null }
            rows.delete(id)
            deletedRows.push(id)
            return { data: { id, updated_at: filters.updated_at }, error: null }
          }
          return {
            delete: () => chain,
            insert: async (row: unknown) => { reinserted.push(row); return { error: null } },
          }
        }
        return {
          select: () => ({
            eq: () => ({
              in: () => ({
                limit: async () => ({ data: opts.openJobs ?? [], error: null }),
              }),
            }),
          }),
        }
      },
    }
    return { client, deletedRows, reinserted }
  }

  afterEach(() => {
    delete process.env.BYTEPLUS_ACCOUNT_AKS
    delete process.env.BYTEPLUS_ACCOUNT_SKS
  })

  it('deletes an unused position 1 portrait with the second key pair and drops its row', async () => {
    process.env.BYTEPLUS_ACCOUNT_AKS = 'ak-0,ak-1'
    process.env.BYTEPLUS_ACCOUNT_SKS = 'sk-0,sk-1'
    vi.mocked(deleteArkAsset).mockClear()
    const { client, deletedRows } = discardClient()
    await discardCreatedPortraits(client as never, USER, [{ id: 'row-1', assetId: 'Asset-1', updatedAt: STAMP }], 1)
    expect(deleteArkAsset).toHaveBeenCalledWith('Asset-1', { accessKey: 'ak-1', secretKey: 'sk-1' })
    expect(deletedRows).toEqual(['row-1'])
  })

  it('keeps a portrait a parallel request reused after this one made it', async () => {
    vi.mocked(deleteArkAsset).mockClear()
    // The reuse touched the row, so its stamp no longer matches the one this request wrote.
    const { client, deletedRows } = discardClient({ rows: { 'row-1': '2026-10-25T10:00:01.000Z' } })
    await discardCreatedPortraits(client as never, USER, [{ id: 'row-1', assetId: 'Asset-1', updatedAt: STAMP }], 0)
    expect(deleteArkAsset).not.toHaveBeenCalled()
    expect(deletedRows).toEqual([])
  })

  it('keeps a portrait another open video already uses', async () => {
    vi.mocked(deleteArkAsset).mockClear()
    const { client, deletedRows } = discardClient({
      openJobs: [{ id: 'job-2', options: { references: [{ type: 'image', role: 'reference_image', url: 'asset://Asset-1' }] } }],
    })
    await discardCreatedPortraits(client as never, USER, [{ id: 'row-1', assetId: 'Asset-1', updatedAt: STAMP }], 0)
    expect(deleteArkAsset).not.toHaveBeenCalled()
    expect(deletedRows).toEqual([])
  })

  it('puts the row back when BytePlus will not delete, and is fine when the asset is already gone', async () => {
    vi.mocked(deleteArkAsset).mockClear()
    vi.mocked(deleteArkAsset).mockRejectedValueOnce(new Error('down')).mockRejectedValueOnce(new Error('NotFound'))
    vi.mocked(arkAssetAlreadyGone).mockImplementation(err => err instanceof Error && err.message === 'NotFound')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client, deletedRows, reinserted } = discardClient()
    await discardCreatedPortraits(client as never, USER, [
      { id: 'row-1', assetId: 'Asset-1', updatedAt: STAMP },
      { id: 'row-2', assetId: 'Asset-2', updatedAt: STAMP },
    ], 0)
    expect(deletedRows).toEqual(['row-1', 'row-2'])
    expect(reinserted).toEqual([{ id: 'row-1', updated_at: STAMP }])
    vi.mocked(arkAssetAlreadyGone).mockImplementation(() => false)
    error.mockRestore()
  })
})

describe('registerOwnedVirtualPortrait reuse and regroup (ENG-1688)', () => {
  function queueClient(
    queues: Record<string, Array<{ data?: unknown; error: unknown }>>,
    writes: string[] = [],
    payloads: Array<{ table: string; verb: string; payload: unknown; eqs: Record<string, unknown> }> = [],
  ) {
    return {
      storage: {
        from: (bucket: string) => ({
          createSignedUrls: async (paths: string[]) => ({
            data: paths.map(path => ({ path, signedUrl: `https://projectref.supabase.co/storage/v1/object/sign/${bucket}/${path}?token=fresh`, error: null })),
            error: null,
          }),
        }),
      },
      from(table: string) {
        const queue = queues[table] ?? []
        const take = () => queue.shift() ?? { data: null, error: null }
        const builder: Record<string, unknown> = {}
        const passthrough = () => builder
        let write: { table: string; verb: string; payload: unknown; eqs: Record<string, unknown> } | null = null
        for (const name of ['select', 'in', 'delete', 'limit']) builder[name] = passthrough
        builder.eq = (column: string, value: unknown) => {
          if (write) write.eqs[column] = value
          return builder
        }
        builder.is = (column: string, value: unknown) => {
          if (write) write.eqs[`is:${column}`] = value
          return builder
        }
        for (const name of ['insert', 'update']) {
          builder[name] = (payload: unknown) => {
            writes.push(`${table}.${name}`)
            write = { table, verb: name, payload, eqs: {} }
            payloads.push(write)
            return builder
          }
        }
        builder.maybeSingle = async () => take()
        builder.single = async () => take()
        builder.then = (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
          Promise.resolve(take()).then(onFulfilled, onRejected)
        return builder
      },
    }
  }

  afterEach(() => {
    delete process.env.BYTEPLUS_ACCOUNT_AKS
    delete process.env.BYTEPLUS_ACCOUNT_SKS
    vi.mocked(getArkAssetStatus).mockReset()
    vi.mocked(getArkAssetStatus).mockResolvedValue('active')
  })

  /** Create-path tests must not sleep the real 40s poll budget. */
  const fastPoll = { poll: { budgetMs: 50, sleep: async () => undefined } }

  it('touches a reused row so a discard in flight keeps it', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    vi.mocked(createArkAsset).mockClear()
    vi.mocked(listAigcAssetGroups).mockResolvedValueOnce([{ id: 'group-1', name: VIRTUAL_PORTRAIT_GROUP_NAME }])
    vi.mocked(getArkAssetStatus).mockResolvedValueOnce('active')
    const writes: string[] = []
    const client = queueClient({
      byteplus_library_people: [{ data: { id: 'person-1', group_id: 'group-1' }, error: null }],
      byteplus_library_assets: [
        { data: { id: 'row-1', status: 'active', byteplus_asset_id: 'Asset-1', group_id: 'group-1' }, error: null },
        { data: { id: 'row-1' }, error: null },
      ],
    }, writes)
    const saved = await registerOwnedVirtualPortrait(client as never, USER, OWN('face.png'), 'image', 0)
    expect(saved).toMatchObject({ id: 'row-1', reused: true, assetId: 'Asset-1' })
    expect(writes).toEqual(['byteplus_library_assets.update'])
    expect(createArkAsset).not.toHaveBeenCalled()
  })

  it('ENG-2426: reuses a processing asset and polls until Active without CreateAsset', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    vi.mocked(createArkAsset).mockClear()
    vi.mocked(listAigcAssetGroups).mockResolvedValueOnce([{ id: 'group-1', name: VIRTUAL_PORTRAIT_GROUP_NAME }])
    vi.mocked(getArkAssetStatus)
      .mockResolvedValueOnce('processing')
      .mockResolvedValueOnce('active')
    const writes: string[] = []
    const client = queueClient({
      byteplus_library_people: [{ data: { id: 'person-1', group_id: 'group-1' }, error: null }],
      byteplus_library_assets: [
        { data: { id: 'row-1', status: 'processing', byteplus_asset_id: 'Asset-processing', group_id: 'group-1' }, error: null },
        { error: null },
        { data: { id: 'row-1' }, error: null },
      ],
    }, writes)
    const saved = await registerOwnedVirtualPortrait(client as never, USER, OWN('face.png'), 'image', 0, {
      // Keep the unit test fast: one short sleep between the two GetAsset replies.
      poll: { budgetMs: 5_000, sleep: async () => undefined },
    })
    expect(saved).toMatchObject({
      id: 'row-1',
      reused: true,
      rejected: false,
      assetId: 'Asset-processing',
      status: 'active',
    })
    expect(createArkAsset).not.toHaveBeenCalled()
    expect(writes.filter(entry => entry === 'byteplus_library_assets.update')).toHaveLength(2)
  })

  it('ENG-2426: waits on a row another request is still uploading (no second CreateAsset, no overwrite)', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    vi.mocked(createArkAsset).mockClear()
    vi.mocked(listAigcAssetGroups).mockResolvedValueOnce([{ id: 'group-1', name: VIRTUAL_PORTRAIT_GROUP_NAME }])
    const writes: string[] = []
    const client = queueClient({
      byteplus_library_people: [{ data: { id: 'person-1', group_id: 'group-1' }, error: null }],
      byteplus_library_assets: [{
        data: { id: 'row-1', status: 'processing', byteplus_asset_id: null, group_id: 'group-1', updated_at: new Date(Date.now() - 20_000).toISOString() },
        error: null,
      }],
    }, writes)
    const saved = await registerOwnedVirtualPortrait(client as never, USER, OWN('face.png'), 'image', 0, fastPoll)
    expect(saved).toMatchObject({ id: 'row-1', reused: true, rejected: false, assetId: null, status: 'processing' })
    expect(createArkAsset).not.toHaveBeenCalled()
    expect(writes).toEqual([])
  })

  it('ENG-2422: re-uploads a row with no asset id once its upload is long dead', () => {
    const old = new Date(Date.now() - PORTRAIT_UPLOAD_IN_FLIGHT_MS - 1_000).toISOString()
    expect(portraitUploadInFlight({ status: 'processing', byteplus_asset_id: null, updated_at: old })).toBe(false)
    expect(portraitUploadInFlight({ status: 'processing', byteplus_asset_id: null, updated_at: null })).toBe(false)
    expect(portraitUploadInFlight({ status: 'processing', byteplus_asset_id: 'Asset-1', updated_at: new Date().toISOString() })).toBe(false)
    expect(portraitUploadInFlight({ status: 'processing', byteplus_asset_id: null, updated_at: new Date().toISOString() })).toBe(true)
  })

  it('makes the portrait again when the reused row was discarded first', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    vi.mocked(createArkAsset).mockClear()
    vi.mocked(listAigcAssetGroups).mockResolvedValueOnce([{ id: 'group-1', name: VIRTUAL_PORTRAIT_GROUP_NAME }])
    vi.mocked(getArkAssetStatus).mockResolvedValueOnce('active')
    const client = queueClient({
      byteplus_library_people: [{ data: { id: 'person-1', group_id: 'group-1' }, error: null }],
      byteplus_library_assets: [
        { data: { id: 'row-1', status: 'active', byteplus_asset_id: 'Asset-1', group_id: 'group-1' }, error: null },
        { data: null, error: null },
        { data: { id: 'row-2' }, error: null },
        { data: { id: 'row-2' }, error: null },
      ],
    })
    const saved = await registerOwnedVirtualPortrait(client as never, USER, OWN('face.png'), 'image', 0, fastPoll)
    expect(saved).toMatchObject({ id: 'row-2', reused: false, assetId: 'Asset-new' })
    expect(typeof saved.updatedAt).toBe('string')
    expect(createArkAsset).toHaveBeenCalledOnce()
  })

  it('ENG-2422: rebinds a stale group and re-uploads when the saved group is missing on this account', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    process.env.BYTEPLUS_ACCOUNT_AKS = 'ak-preview'
    process.env.BYTEPLUS_ACCOUNT_SKS = 'sk-preview'
    vi.mocked(createArkAsset).mockClear()
    vi.mocked(createAigcAssetGroup).mockClear()
    // Stored group-foreign was created under another env's keys; this account only has group-live.
    vi.mocked(listAigcAssetGroups).mockResolvedValueOnce([{ id: 'group-live', name: VIRTUAL_PORTRAIT_GROUP_NAME }])
    const payloads: Array<{ table: string; verb: string; payload: unknown; eqs: Record<string, unknown> }> = []
    const client = queueClient({
      byteplus_library_people: [
        { data: { id: 'person-1', group_id: 'group-foreign' }, error: null },
        { data: { id: 'person-1' }, error: null },
      ],
      byteplus_library_assets: [
        { data: { id: 'row-1', status: 'processing', byteplus_asset_id: 'Asset-foreign', group_id: 'group-foreign' }, error: null },
        { data: { id: 'row-1' }, error: null },
        { error: null },
      ],
      ai_video_generations: [{ data: [], error: null }],
    }, [], payloads)
    const saved = await registerOwnedVirtualPortrait(client as never, USER, OWN('face.png'), 'image', 0, fastPoll)
    expect(createAigcAssetGroup).not.toHaveBeenCalled()
    expect(createArkAsset).toHaveBeenCalledWith(
      'group-live',
      expect.any(String),
      'Image',
      { accessKey: 'ak-preview', secretKey: 'sk-preview' },
      { budgetMs: 45_000 },
    )
    const peopleUpdate = payloads.find(entry => entry.table === 'byteplus_library_people' && entry.verb === 'update')
    expect(peopleUpdate?.payload).toMatchObject({ group_id: 'group-live' })
    expect(saved).toMatchObject({ id: 'row-1', reused: false, assetId: 'Asset-new' })
  })

  it('ENG-2422: re-uploads in place when GetAsset says a same-group asset is gone', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    vi.mocked(createArkAsset).mockClear()
    vi.mocked(listAigcAssetGroups).mockResolvedValueOnce([{ id: 'group-1', name: VIRTUAL_PORTRAIT_GROUP_NAME }])
    vi.mocked(arkAssetAlreadyGone).mockReturnValueOnce(true)
    vi.mocked(getArkAssetStatus)
      .mockRejectedValueOnce(new Error('NotFound: The specified asset does not exist'))
      .mockResolvedValueOnce('active')
    const payloads: Array<{ table: string; verb: string; payload: unknown; eqs: Record<string, unknown> }> = []
    const client = queueClient({
      byteplus_library_people: [{ data: { id: 'person-1', group_id: 'group-1' }, error: null }],
      byteplus_library_assets: [
        { data: { id: 'row-1', status: 'active', byteplus_asset_id: 'Asset-gone', group_id: 'group-1' }, error: null },
        { data: { id: 'row-1' }, error: null },
        { data: { id: 'row-1' }, error: null },
      ],
    }, [], payloads)
    const saved = await registerOwnedVirtualPortrait(client as never, USER, OWN('face.png'), 'image', 0, fastPoll)
    expect(createArkAsset).toHaveBeenCalledOnce()
    const assetWrites = payloads.filter(entry => entry.table === 'byteplus_library_assets')
    expect(assetWrites.map(entry => entry.verb)).toEqual(['update', 'update'])
    expect(assetWrites[0].payload).toMatchObject({ status: 'processing', byteplus_asset_id: null, group_id: 'group-1' })
    expect(saved).toMatchObject({ id: 'row-1', reused: false, assetId: 'Asset-new' })
  })

  it('keeps the old asset an open video still uses, parking its row for that video\'s release', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    process.env.BYTEPLUS_ACCOUNT_AKS = 'ak-0,ak-1'
    process.env.BYTEPLUS_ACCOUNT_SKS = 'sk-0,sk-1'
    vi.mocked(deleteArkAsset).mockClear()
    vi.mocked(createArkAsset).mockClear()
    vi.mocked(listAigcAssetGroups).mockResolvedValueOnce([{ id: 'group-0', name: VIRTUAL_PORTRAIT_GROUP_NAME }])
    const payloads: Array<{ table: string; verb: string; payload: unknown; eqs: Record<string, unknown> }> = []
    const client = queueClient({
      byteplus_library_people: [{ data: { id: 'person-0', group_id: 'group-0' }, error: null }],
      byteplus_library_assets: [
        { data: { id: 'row-1', status: 'active', byteplus_asset_id: 'Asset-old', group_id: 'group-1' }, error: null },
        { error: null },
        { data: { id: 'row-2' }, error: null },
        { data: { id: 'row-2' }, error: null },
      ],
      // J1 is queued on account 1 with asset://Asset-old.
      ai_video_generations: [{ data: [{ id: 'job-1', options: { references: [{ url: 'asset://Asset-old' }] } }], error: null }],
    }, [], payloads)
    const saved = await registerOwnedVirtualPortrait(client as never, USER, OWN('face.png'), 'image', 0, fastPoll)
    expect(deleteArkAsset).not.toHaveBeenCalled()
    const writes = payloads.filter(entry => entry.table === 'byteplus_library_assets')
    expect(writes.map(entry => entry.verb)).toEqual(['update', 'insert', 'update'])
    expect(writes[0]).toMatchObject({ payload: { source_path: `parked:Asset-old:${USER}/uploads/face.png` }, eqs: { id: 'row-1' } })
    expect(writes[1].payload).toMatchObject({ source_path: `${USER}/uploads/face.png`, group_id: 'group-0' })
    expect(saved).toMatchObject({ id: 'row-2', assetId: 'Asset-new' })
  })

  it('leaves no stamp of its own when another request reused the row while BytePlus was checking it', async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    vi.mocked(createArkAsset).mockClear()
    vi.mocked(listAigcAssetGroups).mockResolvedValueOnce([{ id: 'group-1', name: VIRTUAL_PORTRAIT_GROUP_NAME }])
    const payloads: Array<{ table: string; verb: string; payload: unknown; eqs: Record<string, unknown> }> = []
    const client = queueClient({
      byteplus_library_people: [{ data: { id: 'person-1', group_id: 'group-1' }, error: null }],
      byteplus_library_assets: [
        { data: null, error: null },
        { data: { id: 'row-1' }, error: null },
        // The reuse changed updated_at, so the stamped write matches nothing.
        { data: null, error: null },
        { error: null },
      ],
    }, [], payloads)
    const saved = await registerOwnedVirtualPortrait(client as never, USER, OWN('face.png'), 'image', 0, fastPoll)
    const writes = payloads.filter(entry => entry.table === 'byteplus_library_assets')
    const insertStamp = (writes[0].payload as { updated_at?: string }).updated_at
    expect(typeof insertStamp).toBe('string')
    expect(writes[1].eqs).toMatchObject({ id: 'row-1', updated_at: insertStamp })
    // The asset is still saved on the row, without touching the reuser's stamp.
    expect(writes[2].payload).toEqual({ byteplus_asset_id: 'Asset-new', status: 'active' })
    // ENG-1689: only while the row is still in this group and holds no asset yet.
    expect(writes[2].eqs).toMatchObject({ id: 'row-1', group_id: 'group-1', 'is:byteplus_asset_id': null })
    expect(saved.updatedAt).toBeUndefined()
    expect(saved).toMatchObject({ id: 'row-1', reused: false, assetId: 'Asset-new' })
  })

  it("deletes the old asset from another group with that group's own account", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://projectref.supabase.co'
    process.env.BYTEPLUS_ACCOUNT_AKS = 'ak-0,ak-1'
    process.env.BYTEPLUS_ACCOUNT_SKS = 'sk-0,sk-1'
    vi.mocked(deleteArkAsset).mockClear()
    vi.mocked(createArkAsset).mockClear()
    vi.mocked(listAigcAssetGroups).mockResolvedValueOnce([{ id: 'group-0', name: VIRTUAL_PORTRAIT_GROUP_NAME }])
    const client = queueClient({
      byteplus_library_people: [
        // This upload's group is on position 0.
        { data: { id: 'person-0', group_id: 'group-0' }, error: null },
        // The old asset's group belongs to position 1.
        { data: { byted_token: `virtual:${USER}:1` }, error: null },
      ],
      byteplus_library_assets: [
        { data: { id: 'row-1', status: 'active', byteplus_asset_id: 'Asset-old', group_id: 'group-1' }, error: null },
        { data: { id: 'row-1' }, error: null },
        { error: null },
      ],
    })
    await registerOwnedVirtualPortrait(client as never, USER, OWN('face.png'), 'image', 0, fastPoll)
    expect(deleteArkAsset).toHaveBeenCalledWith('Asset-old', { accessKey: 'ak-1', secretKey: 'sk-1' })
    expect(createArkAsset).toHaveBeenCalledWith('group-0', expect.any(String), 'Image', { accessKey: 'ak-0', secretKey: 'sk-0' }, { budgetMs: 45_000 })
  })
})

describe('virtual portrait release bookkeeping (ENG-1688)', () => {
  function releaseClient(opts: { busy?: boolean } = {}) {
    const updates: unknown[] = []
    const client = {
      from(table: string) {
        if (table === 'byteplus_library_people') {
          const end = { maybeSingle: async () => ({ data: { group_id: 'group-1' }, error: null }) }
          return { select: () => ({ eq: () => ({ eq: () => ({ ...end, limit: () => end }) }) }) }
        }
        if (table === 'byteplus_library_assets') {
          return {
            select: () => ({ eq: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { id: 'row-1', group_id: 'group-1' }, error: null }) }) }) }),
            delete: () => ({ eq: () => ({ eq: async () => ({ error: null }) }) }),
          }
        }
        return {
          select: () => ({
            eq: () => ({
              in: () => ({
                neq: () => ({
                  limit: async () => ({
                    data: opts.busy ? [{ id: 'job-2', options: { references: [{ url: 'asset://Asset-1' }] } }] : [],
                    error: null,
                  }),
                }),
              }),
            }),
          }),
          update: (payload: unknown) => ({ eq: () => ({ eq: async () => { updates.push(payload); return { error: null } } }) }),
        }
      },
    }
    return { client, updates }
  }

  afterEach(() => {
    delete process.env.BYTEPLUS_ACCOUNT_AKS
    delete process.env.BYTEPLUS_ACCOUNT_SKS
  })

  it('stamps a release that cannot finish so the sweep moves on', async () => {
    const { client, updates } = releaseClient({ busy: true })
    await releaseVirtualPortraits(client as never, USER, 'job-1', {
      virtualPortraitRelease: 'pending',
      references: [{ url: 'asset://Asset-1' }],
    })
    expect(updates).toHaveLength(1)
    const options = (updates[0] as { options: Record<string, unknown> }).options
    expect(options).toMatchObject({ virtualPortraitRelease: 'pending', virtualPortraitReleaseTries: 1 })
    expect(typeof options.virtualPortraitReleaseTriedAt).toBe('string')
  })

  it('keeps trying through a short outage however many tries it took', async () => {
    const { client, updates } = releaseClient({ busy: true })
    const firstTry = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    await releaseVirtualPortraits(client as never, USER, 'job-1', {
      virtualPortraitRelease: 'pending',
      virtualPortraitReleaseTries: 200,
      virtualPortraitReleaseFirstTriedAt: firstTry,
      references: [{ url: 'asset://Asset-1' }],
    })
    expect((updates[0] as { options: Record<string, unknown> }).options).toMatchObject({
      virtualPortraitRelease: 'pending',
      virtualPortraitReleaseTries: 201,
      virtualPortraitReleaseFirstTriedAt: firstTry,
    })
  })

  it('gives the release up 48 hours after its first failed try', async () => {
    const { client, updates } = releaseClient({ busy: true })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await releaseVirtualPortraits(client as never, USER, 'job-1', {
      virtualPortraitRelease: 'pending',
      virtualPortraitReleaseTries: 3,
      virtualPortraitReleaseFirstTriedAt: new Date(Date.now() - PORTRAIT_RELEASE_GIVE_UP_MS - 1000).toISOString(),
      references: [{ url: 'asset://Asset-1' }],
    })
    expect((updates[0] as { options: Record<string, unknown> }).options).toMatchObject({ virtualPortraitRelease: 'gave_up' })
    error.mockRestore()
  })

  it('releases portraits a fallback job carried, on the account it carried', async () => {
    process.env.BYTEPLUS_ACCOUNT_AKS = 'ak-0,ak-1'
    process.env.BYTEPLUS_ACCOUNT_SKS = 'sk-0,sk-1'
    vi.mocked(deleteArkAsset).mockClear()
    const { client, updates } = releaseClient()
    const carried = carriedPortraitRelease({
      virtualPortraitRelease: 'pending',
      references: [{ type: 'image', role: 'reference_image', url: 'asset://Asset-1' }],
    }, 1)
    expect(carried).toEqual({ virtualPortraitRelease: 'pending', virtualPortraitAssets: ['Asset-1'], virtualPortraitAccount: 1 })
    // The fallback row's own options use `media`, and its account_index is null (read as 0).
    await releaseVirtualPortraits(client as never, USER, 'job-1', { media: [], ...carried }, 0)
    expect(deleteArkAsset).toHaveBeenCalledWith('Asset-1', { accessKey: 'ak-1', secretKey: 'sk-1' })
    expect((updates[0] as { options: Record<string, unknown> }).options).toMatchObject({ virtualPortraitRelease: 'done' })
  })

  it('carries the retry bookkeeping so the fallback keeps the 48-hour and 30-minute clocks (ENG-1689)', () => {
    const firstTry = '2026-10-27T00:00:00.000Z'
    const lastTry = '2026-10-27T06:00:00.000Z'
    expect(carriedPortraitRelease({
      virtualPortraitRelease: 'pending',
      virtualPortraitReleaseTries: 4,
      virtualPortraitReleaseFirstTriedAt: firstTry,
      virtualPortraitReleaseTriedAt: lastTry,
      references: [{ url: 'asset://Asset-1' }],
    }, 0)).toEqual({
      virtualPortraitRelease: 'pending',
      virtualPortraitAssets: ['Asset-1'],
      virtualPortraitAccount: 0,
      virtualPortraitReleaseTries: 4,
      virtualPortraitReleaseFirstTriedAt: firstTry,
      virtualPortraitReleaseTriedAt: lastTry,
    })
  })

  it('carries nothing when no release is waiting', () => {
    expect(carriedPortraitRelease({ references: [{ url: 'asset://Asset-1' }] }, 1)).toEqual({})
    expect(carriedPortraitRelease({ virtualPortraitRelease: 'done', references: [{ url: 'asset://Asset-1' }] }, 1)).toEqual({})
  })
})

/**
 * Answers each table's queries in call order and records every write. Every chain step returns
 * the builder; maybeSingle, single and await take the next queued answer for that table.
 */
function scriptedClient(queues: Record<string, Array<{ data?: unknown; error: unknown }>>) {
  const writes: Array<{ table: string; verb: string; payload?: unknown; filters: Record<string, unknown> }> = []
  const client = {
    from(table: string) {
      const queue = queues[table] ?? []
      const take = () => queue.shift() ?? { data: null, error: null }
      const filters: Record<string, unknown> = {}
      const builder: Record<string, unknown> = {}
      for (const name of ['select', 'in', 'neq', 'limit', 'order']) builder[name] = () => builder
      builder.eq = (column: string, value: unknown) => { filters[column] = value; return builder }
      builder.lt = (column: string, value: unknown) => { filters[`lt:${column}`] = value; return builder }
      for (const verb of ['insert', 'update', 'delete']) {
        builder[verb] = (payload?: unknown) => { writes.push({ table, verb, payload, filters }); return builder }
      }
      builder.maybeSingle = async () => take()
      builder.single = async () => take()
      builder.then = (onFulfilled: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) =>
        Promise.resolve(take()).then(onFulfilled, onRejected)
      return builder
    },
  }
  return { client, writes }
}

describe('releaseVirtualPortraits finds the portrait wherever it lives (ENG-1690)', () => {
  const pair0 = { accessKey: 'ak-0', secretKey: 'sk-0' }
  const pair1 = { accessKey: 'ak-1', secretKey: 'sk-1' }
  const options = { virtualPortraitRelease: 'pending', references: [{ url: 'asset://Asset-1' }] }

  afterEach(() => {
    delete process.env.BYTEPLUS_ACCOUNT_AKS
    delete process.env.BYTEPLUS_ACCOUNT_SKS
    vi.mocked(deleteArkAsset).mockReset()
    vi.mocked(deleteArkAsset).mockResolvedValue(undefined)
    vi.mocked(arkAssetAlreadyGone).mockImplementation(() => false)
  })

  function release(queues: Record<string, Array<{ data?: unknown; error: unknown }>>) {
    process.env.BYTEPLUS_ACCOUNT_AKS = 'ak-0,ak-1'
    process.env.BYTEPLUS_ACCOUNT_SKS = 'sk-0,sk-1'
    vi.mocked(deleteArkAsset).mockClear()
    vi.mocked(arkAssetAlreadyGone).mockImplementation(err => err instanceof Error && err.message === 'NotFound')
    return scriptedClient(queues)
  }

  it("deletes a portrait in the other account's group with that account's keys, then finishes", async () => {
    const { client, writes } = release({
      byteplus_library_people: [
        { data: { group_id: 'group-0' }, error: null },
        // The portrait's group belongs to position 1.
        { data: { byted_token: `virtual:${USER}:1` }, error: null },
      ],
      byteplus_library_assets: [{ data: { id: 'row-1', group_id: 'group-1' }, error: null }],
      ai_video_generations: [{ data: [], error: null }],
    })
    await releaseVirtualPortraits(client as never, USER, 'job-1', options, 0)
    expect(vi.mocked(deleteArkAsset).mock.calls).toEqual([['Asset-1', pair1]])
    expect(writes.map(write => `${write.table}.${write.verb}`)).toEqual([
      'byteplus_library_assets.delete',
      'ai_video_generations.update',
    ])
    expect(writes[1].payload).toMatchObject({ options: { virtualPortraitRelease: 'done' } })
  })

  it('finishes when a portrait with no row is NotFound on every account', async () => {
    const { client, writes } = release({
      byteplus_library_people: [{ data: { group_id: 'group-0' }, error: null }],
      byteplus_library_assets: [{ data: null, error: null }],
      ai_video_generations: [{ data: [], error: null }],
    })
    vi.mocked(deleteArkAsset).mockRejectedValue(new Error('NotFound'))
    await releaseVirtualPortraits(client as never, USER, 'job-1', options, 0)
    expect(vi.mocked(deleteArkAsset).mock.calls).toEqual([['Asset-1', pair0], ['Asset-1', pair1]])
    expect(writes.map(write => `${write.table}.${write.verb}`)).toEqual(['ai_video_generations.update'])
    expect(writes[0].payload).toMatchObject({ options: { virtualPortraitRelease: 'done' } })
  })

  it('deletes a parked row and its asset, then finishes (ENG-1689)', async () => {
    const { client, writes } = release({
      byteplus_library_people: [{ data: { group_id: 'group-0' }, error: null }],
      // The row was parked by a later upload: its source_path is parked:Asset-1:<path>.
      byteplus_library_assets: [{ data: { id: 'row-parked', group_id: 'group-0' }, error: null }],
      ai_video_generations: [{ data: [], error: null }],
    })
    await releaseVirtualPortraits(client as never, USER, 'job-1', options, 0)
    expect(vi.mocked(deleteArkAsset).mock.calls).toEqual([['Asset-1', pair0]])
    expect(writes.map(write => `${write.table}.${write.verb}`)).toEqual([
      'byteplus_library_assets.delete',
      'ai_video_generations.update',
    ])
    // The row is looked up by asset id, so its parked path does not hide it.
    expect(writes[0].filters).toMatchObject({ id: 'row-parked', publisher_id: USER })
    expect(writes[1].payload).toMatchObject({ options: { virtualPortraitRelease: 'done' } })
  })

  it('keeps the release waiting when one account gives an error other than NotFound', async () => {
    const { client, writes } = release({
      byteplus_library_people: [{ data: { group_id: 'group-0' }, error: null }],
      byteplus_library_assets: [{ data: null, error: null }],
      ai_video_generations: [{ data: [], error: null }],
    })
    vi.mocked(deleteArkAsset).mockRejectedValueOnce(new Error('NotFound')).mockRejectedValueOnce(new Error('down'))
    await releaseVirtualPortraits(client as never, USER, 'job-1', options, 0)
    expect(writes.map(write => `${write.table}.${write.verb}`)).toEqual(['ai_video_generations.update'])
    expect((writes[0].payload as { options: Record<string, unknown> }).options).toMatchObject({
      virtualPortraitRelease: 'pending',
      virtualPortraitReleaseTries: 1,
    })
  })
})

describe('sweepOrphanPortraits (ENG-1692)', () => {
  const NOW = Date.parse('2026-10-26T12:00:00.000Z')
  const OLD = '2026-10-20T10:00:00.000Z'

  afterEach(() => {
    delete process.env.BYTEPLUS_ACCOUNT_AKS
    delete process.env.BYTEPLUS_ACCOUNT_SKS
  })

  it('deletes rows no open video uses and nothing touched for 48 hours, on their own account', async () => {
    process.env.BYTEPLUS_ACCOUNT_AKS = 'ak-0,ak-1'
    process.env.BYTEPLUS_ACCOUNT_SKS = 'sk-0,sk-1'
    vi.mocked(deleteArkAsset).mockClear()
    const unused = { id: 'row-1', publisher_id: USER, group_id: 'group-1', source_path: `${USER}/uploads/old.png`, byteplus_asset_id: 'Asset-1', updated_at: OLD }
    const waiting = { id: 'row-2', publisher_id: USER, group_id: 'group-0', source_path: `${USER}/uploads/waiting.png`, byteplus_asset_id: null, updated_at: OLD }
    const neverMade = { id: 'row-3', publisher_id: USER, group_id: 'group-0', source_path: `${USER}/uploads/never.png`, byteplus_asset_id: null, updated_at: OLD }
    const { client, writes } = scriptedClient({
      byteplus_library_assets: [
        { data: [unused, waiting, neverMade], error: null },
        { data: { id: 'row-1', updated_at: OLD }, error: null },
        { data: { id: 'row-3', updated_at: OLD }, error: null },
      ],
      byteplus_library_people: [
        { data: { byted_token: `virtual:${USER}:1` }, error: null },
        { data: { byted_token: `virtual:${USER}` }, error: null },
      ],
      ai_video_generations: [
        // row-1: no open video, then the discard's own open-video check.
        { data: [], error: null },
        { data: [], error: null },
        // row-2: a queued video is still waiting on this photo to finish in the library.
        { data: [{ id: 'job-9', options: { byteplusLibraryPending: true, references: [{ url: OWN('waiting.png') }] } }], error: null },
        // row-3: no open video, then the discard's check is skipped because it has no asset.
        { data: [], error: null },
      ],
    })
    await expect(sweepOrphanPortraits(client as never, 5, NOW)).resolves.toBe(2)
    expect(vi.mocked(deleteArkAsset).mock.calls).toEqual([['Asset-1', { accessKey: 'ak-1', secretKey: 'sk-1' }]])
    const deletes = writes.filter(write => write.table === 'byteplus_library_assets' && write.verb === 'delete')
    expect(deletes.map(write => write.filters)).toEqual([
      { id: 'row-1', publisher_id: USER, updated_at: OLD },
      { id: 'row-3', publisher_id: USER, updated_at: OLD },
    ])
  })

  it('only looks at rows untouched for 48 hours', async () => {
    const { client } = scriptedClient({ byteplus_library_assets: [{ data: [], error: null }] })
    const seen: Record<string, unknown>[] = []
    const from = client.from.bind(client)
    client.from = (table: string) => {
      const builder = from(table) as Record<string, (...args: unknown[]) => unknown>
      const lt = builder.lt
      builder.lt = (column: unknown, value: unknown) => { seen.push({ column, value }); return lt(column, value) }
      return builder
    }
    await expect(sweepOrphanPortraits(client as never, 5, NOW)).resolves.toBe(0)
    expect(seen).toEqual([{ column: 'updated_at', value: new Date(NOW - ORPHAN_PORTRAIT_AGE_MS).toISOString() }])
  })
})

describe('withPortraitReferencePreviews (ENG-1689)', () => {
  it("signs the original photo when the portrait's library row is parked", async () => {
    const signed: string[][] = []
    const service = {
      from: () => {
        const builder: Record<string, unknown> = {}
        builder.select = () => builder
        builder.in = () => builder
        builder.then = (onFulfilled: (value: unknown) => unknown) => Promise.resolve({
          data: [{ publisher_id: USER, byteplus_asset_id: 'Asset-1', source_path: `parked:Asset-1:${USER}/uploads/face.png` }],
          error: null,
        }).then(onFulfilled)
        return builder
      },
      storage: {
        from: () => ({
          createSignedUrls: async (paths: string[]) => {
            signed.push(paths)
            return { data: paths.map(path => ({ path, signedUrl: `https://signed/${path}`, error: null })), error: null }
          },
        }),
      },
    }
    const [row] = await withPortraitReferencePreviews(service as never, [
      { publisher_id: USER, options: { references: [{ url: 'asset://Asset-1' }] } },
    ])
    expect(signed).toEqual([[`${USER}/uploads/face.png`]])
    expect((row.options as { references: Array<{ previewUrl?: string }> }).references[0].previewUrl)
      .toBe(`https://signed/${USER}/uploads/face.png`)
  })
})
