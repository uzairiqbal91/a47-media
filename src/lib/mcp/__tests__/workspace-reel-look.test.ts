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
    store.list.mockResolvedValueOnce([row({ id: 'row-1', origin: 'preset', description: 'preset:a47_reel', is_kit_default: true })])
    const look = await readReelLook({} as SupabaseClient, WS)
    expect(look.current).toEqual({ id: 'a47_reel', name: 'A47 News reel', house: false })
    expect(look.choices.map((c) => c.id)).toEqual(['evolving_reel', 'a47_reel'])
  })
})
