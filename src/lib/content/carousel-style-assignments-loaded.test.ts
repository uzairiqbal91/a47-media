import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadSelectedStyleReferences, resolveCarouselStyleProfile } from '@/lib/content/carousel-style-profile'

// ENG-2238 — an operator's "this picture is the closing slide" must land on that picture even when another picture
// in the set fails to load: positions count the pictures that loaded.
const A = '11111111-1111-4111-8111-111111111111'
const B = '22222222-2222-4222-8222-222222222222'
const C = '33333333-3333-4333-8333-333333333333'
const D = '44444444-4444-4444-8444-444444444444'

function clientWith(rows: Array<{ id: string; storage_path: string | null }>, unsignable: string[] = []) {
  return {
    from: () => ({ select: () => ({ in: async () => ({ data: rows, error: null }) }) }),
    storage: {
      from: () => ({
        createSignedUrls: async (paths: string[]) => ({
          data: paths.map((path) => ({ path, signedUrl: unsignable.includes(path) ? null : `https://signed.test/${path}` })),
          error: null,
        }),
      }),
    },
  } as unknown as SupabaseClient
}

describe('ENG-2238 — style references keep their asset ids', () => {
  it('a signed row without its path names no picture', async () => {
    const client = {
      from: () => ({ select: () => ({ in: async () => ({ data: [{ id: A, storage_path: 'ws/a.jpg' }], error: null }) }) }),
      storage: { from: () => ({ createSignedUrls: async () => ({ data: [{ path: null, signedUrl: 'https://signed.test/x' }], error: null }) }) },
    } as unknown as SupabaseClient
    expect(await loadSelectedStyleReferences([A], client)).toEqual([])
  })

  it('matches a full answer by order when storage spells the paths differently', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const client = {
      from: () => ({ select: () => ({ in: async () => ({ data: [{ id: A, storage_path: '/ws/a.jpg' }, { id: C, storage_path: '/ws/c.jpg' }], error: null }) }) }),
      storage: { from: () => ({ createSignedUrls: async (paths: string[]) => ({ data: paths.map((path) => ({ path: path.slice(1), signedUrl: `https://signed.test${path}` })), error: null }) }) },
    } as unknown as SupabaseClient
    expect(await loadSelectedStyleReferences([A, C], client)).toEqual([
      { id: A, url: 'https://signed.test/ws/a.jpg' },
      { id: C, url: 'https://signed.test/ws/c.jpg' },
    ])
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('leaves out a picture with no file or no signed link, and keeps each loaded picture paired with its id', async () => {
    const client = clientWith(
      [
        { id: A, storage_path: 'ws/a.jpg' },
        { id: B, storage_path: null },
        { id: C, storage_path: 'ws/c.jpg' },
        { id: D, storage_path: 'ws/d.jpg' },
      ],
      ['ws/c.jpg'],
    )
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    expect(await loadSelectedStyleReferences([A, B, C, D], client)).toEqual([
      { id: A, url: 'https://signed.test/ws/a.jpg' },
      { id: D, url: 'https://signed.test/ws/d.jpg' },
    ])
    // A picture that failed to sign is not a misspelled path.
    expect(warn).not.toHaveBeenCalled()
    warn.mockRestore()
  })
})

describe('ENG-2238 — assignments land on the right picture when one fails to load', () => {
  const savedKey = process.env.OPENROUTER_API_KEY
  beforeEach(() => {
    delete process.env.OPENROUTER_API_KEY
    vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  })
  afterEach(() => {
    if (savedKey === undefined) delete process.env.OPENROUTER_API_KEY
    else process.env.OPENROUTER_API_KEY = savedKey
    vi.restoreAllMocks()
  })

  const resolve = (assignments: Array<{ asset_id: string; slide_class: string }>) =>
    resolveCarouselStyleProfile(
      {
        visualIdentity: {
          style_reference_kind: 'reference_set',
          style_reference_asset_ids: [A, B, C, D],
          style_reference_assignments: assignments,
        },
      } as never,
      // The 2nd picture's file is gone: 3 of 4 load.
      clientWith([
        { id: A, storage_path: 'ws/a.jpg' },
        { id: C, storage_path: 'ws/c.jpg' },
        { id: D, storage_path: 'ws/d.jpg' },
      ]),
    )

  it('the 4th picture marked "closing" is the 3rd loaded picture, and it is the closing slide', async () => {
    const profile = await resolve([{ asset_id: D, slide_class: 'closing' }])
    expect(profile.referenceSequence).toHaveLength(3)
    expect(profile.referenceSequence.find((entry) => entry.position === 3)?.slideClass).toBe('closing')
    // Each position names the picture that loaded there; the selection is kept as it was.
    expect(profile.referencePositionAssetIds).toEqual([A, C, D])
    expect(profile.referenceAssetIds).toEqual([A, B, C, D])
  })

  it('an assignment for the picture that failed lands on no other picture', async () => {
    const profile = await resolve([{ asset_id: B, slide_class: 'closing' }, { asset_id: C, slide_class: 'cover' }])
    const byPosition = new Map(profile.referenceSequence.map((entry) => [entry.position, entry.slideClass]))
    // C is the 2nd loaded picture; B's "closing" is not moved onto it (or onto D).
    expect(byPosition.get(2)).toBe('cover')
    expect([...byPosition.values()]).not.toContain('closing')
  })
})
