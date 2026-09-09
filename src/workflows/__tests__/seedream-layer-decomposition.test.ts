import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  bind: vi.fn(),
  process: vi.fn(),
  release: vi.fn(),
  sleep: vi.fn(),
}))

vi.mock('workflow', () => ({
  getWorkflowMetadata: vi.fn(() => ({ workflowRunId: 'run-1' })),
  sleep: mocks.sleep,
}))
vi.mock('@/lib/ai/seedream-layer-workflow-steps', () => ({
  bindSeedreamLayerWorkflowStep: mocks.bind,
  processSeedreamLayerJobStep: mocks.process,
  releaseSeedreamLayerWorkflowStep: mocks.release,
}))

import { seedreamLayerDecompositionWorkflow } from '../seedream-layer-decomposition'

const decompositionId = '11111111-1111-4111-8111-111111111111'

describe('Seedream layer decomposition workflow', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.bind.mockResolvedValue({ won: true, originEnv: 'development', providerConcurrency: 1 })
    mocks.release.mockResolvedValue(true)
    mocks.sleep.mockResolvedValue(undefined)
  })

  it('waits only for provider capacity and resumes persistence until ready', async () => {
    mocks.process
      .mockResolvedValueOnce({ claimed: false, id: decompositionId, status: 'queued' })
      .mockResolvedValueOnce({ claimed: true, id: decompositionId, status: 'persistence_incomplete' })
      .mockResolvedValueOnce({ claimed: true, id: decompositionId, status: 'ready' })

    await expect(seedreamLayerDecompositionWorkflow({ decompositionId }))
      .resolves.toEqual({ decompositionId, status: 'ready' })
    expect(mocks.sleep).toHaveBeenCalledTimes(1)
    expect(mocks.process).toHaveBeenCalledTimes(3)
    expect(mocks.release).not.toHaveBeenCalled()
  })

  it('exits without processing when another workflow owns the exact job', async () => {
    mocks.bind.mockResolvedValue({ won: false, originEnv: 'development', providerConcurrency: 1 })
    await expect(seedreamLayerDecompositionWorkflow({ decompositionId }))
      .resolves.toEqual({ decompositionId, status: 'duplicate_start' })
    expect(mocks.process).not.toHaveBeenCalled()
  })

  it('releases only a safe database binding when infrastructure fails', async () => {
    mocks.process.mockRejectedValue(new Error('workflow transport unavailable'))
    await expect(seedreamLayerDecompositionWorkflow({ decompositionId }))
      .resolves.toEqual({ decompositionId, status: 'deferred' })
    expect(mocks.release).toHaveBeenCalledWith({
      decompositionId, workflowRunId: 'run-1', originEnv: 'development',
    })
  })
})
