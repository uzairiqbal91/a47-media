import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const visionMock = vi.fn()
vi.mock('@/lib/ai/openrouter', () => ({
  callOpenRouterVision: (...args: unknown[]) => visionMock(...args),
  GEMINI_FLASH_MODEL: 'google/gemini-flash',
  parseAIResponse: (raw: string) => JSON.parse(raw),
}))
import {
  BACKLOG_MIN_AGE_MS,
  BACKLOG_RETRY_AFTER_MS,
  BACKLOG_SCORE_USAGE_TAG,
  MAX_ASSETS_TO_SCORE,
  MAX_USABLE_TEXT_DENSITY,
  isUsableAiImageReference,
  scoreBrandKitAssets,
  scoreIngestRunAssets,
  scoreUnscoredBrandAssets,
  scoreUploadedBrandAsset,
} from '@/lib/ingest/score-brand-asset'

const WS = '11111111-1111-1111-1111-111111111111'
const WS2 = '22222222-2222-2222-2222-222222222222'
const WS3 = '33333333-3333-3333-3333-333333333333'

type Update = { id: string; patch: Record<string, unknown>; guardedByNullEye: boolean }

/**
 * A service client that signs every path and records each asset update with the predicate it
 * carried; the selection queries are scripted and their filter chain is recorded.
 */
function fakeService(
  rows: Array<Record<string, unknown>> = [],
  options: { eyeAlreadySet?: Set<string>; failWriteFor?: Set<string>; kits?: Array<{ client_workspace_id: string; kind?: unknown; ids?: unknown; roles: unknown }> } = {},
) {
  const updates: Update[] = []
  const queries: Array<{ method: string; args: unknown[] }> = []
  const chain: Record<string, unknown> = {}
  for (const method of ['select', 'eq', 'not', 'is', 'lt', 'or', 'order']) {
    chain[method] = (...args: unknown[]) => { queries.push({ method, args }); return chain }
  }
  // The roles snapshot: `.select(...).in('client_workspace_id', [...])`.
  chain.in = async (...args: unknown[]) => { queries.push({ method: 'in', args }); return { data: options.kits ?? [], error: null } }
  chain.limit = async (...args: unknown[]) => { queries.push({ method: 'limit', args }); return { data: rows, error: null } }
  chain.maybeSingle = async () => ({ data: rows[0] ?? null, error: null })
  chain.update = (patch: Record<string, unknown>) => {
    const filters: Record<string, unknown> = {}
    const write = {
      eq: (col: string, value: unknown) => { filters[col] = value; return write },
      in: (col: string, value: unknown) => { filters[col] = value; return write },
      is: (col: string, value: unknown) => { filters[`${col} is`] = value; return write },
      select: async () => {
        // `.eq('id', x)` or `.in('id', [...])` — the undo after a failed prune writes a list.
        const ids = Array.isArray(filters.id) ? (filters.id as string[]) : [String(filters.id)]
        const id = ids.join(',')
        if (options.failWriteFor?.has(id)) return { data: null, error: { message: 'write failed' } }
        const guarded = 'is_usable is' in filters
        if (guarded && options.eyeAlreadySet?.has(id)) return { data: [], error: null }
        updates.push({ id, patch, guardedByNullEye: guarded })
        return { data: ids.map((row) => ({ id: row })), error: null }
      },
      then: (resolve: (v: { error: { message: string } | null }) => unknown) => {
        const id = String(filters.id)
        if (options.failWriteFor?.has(id)) return resolve({ error: { message: 'write failed' } })
        updates.push({ id, patch, guardedByNullEye: false })
        return resolve({ error: null })
      },
    }
    return write
  }
  const service = {
    from: () => chain,
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => ({
          data: paths.map((path) => (path === 'missing' ? { path, error: 'not found' } : { path, signedUrl: `signed:${path}` })),
          error: null,
        }),
      }),
    },
  } as unknown as SupabaseClient
  return { service, updates, queries }
}

const asset = (id: string, extra: Partial<{ is_usable: boolean | null; client_workspace_id: string; storage_path: string }> = {}) => ({
  id, storage_path: `p-${id}`, client_workspace_id: WS, is_usable: null, ...extra,
})

