import { describe, expect, it, vi } from 'vitest'

import {
  currentPipelineStage,
  loadPipelineProgress,
  pipelineProgressLabel,
} from '../pipeline-progress'

/** ENG-848 (C3) — the chat's progress line comes from ledger + render records, never a model. */

const PLAN = [
  'prepare',
  'generate-angles',
  'select-angle',
  'build-storyboard',
  'generate-content',
  'run-compliance',
  'render-carousel',
  'synthesize-audio',
  'finalize',
]

describe('currentPipelineStage', () => {
  it('is the operation the ledger holds as claimed', () => {
    expect(currentPipelineStage(PLAN, [
      { operationKey: 'prepare', state: 'succeeded' },
      { operationKey: 'generate-angles', state: 'succeeded' },
      { operationKey: 'select-angle', state: 'succeeded' },
      { operationKey: 'build-storyboard', state: 'claimed' },
    ])).toBe('build-storyboard')
  })

  it('between two stages, is the one after the last that finished', () => {
    expect(currentPipelineStage(PLAN, [
      { operationKey: 'prepare', state: 'succeeded' },
      { operationKey: 'generate-angles', state: 'succeeded' },
    ])).toBe('select-angle')
  })

  it('says nothing about a pipeline whose stage failed', () => {
    expect(currentPipelineStage(PLAN, [
      { operationKey: 'prepare', state: 'succeeded' },
      { operationKey: 'generate-angles', state: 'failed' },
    ])).toBeNull()
  })

  it('before anything has a row, is the first stage', () => {
    expect(currentPipelineStage(PLAN, [])).toBe('prepare')
  })

  it('after the last stage finished, knows nothing more', () => {
    expect(currentPipelineStage(PLAN, PLAN.map((operationKey) => ({ operationKey, state: 'succeeded' }))))
      .toBeNull()
  })
})

describe('pipelineProgressLabel', () => {
  it('names each stage in plain words', () => {
    expect(pipelineProgressLabel('build-storyboard', null)).toBe('Planning the piece')
    expect(pipelineProgressLabel('generate-content', null)).toBe('Writing the words')
    expect(pipelineProgressLabel('render-carousel', null)).toBe('Getting the pictures ready')
  })

  it('counts painted slides while the render is live', () => {
    expect(pipelineProgressLabel('render-carousel', { status: 'rendering', painted: 3, total: 5 }))
      .toBe('Painting the slides (3 of 5 done)')
    expect(pipelineProgressLabel('render-carousel', { status: 'rendering', painted: null, total: null }))
      .toBe('Painting the pictures')
    expect(pipelineProgressLabel('render-carousel', { status: 'rendering', painted: 0, total: 5 }))
      .toBe('Painting the pictures')
  })

  it('says finishing once the render variant has settled', () => {
    expect(pipelineProgressLabel('render-carousel', { status: 'needs_review', painted: null, total: null }))
      .toBe('Finishing up')
  })

  it('says nothing for an unknown stage', () => {
    expect(pipelineProgressLabel(null, null)).toBeNull()
    expect(pipelineProgressLabel('not-a-stage', null)).toBeNull()
  })
})

type Result = { data: unknown; error: unknown }

function fakeService(results: { effect: Result; operations: Result; variant?: Result }) {
  const calls: Array<{ table: string; filters: Array<[string, unknown]> }> = []
  const builder = (table: string, result: Result, terminal: 'maybeSingle' | 'await') => {
    const call = { table, filters: [] as Array<[string, unknown]> }
    calls.push(call)
    const q: Record<string, unknown> = {}
    for (const method of ['select', 'order', 'limit', 'in']) q[method] = vi.fn(() => q)
    q.eq = vi.fn((column: string, value: unknown) => {
      call.filters.push([column, value])
      return q
    })
    if (terminal === 'maybeSingle') q.maybeSingle = vi.fn(async () => result)
    else q.then = (resolve: (value: Result) => unknown) => resolve(result)
    return q
  }
  const runtime = {
    from: vi.fn((table: string) => table === 'effects'
      ? builder(table, results.effect, 'maybeSingle')
      : builder(table, results.operations, 'await')),
  }
  const service = {
    schema: vi.fn(() => runtime),
    from: vi.fn((table: string) => builder(table, results.variant ?? { data: null, error: null }, 'maybeSingle')),
  }
  return { service: service as never, calls }
}

describe('loadPipelineProgress', () => {
  const input = { taskId: 'task-1', workspaceId: 'ws-1' }

  it('reads the claimed stage from the ledger, scoped to the task and workspace', async () => {
    const { service, calls } = fakeService({
      effect: { data: { id: 'effect-1', operation_plan: PLAN }, error: null },
      operations: {
        data: [
          { operation_key: 'prepare', state: 'succeeded', content_output_id: null },
          { operation_key: 'generate-angles', state: 'claimed', content_output_id: null },
        ],
        error: null,
      },
    })
    await expect(loadPipelineProgress(service, input)).resolves.toBe('Looking for the best angle')
    expect(calls[0].filters).toEqual(expect.arrayContaining([
      ['task_id', 'task-1'],
      ['workspace_id', 'ws-1'],
      ['tool_name', 'generate_full_pipeline'],
    ]))
  })

  it('reads the painted count from the render variant during the render stage', async () => {
    const { service, calls } = fakeService({
      effect: { data: { id: 'effect-1', operation_plan: PLAN }, error: null },
      operations: {
        data: [
          { operation_key: 'generate-content', state: 'succeeded', content_output_id: 'co-1' },
          { operation_key: 'render-carousel', state: 'claimed', content_output_id: null },
        ],
        error: null,
      },
      variant: { data: { status: 'rendering', paint_progress: { done: 3, total: 5 } }, error: null },
    })
    await expect(loadPipelineProgress(service, input)).resolves.toBe('Painting the slides (3 of 5 done)')
    const variantCall = calls.find((call) => call.table === 'content_render_variants')
    expect(variantCall?.filters).toEqual(expect.arrayContaining([
      ['content_output_id', 'co-1'],
      ['client_workspace_id', 'ws-1'],
    ]))
  })

  it('says nothing when no pipeline is running', async () => {
    const { service } = fakeService({
      effect: { data: null, error: null },
      operations: { data: [], error: null },
    })
    await expect(loadPipelineProgress(service, input)).resolves.toBeNull()
  })

  it('never throws: a failed read is simply no line', async () => {
    const service = { schema: vi.fn(() => { throw new Error('schema not exposed') }) }
    await expect(loadPipelineProgress(service as never, input)).resolves.toBeNull()
    const { service: erroring } = fakeService({
      effect: { data: null, error: { message: 'permission denied' } },
      operations: { data: [], error: null },
    })
    await expect(loadPipelineProgress(erroring, input)).resolves.toBeNull()
  })
})
