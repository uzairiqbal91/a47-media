/**
 * @vitest-environment node
 */
import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const store = vi.hoisted(() => ({ resolve: vi.fn(), list: vi.fn() }))
vi.mock('@/lib/clip-reel/video-kit-store', async (orig) => ({
  ...(await orig<typeof import('@/lib/clip-reel/video-kit-store')>()),
  resolveVideoKit: store.resolve,
  listVideoKits: store.list,
}))

import { readReelLook } from '../workspace-brand'

/** The one row read for the current default's look id. */
const styleRow = (row: Record<string, unknown> | null) => ({
  from: () => {
    const q: Record<string, unknown> = {}
    Object.assign(q, { select: () => q, eq: () => q, maybeSingle: async () => ({ data: row, error: null }) })
    return q
  },
}) as unknown as SupabaseClient

const WS = '22222222-2222-4222-8222-222222222222'
const row = (over: Record<string, unknown>) => ({ id: 'r', format: 'reel', status: 'confirmed', origin: 'learned', is_kit_default: false, description: null, name: 'Look', ...over })

describe('reel look read (ENG-2187)', () => {
  it('no saved default: the house look, and the ready-made reel looks plus the brand\'s saved reel looks', async () => {
    store.resolve.mockResolvedValueOnce({ ref: 'preset:evolving_reel', styleId: null, name: 'Evolving AI reel' })
    store.list.mockResolvedValueOnce([
      row({ id: 'saved-1', name: 'Kitchen reel' }),
      row({ id: 'draft', status: 'ready' }),
      row({ id: 'carousel', format: 'carousel' }),
    ])
    const look = await readReelLook({} as SupabaseClient, WS)
    expect(look.current).toEqual({ id: 'evolving_reel', name: 'Evolving AI reel', house: true })
    expect(look.choices.map((c) => c.id)).toEqual(['evolving_reel', 'a47_reel', 'saved-1'])
  })

  it('a ready-made look the brand picked is named by its look id, not its saved row', async () => {
    store.resolve.mockResolvedValueOnce({ ref: 'row-1', styleId: 'row-1', name: 'A47 News reel' })
    // Not in the listed rows (the list is capped): the current look is read on its own.
    store.list.mockResolvedValueOnce([])
    const look = await readReelLook(styleRow({ origin: 'preset', description: 'preset:a47_reel' }), WS)
    expect(look.current).toEqual({ id: 'a47_reel', name: 'A47 News reel', house: false })
    expect(look.choices.map((c) => c.id)).toEqual(['evolving_reel', 'a47_reel'])
  })

  it('a saved default the resolver cannot use is reported as the house look it falls back to', async () => {
    store.resolve.mockResolvedValueOnce({ ref: 'preset:evolving_reel', styleId: null, name: 'Evolving AI reel' })
    store.list.mockResolvedValueOnce([row({ id: 'broken', is_kit_default: true })])
    const look = await readReelLook({} as SupabaseClient, WS)
    expect(look.current).toEqual({ id: 'evolving_reel', name: 'Evolving AI reel', house: true })
  })
})
