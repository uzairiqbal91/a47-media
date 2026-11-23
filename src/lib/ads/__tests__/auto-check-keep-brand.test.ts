import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const fileAdUnderBrand = vi.hoisted(() => vi.fn())
vi.mock('@/lib/ads/brand-ad-card', () => ({ fileAdUnderBrand }))
// ENG-2320: the caption copy has its own tests (auto-check-keep-caption.test.ts).
vi.mock('@/lib/social/ad-post-caption', () => ({ copyAdPostCaption: async () => false }))

import { keepBrandWorkspace } from '../auto-check-live'

const PUBLISHER = '11111111-1111-4111-8111-111111111111'
const ORIGINAL = '22222222-2222-4222-8222-222222222222'
const REMAKE = '33333333-3333-4333-8333-333333333333'
const BRAND = '44444444-4444-4444-8444-444444444444'

function client(original: { client_workspace_id: string | null } | null) {
  const filters: Array<[string, unknown]> = []
  const query: Record<string, unknown> = {}
  Object.assign(query, {
    select: () => query,
    eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
    maybeSingle: async () => ({ data: original, error: null }),
    order: async () => ({ data: [], error: null }),
  })
  return { db: { from: vi.fn(() => query) } as unknown as SupabaseClient, filters }
}

beforeEach(() => {
  fileAdUnderBrand.mockReset()
  fileAdUnderBrand.mockResolvedValue(undefined)
})

describe('keepBrandWorkspace (ENG-2071, ENG-2194)', () => {
  it("files the remake under the original ad's brand, with its own postable card", async () => {
    const { db, filters } = client({ client_workspace_id: BRAND })
    await keepBrandWorkspace(db, PUBLISHER, ORIGINAL, REMAKE)
    expect(filters).toEqual([['id', ORIGINAL], ['publisher_id', PUBLISHER], ['original_generation_id', ORIGINAL]])
    expect(fileAdUnderBrand).toHaveBeenCalledWith(db, { publisherId: PUBLISHER, generationId: REMAKE, workspaceId: BRAND })
  })

  it('writes nothing for a personal-brand ad', async () => {
    const { db } = client({ client_workspace_id: null })
    await keepBrandWorkspace(db, PUBLISHER, ORIGINAL, REMAKE)
    expect(fileAdUnderBrand).not.toHaveBeenCalled()
  })

  it('logs and carries on when the remake could not be filed', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    fileAdUnderBrand.mockRejectedValueOnce(new Error("the video is not this account's"))
    const { db } = client({ client_workspace_id: BRAND })
    await expect(keepBrandWorkspace(db, PUBLISHER, ORIGINAL, REMAKE)).resolves.toBeUndefined()
    expect(quiet).toHaveBeenCalled()
    quiet.mockRestore()
  })
})
