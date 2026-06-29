/**
 * restaleEpisode() + resetEpisodeNarration() — the episode-wide cascade shared by
 * the manual beat-sheet PATCH and the brief re-shape (POST /beats).
 *
 * restaleEpisode: marks scenes+shots stale and dequeues queued renders, returning
 * the three INDEPENDENT counts. resetEpisodeNarration: resets voiced scenes to
 * 'none'. Both THROW on any sub-update failure (so the caller returns 500 rather
 * than reporting a silent partial cascade), and are idempotent via their CAS guards.
 */
import { describe, it, expect } from 'vitest'
import { restaleEpisode, resetEpisodeNarration } from '@/lib/story-studio/restale-episode'

type Row = Record<string, unknown>
type Result = { data: Array<{ id: string }> | null; error: { message: string } | null }

// Chainable Supabase stub. Resolves each terminal `.select('id')` by (table, payload)
// so we can return distinct row-sets for the four updates and assert the CAS guards.
function makeClient(resolvers: {
  scenesStale?: Result
  shotsStale?: Result
  dequeue?: Result
  narration?: Result
}) {
  const calls: { guards: Array<{ col: string; val: unknown }>; payloads: Row[] } = { guards: [], payloads: [] }

  function builder(table: string) {
    const state: { payload?: Row } = {}
    const chain: Record<string, unknown> = {}
    const ret = () => chain
    chain.select = ret
    chain.eq = (col: string, val: unknown) => { calls.guards.push({ col, val }); return chain }
    chain.neq = (col: string, val: unknown) => { calls.guards.push({ col: `neq:${col}`, val }); return chain }
    chain.update = (p: Row) => { state.payload = p; calls.payloads.push(p); return chain }
    ;(chain as { then: unknown }).then = (res: (v: unknown) => unknown) => res(resolve())

    function resolve(): Result {
      const p = state.payload ?? {}
      if (table === 'story_scenes' && p.stale === true) return resolvers.scenesStale ?? { data: [], error: null }
      if (table === 'story_scenes' && p.narration_status === 'none') return resolvers.narration ?? { data: [], error: null }
      if (table === 'story_shots' && p.stale === true) return resolvers.shotsStale ?? { data: [], error: null }
      if (table === 'story_shots' && p.video_status === 'none') return resolvers.dequeue ?? { data: [], error: null }
      return { data: [], error: null }
    }
    return chain
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: { from: (t: string) => builder(t) } as any, calls }
}

describe('restaleEpisode', () => {
  it('returns the three independent counts (stale scenes, stale shots, dequeued)', async () => {
    const { client } = makeClient({
      scenesStale: { data: [{ id: 's1' }, { id: 's2' }], error: null },
      shotsStale: { data: [{ id: 'h1' }, { id: 'h2' }, { id: 'h3' }], error: null },
      dequeue: { data: [{ id: 'h1' }], error: null }, // a shot can be BOTH freshly-staled and dequeued
    })
    const counts = await restaleEpisode(client, 'ep-1')
    expect(counts).toEqual({ scenes: 2, shots: 3, dequeued: 1 })
  })

  it('is a clean no-op (all zeros) when nothing is downstream', async () => {
    const { client } = makeClient({})
    expect(await restaleEpisode(client, 'ep-1')).toEqual({ scenes: 0, shots: 0, dequeued: 0 })
  })

  it('guards updates with the CAS predicates (stale:false, episode scope, queued)', async () => {
    const { client, calls } = makeClient({})
    await restaleEpisode(client, 'ep-1')
    // every update is scoped to the episode and CAS-guarded so re-runs converge
    expect(calls.guards).toContainEqual({ col: 'episode_id', val: 'ep-1' })
    expect(calls.guards).toContainEqual({ col: 'stale', val: false })
    expect(calls.guards).toContainEqual({ col: 'video_status', val: 'queued' })
    expect(calls.payloads).toContainEqual({ video_status: 'none' }) // dequeue, never delete
  })

  it('throws if the scene stale update errors (so the caller can 500, not silent-partial)', async () => {
    const { client } = makeClient({ scenesStale: { data: null, error: { message: 'boom' } } })
    await expect(restaleEpisode(client, 'ep-1')).rejects.toThrow(/scenes/)
  })

  it('throws if the dequeue errors', async () => {
    const { client } = makeClient({ dequeue: { data: null, error: { message: 'boom' } } })
    await expect(restaleEpisode(client, 'ep-1')).rejects.toThrow(/dequeue/)
  })
})

describe('resetEpisodeNarration', () => {
  it('resets voiced scenes to none and returns the count, guarded by neq', async () => {
    const { client, calls } = makeClient({ narration: { data: [{ id: 's1' }, { id: 's2' }], error: null } })
    const reset = await resetEpisodeNarration(client, 'ep-1')
    expect(reset).toBe(2)
    expect(calls.payloads).toContainEqual({ narration_status: 'none' })
    // .neq('narration_status','none') keeps the count honest + idempotent
    expect(calls.guards).toContainEqual({ col: 'neq:narration_status', val: 'none' })
    expect(calls.guards).toContainEqual({ col: 'episode_id', val: 'ep-1' })
  })

  it('throws on failure', async () => {
    const { client } = makeClient({ narration: { data: null, error: { message: 'boom' } } })
    await expect(resetEpisodeNarration(client, 'ep-1')).rejects.toThrow(/resetEpisodeNarration/)
  })
})
