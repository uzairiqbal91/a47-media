import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/ingest/mirror-images', () => ({
  BRAND_KIT_BUCKET: 'brand-kit-assets',
  persistAsset: vi.fn(async () => ({ id: 'asset-1', reused: false })),
}))
vi.mock('@/lib/ingest/score-brand-asset', () => ({ scoreUploadedBrandAsset: vi.fn(async () => {}) }))
vi.mock('@/lib/brand/style-round-touch', () => ({ claimDedupedStylePicture: vi.fn(async () => true) }))

import { persistAsset } from '@/lib/ingest/mirror-images'
import {
  catalogFontForFamily,
  ensureWorkspaceBrandKitId,
  mergeWorkspaceColorOverrides,
  ReferenceImageSaveError,
  saveWorkspaceLogo,
  saveWorkspaceReferenceImage,
} from '../workspace-look'
import { scoreUploadedBrandAsset } from '@/lib/ingest/score-brand-asset'
import { claimDedupedStylePicture } from '@/lib/brand/style-round-touch'

type Answer = { data?: unknown; error?: { message: string; code?: string } | null }

/**
 * A chain that records every call. `answer(table, ops)` decides what each finished query returns, from
 * the table and the operations it was built with.
 */
function client(answer: (table: string, ops: Array<[string, ...unknown[]]>) => Answer = () => ({ data: null })) {
  const calls: Array<[string, ...unknown[]]> = []
  const from = (table: string) => {
    const ops: Array<[string, ...unknown[]]> = []
    calls.push(['from', table])
    const q: Record<string, unknown> = {}
    for (const name of ['select', 'eq', 'neq', 'update', 'insert', 'limit']) {
      q[name] = (...args: unknown[]) => { calls.push([name, ...args]); ops.push([name, ...args]); return q }
    }
    const done = async () => ({ error: null, ...answer(table, ops) })
    q.maybeSingle = done
    q.single = done
    q.then = (resolve: (v: unknown) => void, reject: (e: unknown) => void) => done().then(resolve, reject)
    return q
  }
  return { client: { from } as unknown as SupabaseClient, calls }
}

const updatesOf = (calls: Array<[string, ...unknown[]]>) => calls.filter(([name]) => name === 'update').map(([, payload]) => payload)

beforeEach(() => vi.mocked(persistAsset).mockResolvedValue({ id: 'asset-1', reused: false }))

