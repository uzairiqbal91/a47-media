import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { keepBrandWorkspace } from '../auto-check-live'

const PUBLISHER = '11111111-1111-4111-8111-111111111111'
const ORIGINAL = '22222222-2222-4222-8222-222222222222'
const REMAKE = '33333333-3333-4333-8333-333333333333'
const BRAND = '44444444-4444-4444-8444-444444444444'

function client(original: { client_workspace_id: string | null } | null) {
  const filters: Array<[string, unknown]> = []
  const updates: unknown[] = []
  const query: Record<string, unknown> = {}
  Object.assign(query, {
    select: () => query,
    update: (payload: unknown) => { updates.push(payload); return query },
    eq: (column: string, value: unknown) => { filters.push([column, value]); return query },
    maybeSingle: async () => ({ data: original, error: null }),
    then: (resolve: (value: { error: null }) => void) => resolve({ error: null }),
  })
  return { db: { from: vi.fn(() => query) } as unknown as SupabaseClient, filters, updates }
}

describe('keepBrandWorkspace (ENG-2071)', () => {
  it("copies the original ad's brand workspace onto the remake, scoped to the same publisher", async () => {
    const { db, filters, updates } = client({ client_workspace_id: BRAND })
    await keepBrandWorkspace(db, PUBLISHER, ORIGINAL, REMAKE)
    expect(updates).toEqual([{ client_workspace_id: BRAND }])
    expect(filters).toEqual(expect.arrayContaining([['id', ORIGINAL], ['id', REMAKE], ['publisher_id', PUBLISHER]]))
  })

  it('writes nothing for a personal-brand ad', async () => {
    const { db, updates } = client({ client_workspace_id: null })
    await keepBrandWorkspace(db, PUBLISHER, ORIGINAL, REMAKE)
    expect(updates).toEqual([])
  })
})
