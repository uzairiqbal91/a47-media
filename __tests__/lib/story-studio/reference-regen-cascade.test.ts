/**
 * applyReferenceRegenCascade() — when a reference image is regenerated, the
 * shots that already consumed it must be flagged stale + have their queued
 * renders dequeued, and the count returned as `affectedShots`. Shots that never
 * keyframed the ref are left alone (no stale), and the dequeue targets ONLY the
 * staled shots (not the full linked set).
 */
import { describe, it, expect, vi } from 'vitest'
import { applyReferenceRegenCascade } from '@/lib/story-studio/reference-regen-cascade'

type Row = Record<string, unknown>

// Chainable Supabase stub that records the stale + dequeue updates so the test
// can assert which ids were dequeued. Resolves by (table, op, payload).
function makeClient(opts: {
  linked: Array<{ shot_id: string }>
  staled: Array<{ id: string }>
  dequeueError?: { message: string } | null
}) {
  const calls: { staleUpdate?: Row; dequeueUpdate?: Row; dequeueIds?: string[] } = {}

  function builder(table: string) {
    const state: { op: 'select' | 'update'; payload?: Row; inIds?: string[] } = { op: 'select' }
    const chain: Record<string, unknown> = {}
    const ret = () => chain
    for (const m of ['select', 'eq', 'neq']) chain[m] = ret
    chain.in = (_col: string, ids: string[]) => { state.inIds = ids; return chain }
    chain.update = (p: Row) => { state.op = 'update'; state.payload = p; return chain }
    ;(chain as { then: unknown }).then = (res: (v: unknown) => unknown) => res(resolve())

    function resolve() {
      if (table === 'story_shot_references') return { data: opts.linked, error: null }
      if (table === 'story_shots' && state.payload?.stale === true) {
        calls.staleUpdate = state.payload
        return { data: opts.staled, error: null }
      }
      if (table === 'story_shots' && state.payload?.video_status === 'none') {
        calls.dequeueUpdate = state.payload
        calls.dequeueIds = state.inIds
        return { data: null, error: opts.dequeueError ?? null }
      }
      return { data: null, error: null }
    }
    return chain
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { client: { from: (t: string) => builder(t) } as any, calls }
}

describe('applyReferenceRegenCascade', () => {
  it('stales consuming shots, dequeues ONLY the staled ids, returns the count', async () => {
    const { client, calls } = makeClient({
      linked: [{ shot_id: 'a' }, { shot_id: 'b' }, { shot_id: 'c' }],
      staled: [{ id: 'a' }, { id: 'b' }], // c was not keyframed → not staled
    })
    const affected = await applyReferenceRegenCascade(client, 'ref-1')
    expect(affected).toBe(2)
    expect(calls.staleUpdate).toEqual({ stale: true })
    expect(calls.dequeueUpdate).toEqual({ video_status: 'none' })
    expect(calls.dequeueIds).toEqual(['a', 'b']) // NOT the full linked set [a,b,c]
  })

  it('returns 0 and never dequeues when no shot consumes the reference', async () => {
    const { client, calls } = makeClient({ linked: [], staled: [] })
    const affected = await applyReferenceRegenCascade(client, 'ref-1')
    expect(affected).toBe(0)
    expect(calls.staleUpdate).toBeUndefined()
    expect(calls.dequeueUpdate).toBeUndefined()
  })

  it('returns 0 and never dequeues when linked shots exist but none were keyframed', async () => {
    const { client, calls } = makeClient({ linked: [{ shot_id: 'a' }], staled: [] })
    const affected = await applyReferenceRegenCascade(client, 'ref-1')
    expect(affected).toBe(0)
    expect(calls.dequeueUpdate).toBeUndefined()
  })

  it('still returns the count (and logs) when the dequeue update errors', async () => {
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { client } = makeClient({
      linked: [{ shot_id: 'a' }],
      staled: [{ id: 'a' }],
      dequeueError: { message: 'boom' },
    })
    const affected = await applyReferenceRegenCascade(client, 'ref-1')
    expect(affected).toBe(1)
    expect(errSpy).toHaveBeenCalled()
    errSpy.mockRestore()
  })
})
