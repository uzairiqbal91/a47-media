import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ start: vi.fn() }))
vi.mock('workflow/api', () => ({ start: mocks.start }))

import { enqueueWorkflow, enqueueWorkflowRun } from './enqueue'

describe('bounded workflow enqueue contracts', () => {
  beforeEach(() => vi.clearAllMocks())

  it('exposes the workflow run identity to callers that need database binding', async () => {
    mocks.start.mockResolvedValue({ runId: 'run-1' })
    const workflow = vi.fn(async (_input: { id: string }) => undefined)
    await expect(enqueueWorkflowRun(workflow, { id: 'job-1' }, {
      label: '[test]', context: { id: 'job-1' },
    })).resolves.toEqual({ started: true, runId: 'run-1' })
  })

  it('preserves the existing started-only contract for every older caller', async () => {
    mocks.start.mockResolvedValue({ runId: 'run-2' })
    const workflow = vi.fn(async (_input: { id: string }) => undefined)
    await expect(enqueueWorkflow(workflow, { id: 'job-2' }, {
      label: '[test]', context: { id: 'job-2' },
    })).resolves.toEqual({ started: true })
  })
})
