import { describe, expect, it, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('@/lib/lens/approved-lens', () => ({ resolveApprovedLensVersion: vi.fn() }))

import { pointFeedCardAtFile } from '../media-bridge'

/** Records the one update and its filters; resolves to what Supabase would send back. */
function db(result: { data: unknown; error: { message: string } | null }) {
  const calls: { table?: string; payload?: unknown; filters: Array<[string, string, unknown]> } = { filters: [] }
  const chain: Record<string, unknown> = {}
  chain.update = (payload: unknown) => { calls.payload = payload; return chain }
  chain.eq = (col: string, val: unknown) => { calls.filters.push(['eq', col, val]); return chain }
  chain.neq = (col: string, val: unknown) => { calls.filters.push(['neq', col, val]); return chain }
  chain.select = async () => result
  const client = { from: (table: string) => { calls.table = table; return chain } } as unknown as SupabaseClient
  return { client, calls }
}

const REF = { generationId: 'gen-1', workspaceId: 'ws-1', fromUrl: 'https://cdn/plain.mp4', toUrl: 'https://cdn/captioned.mp4' }

describe('pointFeedCardAtFile (ENG-2200)', () => {
  it("moves only this generation's current, unpublished card that still holds the old file", async () => {
    const { client, calls } = db({ data: [{ id: 'co-1' }], error: null })
    await expect(pointFeedCardAtFile(client, REF)).resolves.toEqual({ updated: 1 })
    expect(calls.table).toBe('content_outputs')
    expect(calls.payload).toEqual({ video_url: 'https://cdn/captioned.mp4' })
    expect(calls.filters).toEqual([
      ['eq', 'client_workspace_id', 'ws-1'],
      ['eq', 'content->>source_generation_id', 'gen-1'],
      ['eq', 'is_current', true],
      ['eq', 'video_url', 'https://cdn/plain.mp4'],
      ['neq', 'review_status', 'published'],
    ])
  })

  it('reports zero when no card matched (none, already moved, or published)', async () => {
    const { client } = db({ data: [], error: null })
    await expect(pointFeedCardAtFile(client, REF)).resolves.toEqual({ updated: 0 })
  })

  it('throws the database error instead of passing it over', async () => {
    const { client } = db({ data: null, error: { message: 'permission denied' } })
    await expect(pointFeedCardAtFile(client, REF)).rejects.toThrow('permission denied')
  })
})
