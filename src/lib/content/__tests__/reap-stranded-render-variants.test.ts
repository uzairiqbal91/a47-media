/**
 * ENG-690 — a render variant a killed function never came back to is failed as `stranded` once it
 * is old enough; never retried, never overwritten if its own render settled it in between. The
 * sweep reads only `content_render_variants` — the cron it runs in must not touch `agent_tasks`
 * (ENG-427).
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { RENDER_CAROUSEL_LEASE_SECONDS } from '@/lib/agent/effects/render-carousel-lease'
import { STRANDED_VARIANT_AFTER_MS, reapStrandedRenderVariants } from '../reap-stranded-render-variants'

const NOW = new Date('2026-09-17T12:00:00.000Z')
const OLD = new Date(NOW.getTime() - STRANDED_VARIANT_AFTER_MS - 60_000).toISOString()

type Variant = { id: string; status: string; updated_at: string; render_metadata: Record<string, unknown> | null }

/** The one table the sweep touches, with the read filters and the CAS on the write like PostgREST. */
function fake(seed: { variants: Variant[]; settleBeforeWrite?: string[]; failRead?: boolean }) {
  const writes: Array<{ id: string; patch: Record<string, unknown> }> = []
  const tables: string[] = []
  const variants = seed.variants.map((v) => ({ ...v }))
  const client = {
    from: (table: string) => {
      tables.push(table)
      if (table !== 'content_render_variants') throw new Error(`unexpected table ${table}`)
      const filters = { statuses: [] as string[], cutoff: '' }
      const q = {
        select: () => q,
        in: (_c: string, statuses: string[]) => { filters.statuses = statuses; return q },
        lt: (_c: string, cutoff: string) => { filters.cutoff = cutoff; return q },
        order: () => q,
        limit: async (n: number) =>
          seed.failRead
            ? { data: null, error: { message: 'variants down' } }
            : { data: variants.filter((v) => filters.statuses.includes(v.status) && v.updated_at < filters.cutoff).slice(0, n), error: null },
        update: (patch: Record<string, unknown>) => ({
          eq: (_c: string, id: string) => ({
            in: (_s: string, statuses: string[]) => ({
              select: async () => {
                const row = variants.find((v) => v.id === id)
                // The render itself lands between the read and the write.
                if (row && seed.settleBeforeWrite?.includes(id)) row.status = 'pass'
                if (!row || !statuses.includes(row.status)) return { data: [], error: null }
                Object.assign(row, patch)
                writes.push({ id, patch })
                return { data: [{ id }], error: null }
              },
            }),
          }),
        }),
      }
      return q
    },
  } as unknown as SupabaseClient
  return { client, writes, variants, tables }
}

describe('reapStrandedRenderVariants', () => {
  it('its fence is past the longest render that can legitimately still be running — the effect lease and the manual route (ENG-729)', () => {
    // Age is the only guard, so the fence must outlast every ceiling a render can be inside; a
    // raised lease that the fence did not follow would fail live renders as stranded.
    // The cron runs every five minutes (vercel.json), so a render that finished exactly at the
    // lease can still be a tick of phase from being judged: the fence carries that margin.
    const cronTickMs = 5 * 60_000
    expect(STRANDED_VARIANT_AFTER_MS).toBeGreaterThanOrEqual(RENDER_CAROUSEL_LEASE_SECONDS * 1000 + cronTickMs)
    // A copy of `content-feed/[id]/render-carousel/route.ts`'s `maxDuration`: Next reads a segment
    // config statically, so the route cannot import a shared constant and this test cannot import
    // the route without its whole render stack. Raise both together.
    const manualRouteMaxDurationMs = 600_000
    expect(STRANDED_VARIANT_AFTER_MS).toBeGreaterThanOrEqual(manualRouteMaxDurationMs + cronTickMs)
  })

  it('fails an old rendering/queued variant as stranded, keeps its metadata, and leaves a fresh one alone', async () => {
    const { client, writes, variants, tables } = fake({
      variants: [
        { id: 'v-old', status: 'rendering', updated_at: OLD, render_metadata: { renderer: 'ai_reference', version: 3 } },
        { id: 'v-queued', status: 'queued', updated_at: OLD, render_metadata: null },
        { id: 'v-fresh', status: 'rendering', updated_at: NOW.toISOString(), render_metadata: null },
      ],
    })

    const result = await reapStrandedRenderVariants(client, { now: NOW })

    expect(result).toEqual({ checked: 2, reaped: 2, settledMeanwhile: 0, reapedIds: ['v-old', 'v-queued'] })
    expect(writes[0].patch).toMatchObject({
      status: 'failed',
      render_metadata: { renderer: 'ai_reference', version: 3, error: 'stranded', stranded_from_status: 'rendering', stranded_last_update_at: OLD },
    })
    expect(variants.find((v) => v.id === 'v-fresh')?.status).toBe('rendering')
    // ENG-427 — the reaper cron does not touch agent_tasks; neither may this sweep.
    expect(new Set(tables)).toEqual(new Set(['content_render_variants']))
  })

  it('never overwrites a variant its own render settled between the read and the write', async () => {
    const { client, variants } = fake({
      variants: [{ id: 'v-race', status: 'rendering', updated_at: OLD, render_metadata: null }],
      settleBeforeWrite: ['v-race'],
    })
    const result = await reapStrandedRenderVariants(client, { now: NOW })
    expect(result).toMatchObject({ reaped: 0, settledMeanwhile: 1 })
    expect(variants[0].status).toBe('pass')
  })

  it('reaps nothing when it cannot read the variants, and says so', async () => {
    const { client, writes } = fake({
      variants: [{ id: 'v-1', status: 'rendering', updated_at: OLD, render_metadata: null }],
      failRead: true,
    })
    const result = await reapStrandedRenderVariants(client, { now: NOW })
    expect(result).toMatchObject({ reaped: 0, error: expect.stringMatching(/variants down/) })
    expect(writes).toEqual([])
  })

  it('stops at the caller’s deadline and says it ran out of time — before the read, or mid-batch keeping what it reaped', async () => {
    const { client, writes } = fake({
      variants: [{ id: 'v-1', status: 'rendering', updated_at: OLD, render_metadata: null }],
    })
    const spent = await reapStrandedRenderVariants(client, { now: NOW, deadlineMs: Date.now() - 1 })
    expect(spent).toMatchObject({ checked: 0, reaped: 0, outOfTime: true })
    expect(writes).toEqual([])

    // The deadline arrives after the first write: that one stays reaped, the second waits.
    const two = fake({
      variants: [
        { id: 'v-a', status: 'rendering', updated_at: OLD, render_metadata: null },
        { id: 'v-b', status: 'rendering', updated_at: OLD, render_metadata: null },
      ],
    })
    const originalNow = Date.now
    let ticks = 0
    Date.now = () => originalNow() + (ticks++ >= 2 ? 10_000 : 0) // pre-read, v-a: on time; v-b: late
    try {
      const partial = await reapStrandedRenderVariants(two.client, { now: NOW, deadlineMs: originalNow() + 5_000 })
      expect(partial).toMatchObject({ checked: 2, reaped: 1, reapedIds: ['v-a'], outOfTime: true })
      expect(two.writes.map((w) => w.id)).toEqual(['v-a'])
    } finally {
      Date.now = originalNow
    }
  })

  it('is a no-op with nothing stranded', async () => {
    const { client } = fake({ variants: [] })
    await expect(reapStrandedRenderVariants(client, { now: NOW })).resolves.toEqual({ checked: 0, reaped: 0, settledMeanwhile: 0, reapedIds: [] })
  })
})