describe('workspace look writes (ENG-2131)', () => {
  it('colours merge into the saved overrides, keeping the roles not named', async () => {
    const { client: c, calls } = client(() => ({ data: { color_overrides: { background: '#FFFFFF', accent: '#111111' } } }))
    const merged = await mergeWorkspaceColorOverrides(c, 'kit-1', { accent: '#0B6E4F', text: '#222222' })
    expect(merged).toEqual({ background: '#ffffff', accent: '#0b6e4f', text: '#222222' })
    expect(calls).toContainEqual(['update', expect.objectContaining({ color_overrides: merged })])
  })

  it('a bad colour throws before anything is written', async () => {
    const { client: c, calls } = client(() => ({ data: { color_overrides: {} } }))
    await expect(mergeWorkspaceColorOverrides(c, 'kit-1', { accent: 'green' })).rejects.toThrow('Invalid hex')
    expect(updatesOf(calls)).toEqual([])
  })

  it('a font family resolves to an upright face before an italic one, then the closest weight', async () => {
    const { client: c, calls } = client(() => ({ data: [
      { id: 'inter-800-italic', family_name: 'Inter', font_weight: 800, font_style: 'italic' },
      { id: 'inter-400', family_name: 'Inter', font_weight: 400, font_style: 'normal' },
      { id: 'inter-700', family_name: 'Inter', font_weight: 700, font_style: null },
    ] }))
    await expect(catalogFontForFamily(c, 'Inter', 800)).resolves.toEqual({ id: 'inter-700', family: 'Inter' })
    expect(calls).toContainEqual(['eq', 'family_key', 'inter'])
    expect(calls).toContainEqual(['eq', 'status', 'active'])
    await expect(catalogFontForFamily(client(() => ({ data: [] })).client, 'Nope Sans', 500)).resolves.toBeNull()
  })

  it('a new logo is saved and switched on first; only then are the others switched off', async () => {
    const { client: c, calls } = client()
    await saveWorkspaceLogo(c, { workspaceId: 'ws-1', brandKitId: 'kit-1', asset: { storagePath: 'ws-1/kit-1/a.png', sha1: 'a', sourceUrl: 'https://x.example/a.png' } })
    expect(persistAsset).toHaveBeenCalledWith(c, expect.objectContaining({ brandKitId: 'kit-1', clientWorkspaceId: 'ws-1', kind: 'logo', ingestRunId: null }), expect.objectContaining({ storagePath: 'ws-1/kit-1/a.png' }))
    expect(updatesOf(calls)).toEqual([{ kind: 'logo', is_usable: true }, { is_usable: false }])
    expect(calls).toContainEqual(['neq', 'id', 'asset-1'])
  })

  it('a failed switch-on leaves the old logo alone; a failed switch-off puts the new one back as it was', async () => {
    const promoteFails = client((_t, ops) => (ops.some(([n, p]) => n === 'update' && (p as { is_usable?: boolean }).is_usable === true) ? { error: { message: 'down' } } : {}))
    await expect(saveWorkspaceLogo(promoteFails.client, { workspaceId: 'ws-1', brandKitId: 'kit-1', asset: { storagePath: 'p', sha1: 'a', sourceUrl: '' } })).rejects.toThrow('could not be switched on')
    expect(updatesOf(promoteFails.calls)).toEqual([{ kind: 'logo', is_usable: true }])

    // The same picture was stored before as the logo in use: undoing must not switch it off.
    vi.mocked(persistAsset).mockResolvedValue({ id: 'asset-1', reused: true })
    const retireFails = client((_t, ops) => {
      if (ops.some(([n]) => n === 'neq')) return { error: { message: 'down' } }
      if (ops.some(([n]) => n === 'select')) return { data: { kind: 'logo', is_usable: true } }
      return {}
    })
    await expect(saveWorkspaceLogo(retireFails.client, { workspaceId: 'ws-1', brandKitId: 'kit-1', asset: { storagePath: 'p', sha1: 'a', sourceUrl: '' } })).rejects.toThrow('previous logo could not be switched off')
    expect(updatesOf(retireFails.calls)).toEqual([{ kind: 'logo', is_usable: true }, { is_usable: false }, { kind: 'logo', is_usable: true }])
  })

  it('a kit made for the workspace but never linked is reused and linked, not made twice', async () => {
    const { client: c, calls } = client((table, ops) => (table === 'brand_kits' && ops[0]?.[0] === 'select' ? { data: { id: 'kit-orphan' } } : {}))
    await expect(ensureWorkspaceBrandKitId(c, 'ws-1', null)).resolves.toBe('kit-orphan')
    expect(calls.some(([name]) => name === 'insert')).toBe(false)
    expect(calls).toContainEqual(['update', { brand_kit_id: 'kit-orphan' }])
  })

  it('losing the race to make the kit re-reads and uses the winner\'s', async () => {
    let reads = 0
    const { client: c } = client((table, ops) => {
      if (table !== 'brand_kits') return {}
      if (ops[0]?.[0] === 'insert') return { error: { message: 'duplicate', code: '23505' } }
      reads += 1
      return { data: reads === 1 ? null : { id: 'kit-winner' } }
    })
    await expect(ensureWorkspaceBrandKitId(c, 'ws-1', null)).resolves.toBe('kit-winner')
  })

  it('a linked kit is used as it is', async () => {
    const { client: c, calls } = client()
    await expect(ensureWorkspaceBrandKitId(c, 'ws-1', 'kit-1')).resolves.toBe('kit-1')
    expect(calls).toEqual([])
  })
})