beforeEach(() => {
  vi.clearAllMocks()
})

describe('isUsableAiImageReference', () => {
  it('derives the generation-safety decision from one deterministic threshold', () => {
    expect(MAX_USABLE_TEXT_DENSITY).toBe(0.15)
    expect(isUsableAiImageReference(0.12)).toBe(true)
    expect(isUsableAiImageReference(0.15)).toBe(true)
    expect(isUsableAiImageReference(0.18)).toBe(false)
  })
})

describe('scoreBrandKitAssets — what a score writes (ENG-705 / ENG-709)', () => {
  it('records the density and stamps the attempt; decides the eye only when nobody has, on the write itself', async () => {
    visionMock.mockResolvedValue('{"text_density":0.4}')
    const { service, updates } = fakeService()

    const result = await scoreBrandKitAssets(service, [
      asset('undecided'),
      asset('human-on', { is_usable: true }),
      asset('human-off', { is_usable: false }),
    ])

    expect(result).toMatchObject({ picked: 3, scored: 3, switchedOff: 1 })
    const undecided = updates.find((u) => u.id === 'undecided')
    expect(undecided?.patch).toMatchObject({ text_density: 0.4, is_usable: false })
    expect(undecided?.patch.text_density_checked_at).toEqual(expect.any(String))
    expect(undecided?.guardedByNullEye).toBe(true)
    // A person switched these; the score records the number and leaves the choice alone.
    expect(updates.find((u) => u.id === 'human-on')?.patch).toEqual({ text_density: 0.4, text_density_checked_at: expect.any(String) })
    expect(updates.find((u) => u.id === 'human-off')?.patch).toEqual({ text_density: 0.4, text_density_checked_at: expect.any(String) })
  })

  it('keeps a choice a person made between the read and the write', async () => {
    visionMock.mockResolvedValue('{"text_density":0.9}')
    const { service, updates } = fakeService([], { eyeAlreadySet: new Set(['raced']) })

    const result = await scoreBrandKitAssets(service, [asset('raced')])

    // The guarded write matched nothing, so only the density landed and nothing was switched off.
    expect(updates.find((u) => u.id === 'raced' && !u.guardedByNullEye)?.patch).toEqual({ text_density: 0.9, text_density_checked_at: expect.any(String) })
    expect(result).toMatchObject({ scored: 1, switchedOff: 0, droppedFromSelectionIn: [] })
  })

  it('names which kit lost which picture from its selection — from a snapshot read BEFORE the flags, since the database strips them with the flag', async () => {
    visionMock.mockResolvedValue('{"text_density":0.9}')
    const { service, queries } = fakeService([], {
      kits: [
        // A seed set: two of its three roles go.
        { client_workspace_id: WS, kind: 'multi_seed_set', ids: ['a', 'b', 'kept'], roles: [{ asset_id: 'a', slide_class: 'cover' }, { asset_id: 'b', slide_class: 'content' }, { asset_id: 'kept', slide_class: 'closing' }] },
        // A chosen carousel: a slide goes, no role involved — still reported, with the kind.
        { client_workspace_id: WS2, kind: 'complete_carousel', ids: ['s1', 'c', 's3'], roles: null },
        // A kit whose selection does not name the flagged picture: nothing to report.
        { client_workspace_id: WS3, kind: 'single_image_seed', ids: ['other'], roles: [] },
      ],
    })

    const result = await scoreBrandKitAssets(service, [
      asset('a'), asset('b'), asset('c', { client_workspace_id: WS2 }), asset('d', { client_workspace_id: WS3 }),
    ])

    // The snapshot was read first — only the selection, for every kit at once.
    expect(queries[0]).toMatchObject({ method: 'select', args: ['client_workspace_id, kind:visual_identity->>style_reference_kind, ids:visual_identity->style_reference_asset_ids, roles:visual_identity->style_reference_assignments'] })
    expect(queries.find((q) => q.method === 'in')?.args).toEqual(['client_workspace_id', expect.arrayContaining([WS, WS2, WS3])])
    expect(result).toMatchObject({ switchedOff: 4, rolesDropped: 2 })
    // Named per kit — this runs across every workspace, so a count alone cannot be traced.
    expect(result.droppedFromSelectionIn).toEqual([
      { workspaceId: WS, kind: 'multi_seed_set', assetIds: ['a', 'b'], roles: [{ asset_id: 'a', slide_class: 'cover' }, { asset_id: 'b', slide_class: 'content' }] },
      { workspaceId: WS2, kind: 'complete_carousel', assetIds: ['c'], roles: [] },
    ])
  })

  it('counts a picture it switched off even when its row has no workspace (nothing to prune, still off)', async () => {
    visionMock.mockResolvedValue('{"text_density":0.9}')
    const { service, updates } = fakeService()

    const result = await scoreBrandKitAssets(service, [asset('personal', { client_workspace_id: null })])

    expect(updates.find((u) => u.id === 'personal')?.patch).toMatchObject({ is_usable: false })
    expect(result).toMatchObject({ scored: 1, switchedOff: 1, rolesDropped: 0 })
  })

  it('gives the vision model one attempt per picture, so a bad batch fits the route budget', async () => {
    visionMock.mockResolvedValue('{"text_density":0.1}')
    const { service } = fakeService()

    await scoreBrandKitAssets(service, [asset('one')])

    expect(visionMock).toHaveBeenCalledWith(expect.any(String), expect.any(Array), expect.any(String), expect.objectContaining({ maxRetries: 1 }))
  })

  it('does not touch roles for a picture the score keeps on, or one a human already decided', async () => {
    visionMock.mockResolvedValueOnce('{"text_density":0.05}').mockResolvedValueOnce('{"text_density":0.9}')
    const { service } = fakeService()

    await scoreBrandKitAssets(service, [asset('clean'), asset('human-on-but-texty', { is_usable: true })])

  })

  it('a failed write drops no role and counts nothing', async () => {
    visionMock.mockResolvedValue('{"text_density":0.9}')
    const { service } = fakeService([], { failWriteFor: new Set(['flaky']) })

    const result = await scoreBrandKitAssets(service, [asset('flaky')])

    expect(result).toMatchObject({ scored: 0, switchedOff: 0, rolesDropped: 0 })
  })

  it('stamps the attempt on a picture it could not score — garbled answer, timeout, missing file — and carries on', async () => {
    visionMock.mockResolvedValueOnce('not json at all').mockRejectedValueOnce(new Error('timeout')).mockResolvedValueOnce('{"text_density":0.1}')
    const { service, updates } = fakeService()

    const result = await scoreBrandKitAssets(service, [
      asset('garbled'), asset('timed-out'), asset('gone', { storage_path: 'missing' }), asset('fine'),
    ])

    expect(result).toMatchObject({ picked: 4, scored: 1 })
    for (const id of ['garbled', 'timed-out', 'gone']) {
      const stamp = updates.find((u) => u.id === id)
      expect(stamp?.patch).toEqual({ text_density_checked_at: expect.any(String) })
    }
    expect(updates.find((u) => u.id === 'fine')?.patch).toMatchObject({ text_density: 0.1 })
  })

  it('never scores more than the per-run cap', async () => {
    visionMock.mockResolvedValue('{"text_density":0.1}')
    const { service } = fakeService()
    const many = Array.from({ length: MAX_ASSETS_TO_SCORE + 5 }, (_, i) => asset(`a-${i}`))

    const result = await scoreBrandKitAssets(service, many)

    expect(result.picked).toBe(MAX_ASSETS_TO_SCORE)
    expect(visionMock).toHaveBeenCalledTimes(MAX_ASSETS_TO_SCORE)
  })
})

