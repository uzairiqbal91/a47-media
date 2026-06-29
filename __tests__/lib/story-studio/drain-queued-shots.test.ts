/**
 * Tests for `drainStoryShots` (src/lib/story-studio/drain-queued-shots.ts) —
 * the server-side render-drain cron the review flagged as untested (testing P1).
 * Focuses on the review-fix behaviours:
 *  - HEAL pass: a shot stuck `rendering` with a NULL generation link, old
 *    enough to be a real orphan, is recovered (reset to `failed`) when no gen
 *    row exists for it — the case pass (1) RECONCILE can never see.
 *  - RECONCILE pass: a finished generation flips its shot to `completed`.
 */
import { describe, it, expect, vi } from 'vitest'

vi.mock('@/lib/story-studio/submit-shot-render', () => ({ submitShotRender: vi.fn(async () => ({ status: 202, body: {} })) }))

import { drainStoryShots } from '@/lib/story-studio/drain-queued-shots'

type Row = Record<string, unknown>
type Filter = { method: string; args: unknown[] }

// A chainable mock that records each call's filters, then resolves a select via
// a caller-supplied resolver keyed on the table + recorded filters.
function makeClient(opts: {
  resolveSelect: (table: string, filters: Filter[]) => Row[]
  onUpdate?: (table: string, payload: Row, filters: Filter[]) => Row | null
}) {
  const updates: Array<{ table: string; payload: Row; filters: Filter[] }> = []

  function builder(table: string) {
    const filters: Filter[] = []
    let op: 'select' | 'update' = 'select'
    let payload: Row = {}
    const chain: Record<string, unknown> = {}
    const rec = (method: string) => (...args: unknown[]) => { filters.push({ method, args }); return chain }
    for (const m of ['select', 'eq', 'in', 'not', 'is', 'lt', 'order', 'limit', 'neq']) chain[m] = rec(m)
    chain.update = (p: Row) => { op = 'update'; payload = p; return chain }
    chain.maybeSingle = async () => {
      if (op === 'update') {
        const data = opts.onUpdate?.(table, payload, filters) ?? { id: 'ok' }
        updates.push({ table, payload, filters })
        return { data, error: null }
      }
      const rows = opts.resolveSelect(table, filters)
      return { data: rows[0] ?? null, error: null }
    }
    chain.single = chain.maybeSingle
    ;(chain as { then: unknown }).then = (res: (v: unknown) => unknown) =>
      res({ data: opts.resolveSelect(table, filters), error: null, count: 0 })
    return chain
  }

  return { client: { from: (t: string) => builder(t) }, updates }
}

// helper: does the recorded chain contain an eq/is filter matching col[/val]?
function has(filters: Filter[], method: string, col: string, val?: unknown) {
  return filters.some(f => f.method === method && f.args[0] === col && (val === undefined || f.args[1] === val))
}

describe('drainStoryShots — HEAL orphaned renders', () => {
  it('resets a long-stuck rendering shot with NO gen row to failed', async () => {
    const { client, updates } = makeClient({
      resolveSelect: (table, filters) => {
        if (table === 'story_shots' && has(filters, 'is', 'video_generation_id')) {
          // pass 4 HEAL select: rendering + null gen + old
          return [{ id: 'orphan1' }]
        }
        // ai_video_generations lookup by story_shot_id → no gen exists
        if (table === 'ai_video_generations') return []
        return [] // passes 1/2/3 empty
      },
    })

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await drainStoryShots(client as any)
    expect(result.healed).toBe(1)
    const failWrite = updates.find(u => u.table === 'story_shots' && u.payload.video_status === 'failed')
    expect(failWrite).toBeTruthy()
    expect(String(failWrite!.payload.error_message)).toMatch(/interrupted/i)
    // CAS-guarded on (rendering, null gen)
    expect(has(failWrite!.filters, 'eq', 'video_status', 'rendering')).toBe(true)
    expect(has(failWrite!.filters, 'is', 'video_generation_id')).toBe(true)
  })
})

describe('drainStoryShots — RECONCILE finished renders', () => {
  it('flips a rendering shot to completed when its gen finished', async () => {
    const { client, updates } = makeClient({
      resolveSelect: (table, filters) => {
        // pass 1 RECONCILE: rendering + non-null gen
        if (table === 'story_shots' && has(filters, 'not', 'video_generation_id')) {
          return [{ id: 'sh1', video_status: 'rendering', video_generation_id: 'g1' }]
        }
        if (table === 'ai_video_generations') {
          return [{ id: 'g1', status: 'completed', video_url: 'https://cdn/v.mp4', storage_path: 'u1/v.mp4' }]
        }
        return []
      },
    })

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await drainStoryShots(client as any)
    expect(result.reconciled).toBe(1)
    const done = updates.find(u => u.table === 'story_shots' && u.payload.video_status === 'completed')
    expect(done).toBeTruthy()
    expect(done!.payload.video_url).toBe('https://cdn/v.mp4')
    expect(has(done!.filters, 'eq', 'video_status', 'rendering')).toBe(true) // CAS guard
  })

  it('heals a shot stuck FAILED whose linked gen actually completed (409-race)', async () => {
    const { client, updates } = makeClient({
      resolveSelect: (table, filters) => {
        if (table === 'story_shots' && has(filters, 'not', 'video_generation_id')) {
          return [{ id: 'sh1', video_status: 'failed', video_generation_id: 'g1' }]
        }
        if (table === 'ai_video_generations') {
          return [{ id: 'g1', status: 'completed', video_url: 'https://cdn/v.mp4', storage_path: 'u1/v.mp4' }]
        }
        return []
      },
    })

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const result = await drainStoryShots(client as any)
    expect(result.reconciled).toBe(1)
    const done = updates.find(u => u.table === 'story_shots' && u.payload.video_status === 'completed')
    expect(done).toBeTruthy()
    expect(done!.payload.video_url).toBe('https://cdn/v.mp4')
    expect(has(done!.filters, 'eq', 'video_status', 'failed')).toBe(true) // CAS on the read (failed) status
  })
})
