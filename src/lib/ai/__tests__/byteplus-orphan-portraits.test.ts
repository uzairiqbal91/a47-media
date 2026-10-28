import type { SupabaseClient } from '@supabase/supabase-js'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { VIRTUAL_PORTRAIT_GROUP_NAME } from '@/lib/ai/byteplus-library'
import { listArkAssets } from '@/lib/ai/byteplus-openapi'
import {
  classifyPortraitAssets,
  findOrphanPortraits,
  ORPHAN_PORTRAIT_MIN_AGE_MS,
  type ArkLibrary,
} from '@/lib/ai/byteplus-orphan-portraits'

const NOW = Date.parse('2026-10-28T04:00:00Z')
const HOUR = 3_600_000
const OLD = NOW - ORPHAN_PORTRAIT_MIN_AGE_MS - HOUR

function fakeClient(tables: { library?: string[]; open?: unknown[] }) {
  const calls: { table: string; column: string; values: string[] }[] = []
  return {
    calls,
    from(table: string) {
      return {
        select() {
          return {
            in(column: string, values: string[]) {
              calls.push({ table, column, values })
              const data = table === 'byteplus_library_assets'
                ? (tables.library ?? []).filter(id => values.includes(id)).map(id => ({ byteplus_asset_id: id }))
                : (tables.open ?? []).map(options => ({ options }))
              const result = Promise.resolve({ data, error: null })
              return Object.assign(result, { limit: () => result })
            },
          }
        },
      }
    },
  }
}

function library(assets: { id: string; groupId: string; lastActiveAtMs: number | null }[]): ArkLibrary {
  return {
    listGroups: async () => [
      { id: 'g-virtual', name: VIRTUAL_PORTRAIT_GROUP_NAME },
      { id: 'g-real', name: 'someone-real' },
    ],
    listAssets: async groupIds => ({ assets: assets.filter(asset => groupIds.includes(asset.groupId)), complete: true }),
  }
}

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('classifyPortraitAssets (ENG-1693)', () => {
  it('reports only untracked pictures idle for more than 72 hours', () => {
    const report = classifyPortraitAssets([
      { id: 'tracked', groupId: 'g', lastActiveAtMs: OLD },
      { id: 'fresh', groupId: 'g', lastActiveAtMs: NOW - HOUR },
      { id: 'no-time', groupId: 'g', lastActiveAtMs: null },
      { id: 'orphan', groupId: 'g', lastActiveAtMs: OLD },
    ], new Set(['tracked']), NOW)
    expect(report).toEqual({
      listed: 4,
      tracked: 1,
      tooNew: 1,
      noTime: 1,
      orphans: [{ id: 'orphan', ageHours: 73 }],
    })
  })

  it('keeps a picture exactly at the age limit', () => {
    const report = classifyPortraitAssets([{ id: 'edge', groupId: 'g', lastActiveAtMs: NOW - ORPHAN_PORTRAIT_MIN_AGE_MS + 1 }], new Set(), NOW)
    expect(report.orphans).toEqual([])
    expect(report.tooNew).toBe(1)
  })
})

describe('findOrphanPortraits (ENG-1693)', () => {
  it('lists only the virtual portrait group and skips pictures production knows', async () => {
    vi.stubEnv('BYTEPLUS_ACCOUNT_AKS', '')
    vi.stubEnv('BYTEPLUS_ACCOUNT_SKS', '')
    const listAssets = vi.fn(library([
      { id: 'prod-row', groupId: 'g-virtual', lastActiveAtMs: OLD },
      { id: 'open-video', groupId: 'g-virtual', lastActiveAtMs: OLD },
      { id: 'carried', groupId: 'g-virtual', lastActiveAtMs: OLD },
      { id: 'staging-leftover', groupId: 'g-virtual', lastActiveAtMs: OLD },
      { id: 'real-person', groupId: 'g-real', lastActiveAtMs: OLD },
    ]).listAssets)
    const client = fakeClient({
      library: ['prod-row'],
      open: [
        { references: [{ url: 'asset://open-video' }] },
        { virtualPortraitAssets: ['carried'] },
      ],
    })

    const reports = await findOrphanPortraits(client as unknown as SupabaseClient, NOW, { ...library([]), listAssets })

    expect(listAssets).toHaveBeenCalledWith(['g-virtual'], undefined)
    expect(reports).toHaveLength(1)
    expect(reports[0]).toMatchObject({ account: 0, groups: 1, listed: 4, tracked: 3, complete: true })
    expect(reports[0].orphans.map(orphan => orphan.id)).toEqual(['staging-leftover'])
  })

  it('reports a BytePlus failure instead of an empty library', async () => {
    const failing: ArkLibrary = {
      listGroups: async () => { throw new Error('ListAssetGroups 500') },
      listAssets: async () => ({ assets: [], complete: true }),
    }
    const [report] = await findOrphanPortraits(fakeClient({}) as unknown as SupabaseClient, NOW, failing)
    expect(report).toMatchObject({ complete: false, error: 'ListAssetGroups 500', orphans: [] })
  })
})

describe('listArkAssets (ENG-1693)', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('reads the live ListAssets item shape and keeps the later of create and last use', async () => {
    // Field names and formats as returned by production BytePlus account 0 on 28 Oct 2026.
    const items = [
      { Id: 'used', Name: '', URL: '', AssetType: 'Image', GroupId: 'g', Status: 'Active', CreateTime: '2026-10-12T09:29:42Z', UpdateTime: '2026-10-12T09:29:44Z', LastInferenceTime: '2026-10-20T00:00:00Z', ProjectName: 'default' },
      { Id: 'never-used', AssetType: 'Image', GroupId: 'g', Status: 'Active', CreateTime: '2026-10-05T17:12:22Z' },
      { Id: 'no-time', GroupId: 'g' },
      { Name: 'no id', GroupId: 'g' },
    ]
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ Result: { Items: items, TotalCount: items.length } })))
    vi.stubGlobal('fetch', fetchMock)

    const result = await listArkAssets(['g'], { accessKey: 'ak', secretKey: 'sk' })

    expect(result.complete).toBe(true)
    expect(result.assets).toEqual([
      { id: 'used', groupId: 'g', lastActiveAtMs: Date.parse('2026-10-20T00:00:00Z') },
      { id: 'never-used', groupId: 'g', lastActiveAtMs: Date.parse('2026-10-05T17:12:22Z') },
      { id: 'no-time', groupId: 'g', lastActiveAtMs: null },
    ])
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body)
    expect(body).toEqual({ Filter: { GroupType: 'AIGC', GroupIds: ['g'] }, PageNumber: 1, PageSize: 100, ProjectName: 'default' })
  })

  it('reads every page and says when it stopped early', async () => {
    const full = Array.from({ length: 100 }, (_, i) => ({ Id: `a${i}`, GroupId: 'g', CreateTime: '2026-10-05T00:00:00Z' }))
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ Result: { Items: full } }))))
    const result = await listArkAssets(['g'], { accessKey: 'ak', secretKey: 'sk' })
    expect(result.complete).toBe(false)
    expect(result.assets).toHaveLength(2000)
  })

  it('does not call BytePlus without a group', async () => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(await listArkAssets([])).toEqual({ assets: [], complete: true })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
