import { beforeEach, expect, it, vi } from 'vitest'

const steps = vi.hoisted(() => ({ bind: vi.fn(), process: vi.fn(), uncertain: vi.fn() }))
vi.mock('workflow', () => ({ getWorkflowMetadata: () => ({ workflowRunId: 'run-music-1' }) }))
vi.mock('@/lib/ai/music-workflow-steps', () => ({
  bindMusicWorkflowStep: steps.bind,
  processMusicGenerationStep: steps.process,
  markMusicIndeterminateStep: steps.uncertain,
}))
import { musicGenerationWorkflow } from './music-generation'

beforeEach(() => {
  vi.resetAllMocks()
  steps.bind.mockResolvedValue({ owned: true })
  steps.process.mockResolvedValue({ status: 'completed', generationId: 'id' })
  steps.uncertain.mockResolvedValue({ status: 'indeterminate', generationId: 'id' })
})

it('binds the durable run before processing a paid Music request', async () => {
  expect(await musicGenerationWorkflow({ generationId: 'id' })).toEqual({ status: 'completed', generationId: 'id' })
  expect(steps.bind).toHaveBeenCalledWith({ generationId: 'id', workflowRunId: 'run-music-1' })
  expect(steps.bind.mock.invocationCallOrder[0]).toBeLessThan(steps.process.mock.invocationCallOrder[0])
})

it('does not call Lyria for a duplicate workflow', async () => {
  steps.bind.mockResolvedValue({ owned: false })
  expect(await musicGenerationWorkflow({ generationId: 'id' })).toMatchObject({ status: 'duplicate' })
  expect(steps.process).not.toHaveBeenCalled()
})

it('records an uncertain outcome without replaying a crashed paid step', async () => {
  steps.process.mockRejectedValue(new Error('worker stopped after Google accepted'))
  expect(await musicGenerationWorkflow({ generationId: 'id' })).toMatchObject({ status: 'indeterminate' })
  expect(steps.process).toHaveBeenCalledTimes(1)
  expect(steps.uncertain).toHaveBeenCalledWith({ generationId: 'id', workflowRunId: 'run-music-1' })
})