describe('the selectors — "unscored" means text_density IS NULL for every caller', () => {
  it('the ingest-run pass', async () => {
    visionMock.mockResolvedValue('{"text_density":0.2}')
    const { service, queries } = fakeService([asset('fresh')])

    await scoreIngestRunAssets(service, 'run-1')

    expect(queries.find((q) => q.method === 'is')?.args).toEqual(['text_density', null])
    expect(queries.find((q) => q.method === 'limit')?.args).toEqual([MAX_ASSETS_TO_SCORE])
    // ENG-788 — a picture inside a reference set is never picked: left-embed the items, keep null.
    expect(String(queries.find((q) => q.method === 'select')?.args[0])).toContain('brand_kit_reference_set_items!left(asset_id)')
    expect(queries.filter((q) => q.method === 'is').map((q) => q.args)).toContainEqual(['brand_kit_reference_set_items', null])
  })

  it('the background pass — oldest first, fresh scrapes and recent failures left alone, spend tagged', async () => {
    visionMock.mockResolvedValue('{"text_density":0.2}')
    const { service, queries, updates } = fakeService([asset('old')])
    const now = new Date('2026-09-17T04:00:00.000Z')

    const result = await scoreUnscoredBrandAssets(service, now)

    expect(queries.slice(0, 9).map((q) => q.method)).toEqual(['select', 'eq', 'is', 'is', 'not', 'lt', 'or', 'order', 'limit'])
    expect(queries.find((q) => q.method === 'is')?.args).toEqual(['text_density', null])
    // ENG-788 — set members are left alone by the backlog pass too.
    expect(queries.filter((q) => q.method === 'is').map((q) => q.args)).toContainEqual(['brand_kit_reference_set_items', null])
    // Scraped and uploaded alike — an unscored upload can be chosen as Cover just the same. The only
    // picture left out is a style round's painted slide: its preview, never a brand picture (ENG-2416).
    expect(queries.filter((q) => q.method === 'not').map((q) => q.args)).toEqual([['storage_path', 'like', '%/style-sets/%']])
    expect(queries.find((q) => q.method === 'lt')?.args).toEqual(['created_at', new Date(now.getTime() - BACKLOG_MIN_AGE_MS).toISOString()])
    expect(queries.find((q) => q.method === 'or')?.args).toEqual([
      `text_density_checked_at.is.null,text_density_checked_at.lt.${new Date(now.getTime() - BACKLOG_RETRY_AFTER_MS).toISOString()}`,
    ])
    expect(queries.find((q) => q.method === 'order')?.args).toEqual(['created_at', { ascending: true }])
    expect(visionMock).toHaveBeenCalledWith(
      expect.any(String), [{ url: 'signed:p-old' }], expect.any(String),
      expect.objectContaining({ tag: BACKLOG_SCORE_USAGE_TAG }),
    )
    expect(updates[0]?.patch).toMatchObject({ text_density: 0.2, is_usable: false })
    expect(result).toMatchObject({ picked: 1, scored: 1, switchedOff: 1 })
  })

  it('reports idle when nothing is left', async () => {
    const { service } = fakeService([])
    await expect(scoreUnscoredBrandAssets(service)).resolves.toEqual({ picked: 0, scored: 0, switchedOff: 0, rolesDropped: 0, droppedFromSelectionIn: [] })
    expect(visionMock).not.toHaveBeenCalled()
  })
})

