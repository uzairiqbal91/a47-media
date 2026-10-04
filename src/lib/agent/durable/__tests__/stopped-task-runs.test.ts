/**
 * ENG-1022 — a stopped task's pipeline run is closed right away, by the same rule the stale-run sweep
 * uses: `completed` when it produced a piece, `failed` otherwise, never over a status the real path
 * already wrote.
 */
import { describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

import { closeRunsOfStoppedTask, closeStrandedRun } from '../stopped-task-runs'

const TASK_ID = '10000000-0000-4000-8000-000000000001'
const OTHER_TASK_ID = '10000000-0000-4000-8000-000000000002'

type Run = { id: string; status: string; agentTaskId: string | null; outputs: number }

/**
 * A `runs` + `content_outputs` double. Every filter it does not model THROWS: postgrest-js appends a
 * column string verbatim, so a typo'd jsonb path matches no row in production and every close would
 * silently become a no-op — a double that shrugs at it would report that as a pass.
 */
function fakeClient(runs: Run[], opts: { countError?: boolean } = {}) {
  const writes: Array<{ id: string; status: string }> = []
  const client = {
    from(table: string) {
      if (table === 'content_outputs') {
        return {
          select: () => ({
            eq: async (column: string, value: string) => {
              if (column !== 'run_id') throw new Error(`unmodelled content_outputs filter ${column}`)
              if (opts.countError) return { count: null, error: { message: 'boom' } }
              return { count: runs.find((r) => r.id === value)?.outputs ?? 0, error: null }
            },
          }),
        }
      }
      if (table !== 'runs') throw new Error(`unmodelled table ${table}`)
      return {
        select: () => {
          const filters: Record<string, string> = {}
          const query = {
            eq(column: string, value: string) {
              if (column !== 'status' && column !== 'metadata->>agent_task_id') {
                throw new Error(`unmodelled runs filter ${column}`)
              }
              filters[column] = value
              return query
            },
            then(resolve: (value: unknown) => void) {
              resolve({
                data: runs
                  .filter((r) => !filters.status || r.status === filters.status)
                  .filter((r) => !('metadata->>agent_task_id' in filters) || r.agentTaskId === filters['metadata->>agent_task_id'])
                  .map((r) => ({ id: r.id })),
                error: null,
              })
            },
          }
          return query
        },
        update: (patch: { status: string }) => ({
          eq: (idColumn: string, id: string) => ({
            eq: async (statusColumn: string, expected: string) => {
              if (idColumn !== 'id' || statusColumn !== 'status') throw new Error('unmodelled update filter')
              const run = runs.find((r) => r.id === id)
              if (run && run.status === expected) {
                run.status = patch.status
                writes.push({ id, status: patch.status })
              }
              return { error: null }
            },
          }),
        }),
      }
    },
  }
  return { client: client as unknown as SupabaseClient, writes }
}

describe('closeStrandedRun (ENG-1022)', () => {
  it('completes a run that already produced a piece', async () => {
    const { client, writes } = fakeClient([{ id: 'r1', status: 'generating', agentTaskId: TASK_ID, outputs: 1 }])
    await expect(closeStrandedRun(client, 'r1')).resolves.toBe('completed')
    expect(writes).toEqual([{ id: 'r1', status: 'completed' }])
  })

  it('fails a run that produced nothing', async () => {
    const { client, writes } = fakeClient([{ id: 'r1', status: 'generating', agentTaskId: TASK_ID, outputs: 0 }])
    await expect(closeStrandedRun(client, 'r1')).resolves.toBe('failed')
    expect(writes).toEqual([{ id: 'r1', status: 'failed' }])
  })

  it('writes nothing when it cannot tell whether a piece exists', async () => {
    const { client, writes } = fakeClient([{ id: 'r1', status: 'generating', agentTaskId: TASK_ID, outputs: 1 }], { countError: true })
    await expect(closeStrandedRun(client, 'r1')).resolves.toBeNull()
    expect(writes).toEqual([])
  })

  it('never overwrites a status the real path already wrote', async () => {
    const { client, writes } = fakeClient([{ id: 'r1', status: 'completed', agentTaskId: TASK_ID, outputs: 0 }])
    await closeStrandedRun(client, 'r1')
    expect(writes).toEqual([])
  })
})

describe('closeRunsOfStoppedTask (ENG-1022)', () => {
  it("closes only the stopped task's in-flight runs", async () => {
    const runs: Run[] = [
      { id: 'mine', status: 'generating', agentTaskId: TASK_ID, outputs: 0 },
      { id: 'mine-done', status: 'completed', agentTaskId: TASK_ID, outputs: 1 },
      { id: 'other', status: 'generating', agentTaskId: OTHER_TASK_ID, outputs: 0 },
      { id: 'automation', status: 'generating', agentTaskId: null, outputs: 0 },
    ]
    const { client, writes } = fakeClient(runs)

    await expect(closeRunsOfStoppedTask(client, TASK_ID)).resolves.toBe(1)
    expect(writes).toEqual([{ id: 'mine', status: 'failed' }])
    expect(runs.find((r) => r.id === 'other')?.status).toBe('generating')
    expect(runs.find((r) => r.id === 'automation')?.status).toBe('generating')
  })
})
