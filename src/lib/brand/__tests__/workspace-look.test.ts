import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/ingest/mirror-images', () => ({ persistAsset: vi.fn(async () => ({ id: 'asset-1', reused: true })) }))

import { persistAsset } from '@/lib/ingest/mirror-images'
import { catalogFontForFamily, mergeWorkspaceColorOverrides, saveWorkspaceLogo } from '../workspace-look'

/** A chain that records every call and answers reads with `data`. */
function client(data: unknown) {
  const calls: Array<[string, ...unknown[]]> = []
  const q: Record<string, unknown> = {}
  for (const name of ['select', 'eq', 'update', 'insert']) {
    q[name] = (...args: unknown[]) => { calls.push([name, ...args]); return q }
  }
  q.maybeSingle = async () => ({ data, error: null })
  q.then = (resolve: (v: unknown) => void) => resolve({ data, error: null })
  return { client: { from: (table: string) => { calls.push(['from', table]); return q } } as unknown as SupabaseClient, calls }
}

describe('workspace look writes (ENG-2131)', () => {
  it('colours merge into the saved overrides, keeping the roles not named', async () => {
    const { client: c, calls } = client({ color_overrides: { background: '#FFFFFF', accent: '#111111' } })
    const merged = await mergeWorkspaceColorOverrides(c, 'kit-1', { accent: '#0B6E4F', text: '#222222' })
    expect(merged).toEqual({ background: '#ffffff', accent: '#0b6e4f', text: '#222222' })
    expect(calls).toContainEqual(['update', expect.objectContaining({ color_overrides: merged })])
    expect(calls).toContainEqual(['eq', 'id', 'kit-1'])
  })

  it('a bad colour throws before anything is written', async () => {
    const { client: c, calls } = client({ color_overrides: {} })
    await expect(mergeWorkspaceColorOverrides(c, 'kit-1', { accent: 'green' })).rejects.toThrow('Invalid hex')
    expect(calls.some(([name]) => name === 'update')).toBe(false)
  })

  it('a font family resolves to its active catalogue face closest to the role weight', async () => {
    const { client: c, calls } = client([
      { id: 'inter-400', family_name: 'Inter', font_weight: 400 },
      { id: 'inter-700', family_name: 'Inter', font_weight: 700 },
    ])
    await expect(catalogFontForFamily(c, 'Inter', 800)).resolves.toEqual({ id: 'inter-700', family: 'Inter' })
    expect(calls).toContainEqual(['eq', 'family_key', 'inter'])
    expect(calls).toContainEqual(['eq', 'status', 'active'])
    await expect(catalogFontForFamily(client([]).client, 'Nope Sans', 500)).resolves.toBeNull()
  })

  it('a new logo switches the previous one off, then is stored and promoted to the logo', async () => {
    const { client: c, calls } = client(null)
    await saveWorkspaceLogo(c, { workspaceId: 'ws-1', brandKitId: 'kit-1', asset: { storagePath: 'ws-1/kit-1/a.png', sha1: 'a', sourceUrl: 'https://x.example/a.png' } })
    const updates = calls.filter(([name]) => name === 'update').map(([, payload]) => payload)
    expect(updates).toEqual([{ is_usable: false }, { kind: 'logo', is_usable: true }])
    expect(persistAsset).toHaveBeenCalledWith(c, expect.objectContaining({ brandKitId: 'kit-1', clientWorkspaceId: 'ws-1', kind: 'logo', ingestRunId: null }), expect.objectContaining({ storagePath: 'ws-1/kit-1/a.png' }))
    expect(calls).toContainEqual(['eq', 'id', 'asset-1'])
  })
})