describe('saveWorkspaceReferenceImage (ENG-2173, one brand photo as on the Brand screen)', () => {
  type Rows = { existing?: Record<string, unknown> | null; afterInsert?: Record<string, unknown> | null; set?: { set_id: string; name: string } | null; run?: string | null; graded?: Record<string, unknown>; fileUsers?: number; moved?: boolean }
  /** The kit's rows as the save reads them, and the storage calls it makes. */
  function kit(rows: Rows = {}, upload: { error: unknown } = { error: null }) {
    let sha1Reads = 0
    const base = client((table, ops) => {
      const has = (name: string, column?: string) => ops.some(([n, c]) => n === name && (column === undefined || c === column))
      if (table === 'brand_kit_assets' && has('update')) return { data: rows.moved === false ? [] : [{ id: 'old-1' }] }
      if (table === 'brand_kit_assets' && has('eq', 'sha1')) {
        sha1Reads += 1
        return { data: sha1Reads === 1 ? rows.existing ?? null : ('afterInsert' in rows ? rows.afterInsert : rows.existing) ?? null }
      }
      if (table === 'brand_kit_assets' && has('eq', 'storage_path')) return { count: rows.fileUsers ?? 0 } as Answer
      if (table === 'brand_kit_assets') return { data: rows.graded ?? { is_usable: null, text_density: 0.01 } }
      if (table === 'brand_kit_reference_set_items') return { data: rows.set ? { set_id: rows.set.set_id } : null }
      if (table === 'brand_kit_reference_sets') return { data: rows.set ? { name: rows.set.name } : null }
      if (table === 'brand_kit_ingest_runs') return { data: rows.run ? { source_type: rows.run } : null }
      return {}
    })
    const uploads: string[] = []
    const removed: string[][] = []
    const storage = { from: () => ({ upload: async (path: string) => { uploads.push(path); return upload }, remove: async (paths: string[]) => { removed.push(paths); return { error: null } } }) }
    return { client: Object.assign(base.client, { storage }) as SupabaseClient, uploads, removed }
  }
  const PICTURE = { workspaceId: 'ws-1', brandKitId: 'kit-1', bytes: Buffer.from('png-bytes'), mime: 'image/png', ext: 'png', sourceUrl: '' }
  const UPLOADED = { id: 'old-1', kind: 'image', ingest_run_id: null, is_usable: true, text_density: 0.02 }

  beforeEach(() => { vi.mocked(scoreUploadedBrandAsset).mockClear(); vi.mocked(persistAsset).mockClear() })

  it('a new picture: stored at the content-addressed path, saved as an uploaded image row, graded once', async () => {
    const { client: c, uploads } = kit()
    const saved = await saveWorkspaceReferenceImage(c, PICTURE)
    expect(uploads[0]).toMatch(/^ws-1\/kit-1\/[0-9a-f]{40}\.png$/)
    expect(persistAsset).toHaveBeenCalledWith(c, expect.objectContaining({ kind: 'image', ingestRunId: null, clientWorkspaceId: 'ws-1', brandKitId: 'kit-1' }), expect.objectContaining({ storagePath: uploads[0] }))
    expect(scoreUploadedBrandAsset).toHaveBeenCalledTimes(1)
    expect(saved).toEqual({ id: 'asset-1', reused: false, placement: { kind: 'brand_photo' }, brandKitId: 'kit-1', usable: true, textDensity: 0.01 })
  })

  it('the same photo added again: no upload, no new row, no grading, and it says where it is', async () => {
    const { client: c, uploads } = kit({ existing: UPLOADED })
    const saved = await saveWorkspaceReferenceImage(c, PICTURE)
    expect(uploads).toEqual([])
    expect(persistAsset).not.toHaveBeenCalled()
    expect(scoreUploadedBrandAsset).not.toHaveBeenCalled()
    expect(saved).toMatchObject({ id: 'old-1', reused: true, placement: { kind: 'brand_photo' }, usable: true, textDensity: 0.02 })
  })

  it('an uploaded photo the grader never scored is graded now; nothing else ever is', async () => {
    await saveWorkspaceReferenceImage(kit({ existing: { ...UPLOADED, text_density: null } }).client, PICTURE)
    expect(scoreUploadedBrandAsset).toHaveBeenCalledTimes(1)
    vi.mocked(scoreUploadedBrandAsset).mockClear()
    const others: Array<[Rows, Record<string, unknown>]> = [
      [{ existing: { ...UPLOADED, kind: 'logo', text_density: null } }, { kind: 'logo' }],
      [{ existing: { ...UPLOADED, ingest_run_id: 'run-1', text_density: null }, run: 'website' }, { kind: 'read', source: 'website' }],
      [{ existing: { ...UPLOADED, text_density: null }, set: { set_id: 'set-1', name: 'Red Signal' } }, { kind: 'set', setName: 'Red Signal' }],
    ]
    for (const [rows, placement] of others) {
      const { client: c, uploads } = kit(rows)
      await expect(saveWorkspaceReferenceImage(c, PICTURE)).resolves.toMatchObject({ reused: true, placement })
      expect(uploads).toEqual([])
    }
    expect(scoreUploadedBrandAsset).not.toHaveBeenCalled()
    expect(persistAsset).not.toHaveBeenCalled()
  })

  it('a failed upload says so; a failed row removes the stored file only when no row uses it', async () => {
    await expect(saveWorkspaceReferenceImage(kit({}, { error: { message: 'down' } }).client, PICTURE)).rejects.toMatchObject({ stage: 'upload' })

    vi.mocked(persistAsset).mockRejectedValueOnce(new Error('db down'))
    const unused = kit()
    const error = await saveWorkspaceReferenceImage(unused.client, PICTURE).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ReferenceImageSaveError)
    expect((error as ReferenceImageSaveError).stage).toBe('persist')
    expect(unused.removed).toEqual([[unused.uploads[0]]])

    // A row of the same bytes appeared meanwhile: its file is never removed.
    vi.mocked(persistAsset).mockRejectedValueOnce(new Error('db down'))
    const used = kit({ fileUsers: 1 })
    await expect(saveWorkspaceReferenceImage(used.client, PICTURE)).rejects.toMatchObject({ stage: 'persist' })
    expect(used.removed).toEqual([])
  })

  describe('the bytes of a style round\'s unused painted slide (ENG-2419)', () => {
    const PAINTED = { ...UPLOADED, text_density: null, storage_path: 'ws-1/kit-1/style-sets/round-1/B/v1/0.png' }

    it('the photo gets its own file and takes the row over, so the 30-day cleanup can never remove it', async () => {
      vi.mocked(claimDedupedStylePicture).mockClear()
      const { client: c, uploads } = kit({ existing: PAINTED })
      const saved = await saveWorkspaceReferenceImage(c, PICTURE)
      expect(claimDedupedStylePicture).toHaveBeenCalledWith(c, { id: 'old-1', storagePath: PAINTED.storage_path })
      expect(uploads).toEqual([expect.stringMatching(/^ws-1\/kit-1\/[0-9a-f]{40}\.png$/)])
      expect(persistAsset).not.toHaveBeenCalled()
      expect(scoreUploadedBrandAsset).toHaveBeenCalledTimes(1)
      expect(saved).toMatchObject({ id: 'old-1', reused: false, placement: { kind: 'brand_photo' } })
    })

    it('moves the row only from where it was, and dates it now', async () => {
      const base = kit({ existing: PAINTED })
      const updates: unknown[] = []
      const from = (base.client as unknown as { from: (t: string) => Record<string, (...a: unknown[]) => unknown> }).from
      ;(base.client as unknown as { from: unknown }).from = (table: string) => {
        const q = from(table)
        const update = q.update
        q.update = (payload: unknown) => { updates.push(payload); return update(payload) }
        return q
      }
      await saveWorkspaceReferenceImage(base.client, PICTURE)
      expect(updates).toEqual([{ storage_path: base.uploads[0], created_at: expect.any(String) }])
    })

    it('a saved set\'s slide stays the set\'s: no upload, no move', async () => {
      const { client: c, uploads } = kit({ existing: PAINTED, set: { set_id: 'set-1', name: 'Red Signal' } })
      await expect(saveWorkspaceReferenceImage(c, PICTURE)).resolves.toMatchObject({ reused: true, placement: { kind: 'set', setName: 'Red Signal' } })
      expect(uploads).toEqual([])
    })

    it('a slide removed meanwhile: the photo is saved as a new one', async () => {
      vi.mocked(claimDedupedStylePicture).mockResolvedValueOnce(false)
      const { client: c } = kit({ existing: PAINTED, afterInsert: null })
      // Read again after the claim: gone.
      const saved = await saveWorkspaceReferenceImage(c, PICTURE)
      expect(persistAsset).toHaveBeenCalledTimes(1)
      expect(saved).toMatchObject({ id: 'asset-1', reused: false })
    })

    it('a row moved by someone else first: the file stored here goes unless a row uses it', async () => {
      const { client: c, uploads, removed } = kit({ existing: PAINTED, moved: false, afterInsert: { ...UPLOADED, storage_path: 'ws-1/kit-1/abc.png' } })
      const saved = await saveWorkspaceReferenceImage(c, PICTURE)
      expect(removed).toEqual([[uploads[0]]])
      expect(saved).toMatchObject({ id: 'old-1', reused: true, placement: { kind: 'brand_photo' } })
    })
  })

  it('an existing row of these bytes means no upload at all, so a later failure can never delete its file', async () => {
    const { client: c, uploads, removed } = kit({ existing: { ...UPLOADED, kind: 'logo' } })
    await saveWorkspaceReferenceImage(c, PICTURE)
    expect(uploads).toEqual([])
    expect(removed).toEqual([])
  })
})
