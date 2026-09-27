import { describe, expect, it } from 'vitest'

import {
  loadPipelineProgress,
  pipelineProgressLabel,
  pipelineStageFromRecords,
} from '../pipeline-progress'

/**
 * ENG-848 (C3) — the chat's progress line comes from records the pipeline run already writes.
 *
 * The first version read the effect ledger in `agent_runtime`, which `service_role` cannot read
 * (no schema grant on staging or production), so the staging click-test saw `progress: null` for a
 * whole carousel run. The fixture below is that run's REAL record trail — staging task
 * 6d699f39-ac00-42f2-ab53-0e735d1cbd87, run f49eae40-d79e-4f1c-a9cf-944777fc378d, 2026-09-26 — replayed
 * at the moments the operator was watching.
 */

const WORKSPACE = 'cb2926c0-0006-403f-b9ac-ff6903e46287'
const CONVERSATION = '04342944-c0c1-4646-bf21-a9096ee04546'
const TASK = '6d699f39-ac00-42f2-ab53-0e735d1cbd87'
const RUN = 'f49eae40-d79e-4f1c-a9cf-944777fc378d'
const TASK_CREATED = '2026-09-26T15:13:40.000Z'

type Row = Record<string, unknown> & { created_at: string }

/** Every row the run wrote, with the moment it appeared. */
function staging6d699f39(paint: { done: number; total: number } | null, variantStatus = 'rendering') {
  return {
    runs: [{
      id: RUN,
      created_at: '2026-09-26T15:14:26.482Z',
      conversation_id: CONVERSATION,
      client_workspace_id: WORKSPACE,
      // The column the loader must NOT use as a stage: it flips to completed at 15:16:41, when the
      // copy is written — 35 s before the render ended.
      status: 'completed',
      metadata: {
        language: 'en',
        agent_task_id: TASK,
        format_intent: { slides: 5, modality: 'carousel' },
      },
    }],
    artifacts: [
      { run_id: RUN, artifact_type: 'angles', created_at: '2026-09-26T15:15:20.080Z' },
      { run_id: RUN, artifact_type: 'storyboard', created_at: '2026-09-26T15:16:21.162Z' },
    ],
    content_outputs: [
      { id: '048b007d-531e-4a3b-9b45-ad32f5efca3d', run_id: RUN, created_at: '2026-09-26T15:16:41.511Z' },
    ],
    content_render_variants: [{
      id: '83715514-7123-43bc-a2eb-591876a99fa0',
      run_id: RUN,
      client_workspace_id: WORKSPACE,
      created_at: '2026-09-26T15:16:46.080Z',
      status: variantStatus,
      paint_progress: paint,
    }],
  } satisfies Record<string, Row[]>
}

/**
 * A PostgREST-shaped fake that applies the filters it is given, over rows that existed by `at`.
 * `schema()` throws, as reading `agent_runtime` does for service_role.
 */
function fakeService(tables: Record<string, Row[]>, at: string) {
  const touched: string[] = []
  const valueAt = (row: Row, column: string): unknown => {
    const json = column.match(/^(\w+)->>(\w+)$/)
    if (json) return (row[json[1]] as Record<string, unknown> | undefined)?.[json[2]]
    return row[column]
  }
  const client = {
    schema: () => { throw new Error('permission denied for schema agent_runtime') },
    from(table: string) {
      touched.push(table)
      let rows = (tables[table] ?? []).filter((row) => row.created_at <= at)
      let single = false
      const q = {
        select: () => q,
        eq: (column: string, value: unknown) => {
          rows = rows.filter((row) => valueAt(row, column) === value)
          return q
        },
        gte: (column: string, value: string) => {
          rows = rows.filter((row) => String(row[column]) >= value)
          return q
        },
        order: (column: string, options: { ascending: boolean }) => {
          rows = [...rows].sort((a, b) => String(a[column]).localeCompare(String(b[column])) * (options.ascending ? 1 : -1))
          return q
        },
        limit: (n: number) => {
          rows = rows.slice(0, n)
          return q
        },
        maybeSingle: () => {
          single = true
          return q
        },
        then: (resolve: (value: { data: unknown; error: null }) => unknown) =>
          resolve({ data: single ? rows[0] ?? null : rows, error: null }),
      }
      return q
    },
  }
  return { service: client as never, touched }
}

