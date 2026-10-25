/** ENG-1639 — Settings → Usage "Open result" links only a job that left something in the Library. */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { mediaForRequests } from '../load-usage-activity'

function service(tables: Record<string, Record<string, unknown>[]>): SupabaseClient {
  const from = (name: string) => {
    const rows = tables[name] ?? []
    const query = {
      select: () => query, eq: () => query, in: () => query,
      order: () => query,
      then: (resolve: (value: { data: unknown[]; error: null }) => unknown) => resolve({ data: rows, error: null }),
    }
    return query
  }
  return { from } as unknown as SupabaseClient
}

describe('mediaForRequests (ENG-1639)', () => {
  it('links the first finished or running result, and never a failed or cancelled one', async () => {
    const { results } = await mediaForRequests(service({
      media_generation_requests: [{ id: 'r1', kind: 'image' }, { id: 'r2', kind: 'video' }, { id: 'r3', kind: 'video' }],
      ai_image_generations: [
        { id: 'img-failed', media_request_id: 'r1', status: 'failed' },
        { id: 'img-ok', media_request_id: 'r1', status: 'completed' },
      ],
      ai_video_generations: [
        { id: 'vid-cancelled', media_request_id: 'r2', status: 'cancelled' },
        { id: 'vid-running', media_request_id: 'r3', status: 'generating' },
      ],
    }), 'publisher-1', ['r1', 'r2', 'r3'])
    expect(results.get('r1')).toBe('img-ok')
    expect(results.has('r2')).toBe(false)
    expect(results.get('r3')).toBe('vid-running')
  })
})