describe('scoreUploadedBrandAsset — only an uploaded single picture, once (ENG-2173 review)', () => {
  it('asks only for an unscored, uploaded image outside any set: never a logo, a read picture or a scored one', async () => {
    visionMock.mockResolvedValue('{"text_density":0.05}')
    const { service, queries } = fakeService([asset('up')])
    await scoreUploadedBrandAsset(service, { brandKitId: 'kit-1', sha1: 'abc' })
    const filters = queries.filter((q) => q.method === 'eq' || q.method === 'is').map((q) => [q.method, ...q.args])
    expect(filters).toEqual(expect.arrayContaining([
      ['eq', 'brand_kit_id', 'kit-1'],
      ['eq', 'sha1', 'abc'],
      ['eq', 'kind', 'image'],
      ['is', 'ingest_run_id', null],
      ['is', 'text_density', null],
      ['is', 'brand_kit_reference_set_items', null],
    ]))
    expect(visionMock).toHaveBeenCalledTimes(1)
  })

  it('no matching row (a logo, a read picture, a set slide or one already scored) grades nothing', async () => {
    const { service, updates } = fakeService([])
    await scoreUploadedBrandAsset(service, { brandKitId: 'kit-1', sha1: 'abc' })
    expect(visionMock).not.toHaveBeenCalled()
    expect(updates).toEqual([])
  })
})