const input = { taskId: TASK, workspaceId: WORKSPACE, conversationId: CONVERSATION, since: TASK_CREATED }

describe('loadPipelineProgress on the real staging run (task 6d699f39)', () => {
  const at = async (time: string, paint: { done: number; total: number } | null = null, status = 'rendering') => {
    const { service } = fakeService(staging6d699f39(paint, status), time)
    return loadPipelineProgress(service, input)
  }

  it('says nothing while the turn is still researching (no run yet)', async () => {
    await expect(at('2026-09-26T15:14:00Z')).resolves.toBeNull()
  })

  it('follows the run through each stage the operator waited on', async () => {
    await expect(at('2026-09-26T15:14:40Z')).resolves.toBe('Looking for the best angle')
    await expect(at('2026-09-26T15:15:40Z')).resolves.toBe('Planning the piece')
    // 15:16 UTC — the moment the coordinator's poll returned `progress: null`.
    await expect(at('2026-09-26T15:16:30Z')).resolves.toBe('Writing the words')
    await expect(at('2026-09-26T15:16:44Z')).resolves.toBe('Getting the pictures ready')
    await expect(at('2026-09-26T15:16:50Z', null)).resolves.toBe('Painting the pictures')
    await expect(at('2026-09-26T15:17:05Z', { done: 3, total: 5 })).resolves.toBe('Painting the slides (3 of 5 done)')
    await expect(at('2026-09-26T15:17:18Z', null, 'needs_review')).resolves.toBe('Finishing up')
  })

  it('never reads the agent_runtime ledger, which service_role cannot see', async () => {
    const { service, touched } = fakeService(staging6d699f39(null), '2026-09-26T15:16:30Z')
    await expect(loadPipelineProgress(service, input)).resolves.toBe('Writing the words')
    expect(touched).toEqual(expect.arrayContaining(['runs', 'artifacts', 'content_outputs', 'content_render_variants']))
  })

  it("ignores another task's run in the same conversation", async () => {
    const tables = staging6d699f39(null)
    tables.runs[0].metadata = { ...tables.runs[0].metadata, agent_task_id: 'another-task' }
    const { service } = fakeService(tables, '2026-09-26T15:16:30Z')
    await expect(loadPipelineProgress(service, input)).resolves.toBeNull()
  })

  it('never throws: a failed read is simply no line', async () => {
    const broken = { from: () => { throw new Error('boom') } }
    await expect(loadPipelineProgress(broken as never, input)).resolves.toBeNull()
  })
})

describe('pipelineStageFromRecords', () => {
  const base = { artifactTypes: [] as string[], hasContentOutput: false, modality: 'carousel', variant: null }

  it('a text piece has nothing left but finishing once its copy exists', () => {
    expect(pipelineStageFromRecords({ ...base, modality: 'text', hasContentOutput: true, artifactTypes: ['angles', 'storyboard'] }))
      .toBe('finishing')
  })

  it('a queued variant is still painting', () => {
    expect(pipelineStageFromRecords({ ...base, variant: { status: 'queued', painted: null, total: null } })).toBe('painting')
  })
})

describe('pipelineProgressLabel', () => {
  it('shows no count until a slide is done, and clamps to the total', () => {
    expect(pipelineProgressLabel('painting', { status: 'rendering', painted: 0, total: 5 })).toBe('Painting the pictures')
    expect(pipelineProgressLabel('painting', { status: 'rendering', painted: 9, total: 5 })).toBe('Painting the slides (5 of 5 done)')
  })
})
