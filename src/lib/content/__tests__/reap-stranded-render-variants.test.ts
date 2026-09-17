/**
 * ENG-690 — a render variant a killed function never came back to is failed as `stranded`, once
 * it is old enough and nothing can still be executing on it; never retried, never overwritten if
 * its own render settled it in between.
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { STRANDED_VARIANT_AFTER_MS, reapStrandedRenderVariants } from '../reap-stranded-render-variants'

const NOW = new Date('2026-09-17T12:00:00.000Z')
const OLD = new Date(NOW.getTime() - STRANDED_VARIANT_AFTER_MS - 60_000).toISOString()

type Variant = { id: string; run_id: string | null; status: string; updated_at: string; render_metadata: Record<string, unknown> | null }
type Run = { id: string; agent_task_id?: string }
type Task = { id: string; status: string }

/**
 * The three tables the sweep touches. The variant read honours the status/age/not-in-runs
 * filters and the CAS on the write, like PostgREST would.
 */
function fake(seed: { variants: Variant[]; runs?: Run[]; tasks?: Task[]; settleBeforeWrite?: string[]; failTasks?: boolean }) {
  const writes: Array<{ id: string; patch: Record<string, unknown> }> = []
  const variants = seed.variants.map((v) => ({ ...v }))
  const reads: { excludedRuns: string[] | null } = { excludedRuns: null }
  const client = {
    from: (table: string) => {
      if (table === 'content_render_variants') {
        const filters = { statuses: [] as string[], cutoff: '', excluded: [] as string[], onlyRuns: null as string[] | null, counting: false }
        const matching = () => variants.filter((v) =>
          filters.statuses.includes(v.status)
          && v.updated_at < filters.cutoff
          && !(v.run_id && filters.excluded.includes(v.run_id))
          && (filters.onlyRuns === null || (v.run_id !== null && filters.onlyRuns.includes(v.run_id))),
        )
        const q = {
          select: (_cols?: string, opts?: { count?: string; head?: boolean }) => { filters.counting = Boolean(opts?.head); return q },
          in: (col: string, values: string[]) => {
            if (col === 'status') filters.statuses = values
            else if (col === 'run_id') filters.onlyRuns = values
            return q
          },
          lt: (_c: string, cutoff: string) => { filters.cutoff = cutoff; return q },
          not: (_c: string, _op: string, list: string) => { filters.excluded = list.slice(1, -1).split(',').filter(Boolean); return q },
          order: () => q,
          limit: async (n: number) => {
            reads.excludedRuns = filters.excluded
            return { data: matching().slice(0, n), error: null }
          },
          // The held-back COUNT: `select(..., { count: 'exact', head: true })` awaited directly.
          then: (resolve: (v: unknown) => unknown) => resolve({ count: matching().length, error: null }),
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
      }
      if (table === 'agent_tasks') {
        return {
          select: () => ({
            in: async (_c: string, statuses: string[]) =>
              seed.failTasks
                ? { data: null, error: { message: 'tasks down' } }
                : { data: (seed.tasks ?? []).filter((t) => statuses.includes(t.status)).map((t) => ({ id: t.id })), error: null },
          }),
        }
      }
      if (table === 'runs') {
        return {
          select: () => ({
            in: async (_c: string, taskIds: string[]) => ({
              data: (seed.runs ?? []).filter((r) => r.agent_task_id && taskIds.includes(r.agent_task_id)).map((r) => ({ id: r.id })),
              error: null,
            }),
          }),
        }
      }
      throw new Error(`unexpected table ${table}`)
    },
  } as unknown as SupabaseClient
  return { client, writes, variants, reads }
}

describe('reapStrandedRenderVariants', () => {
  it('fails an old rendering/queued variant as stranded, keeps its metadata, and leaves a fresh one alone', async () => {
    const { client, writes, variants } = fake({
      variants: [
        { id: 'v-old', run_id: 'run-1', status: 'rendering', updated_at: OLD, render_metadata: { renderer: 'ai_reference', version: 3 } },
        { id: 'v-queued', run_id: 'run-2', status: 'queued', updated_at: OLD, render_metadata: null },
        { id: 'v-fresh', run_id: 'run-1', status: 'rendering', updated_at: NOW.toISOString(), render_metadata: null },
      ],
    })

    const result = await reapStrandedRenderVariants(client, { now: NOW })

    expect(result).toEqual({ checked: 2, reaped: 2, heldBack: 0, settledMeanwhile: 0, reapedIds: ['v-old', 'v-queued'] })
    expect(writes[0].patch).toMatchObject({
      status: 'failed',
      render_metadata: { renderer: 'ai_reference', version: 3, error: 'stranded', stranded_from_status: 'rendering', stranded_last_update_at: OLD },
    })
    expect(variants.find((v) => v.id === 'v-fresh')?.status).toBe('rendering')
  })

  it('keeps a variant out of the window while its run’s agent task is EXECUTING — and only then', async () => {
    const { client, writes, reads } = fake({
      variants: [
        { id: 'v-running', run_id: 'run-running', status: 'rendering', updated_at: OLD, render_metadata: null },
        { id: 'v-dispatching', run_id: 'run-dispatching', status: 'rendering', updated_at: OLD, render_metadata: null },
        // Human-owned or idle states cannot be executing the render: reaped like any other.
        { id: 'v-reconcile', run_id: 'run-reconcile', status: 'rendering', updated_at: OLD, render_metadata: null },
        { id: 'v-waiting', run_id: 'run-waiting', status: 'rendering', updated_at: OLD, render_metadata: null },
        { id: 'v-done', run_id: 'run-done', status: 'rendering', updated_at: OLD, render_metadata: null },
      ],
      runs: [
        { id: 'run-running', agent_task_id: 't-running' },
        { id: 'run-dispatching', agent_task_id: 't-dispatching' },
        { id: 'run-reconcile', agent_task_id: 't-reconcile' },
        { id: 'run-waiting', agent_task_id: 't-waiting' },
        { id: 'run-done', agent_task_id: 't-done' },
      ],
      tasks: [
        { id: 't-running', status: 'running' },
        { id: 't-dispatching', status: 'dispatching' },
        { id: 't-reconcile', status: 'needs_reconciliation' },
        { id: 't-waiting', status: 'waiting' },
        { id: 't-done', status: 'completed' },
      ],
    })

    const result = await reapStrandedRenderVariants(client, { now: NOW })

    // The executing runs were excluded in the READ, so they cannot crowd the window.
    expect(reads.excludedRuns?.sort()).toEqual(['run-dispatching', 'run-running'])
    expect(result).toMatchObject({ checked: 3, reaped: 3, heldBack: 2 })
    expect(writes.map((w) => w.id).sort()).toEqual(['v-done', 'v-reconcile', 'v-waiting'])
  })

  it('never overwrites a variant its own render settled between the read and the write', async () => {
    const { client, variants } = fake({
      variants: [{ id: 'v-race', run_id: 'run-1', status: 'rendering', updated_at: OLD, render_metadata: null }],
      settleBeforeWrite: ['v-race'],
    })
    const result = await reapStrandedRenderVariants(client, { now: NOW })
    expect(result).toMatchObject({ reaped: 0, settledMeanwhile: 1 })
    expect(variants[0].status).toBe('pass')
  })

  it('reaps nothing when it cannot read the executing tasks — it cannot tell what is still held', async () => {
    const { client, writes } = fake({
      variants: [{ id: 'v-1', run_id: 'run-1', status: 'rendering', updated_at: OLD, render_metadata: null }],
      failTasks: true,
    })
    const result = await reapStrandedRenderVariants(client, { now: NOW })
    expect(result).toMatchObject({ reaped: 0, error: expect.stringMatching(/tasks down/) })
    expect(writes).toEqual([])
  })

  it('stops at the caller’s deadline, keeps what it reaped, and says it ran out of time', async () => {
    const { client, writes } = fake({
      variants: [
        { id: 'v-1', run_id: 'run-1', status: 'rendering', updated_at: OLD, render_metadata: null },
        { id: 'v-2', run_id: 'run-2', status: 'rendering', updated_at: OLD, render_metadata: null },
      ],
    })
    // A deadline already in the past: nothing is even read.
    const spent = await reapStrandedRenderVariants(client, { now: NOW, deadlineMs: Date.now() - 1 })
    expect(spent).toMatchObject({ checked: 0, reaped: 0, outOfTime: true })
    expect(writes).toEqual([])
  })

  it('is a no-op with nothing stranded', async () => {
    const { client } = fake({ variants: [] })
    await expect(reapStrandedRenderVariants(client, { now: NOW })).resolves.toEqual({ checked: 0, reaped: 0, heldBack: 0, settledMeanwhile: 0, reapedIds: [] })
  })
})
