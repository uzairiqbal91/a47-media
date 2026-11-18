import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/ingest/mirror-images', () => ({
  BRAND_KIT_BUCKET: 'brand-kit-assets',
  persistAsset: vi.fn(async () => ({ id: 'asset-1', reused: false })),
}))
vi.mock('@/lib/ingest/score-brand-asset', () => ({ scoreUploadedBrandAsset: vi.fn(async () => {}) }))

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
    for (const name of ['select', 'eq', 'neq', 'update', 'insert']) {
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
  function storageClient(row: unknown, upload: { error: unknown } = { error: null }) {
    const base = client(() => ({ data: row }))
    const uploads: string[] = []
    const removed: string[][] = []
    const storage = { from: () => ({ upload: async (path: string) => { uploads.push(path); return upload }, remove: async (paths: string[]) => { removed.push(paths); return { error: null } } }) }
    return { client: Object.assign(base.client, { storage }) as SupabaseClient, uploads, removed, calls: base.calls }
  }
  const PICTURE = { workspaceId: 'ws-1', brandKitId: 'kit-1', bytes: Buffer.from('png-bytes'), mime: 'image/png', ext: 'png', sourceUrl: '' }

  it('stores the file at the content-addressed path, saves an uploaded image row, then grades it', async () => {
    const { client: c, uploads } = storageClient({ is_usable: null, text_density: 0.01 })
    const saved = await saveWorkspaceReferenceImage(c, PICTURE)
    expect(uploads[0]).toMatch(/^ws-1\/kit-1\/[0-9a-f]{40}\.png$/)
    expect(persistAsset).toHaveBeenCalledWith(c, expect.objectContaining({ kind: 'image', ingestRunId: null, clientWorkspaceId: 'ws-1', brandKitId: 'kit-1' }), expect.objectContaining({ storagePath: uploads[0] }))
    expect(scoreUploadedBrandAsset).toHaveBeenCalledWith(c, { brandKitId: 'kit-1', sha1: expect.stringMatching(/^[0-9a-f]{40}$/) })
    expect(saved).toEqual({ id: 'asset-1', reused: false, brandKitId: 'kit-1', usable: true, textDensity: 0.01 })
  })

  it('reports a dedupe hit and a photo the grader switched off', async () => {
    vi.mocked(persistAsset).mockResolvedValueOnce({ id: 'asset-1', reused: true })
    const { client: c } = storageClient({ is_usable: false, text_density: 0.4 })
    await expect(saveWorkspaceReferenceImage(c, PICTURE)).resolves.toMatchObject({ reused: true, usable: false, textDensity: 0.4 })
  })

  it('a failed upload says so; a failed row removes the stored file again', async () => {
    const failedUpload = storageClient(null, { error: { message: 'down' } })
    await expect(saveWorkspaceReferenceImage(failedUpload.client, PICTURE)).rejects.toMatchObject({ stage: 'upload' })
    vi.mocked(persistAsset).mockRejectedValueOnce(new Error('db down'))
    const failedRow = storageClient(null)
    const error = await saveWorkspaceReferenceImage(failedRow.client, PICTURE).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ReferenceImageSaveError)
    expect((error as ReferenceImageSaveError).stage).toBe('persist')
    expect(failedRow.removed).toEqual([[failedRow.uploads[0]]])
  })
})
