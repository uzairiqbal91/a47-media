import { beforeEach, describe, expect, it, vi } from 'vitest'
const steps = vi.hoisted(() => ({ bind: vi.fn(), process: vi.fn(), uncertain: vi.fn() }))
vi.mock('workflow', () => ({ getWorkflowMetadata: () => ({ workflowRunId: 'run-1' }) }))
vi.mock('@/lib/ai/audio-scene-workflow-steps', () => ({ bindAudioSceneWorkflowStep: steps.bind, processAudioSceneGenerationStep: steps.process, markAudioSceneIndeterminateStep: steps.uncertain }))
import { audioSceneGenerationWorkflow } from './audio-scene-generation'
beforeEach(() => { vi.resetAllMocks(); steps.bind.mockResolvedValue({ owned: true }); steps.process.mockResolvedValue({ status: 'completed', generationId: 'id' }); steps.uncertain.mockResolvedValue({ status: 'indeterminate', generationId: 'id' }) })
describe('Sound Scene workflow', () => {
  it('binds ownership before processing', async () => {
    expect(await audioSceneGenerationWorkflow({ generationId: 'id' })).toEqual({ status: 'completed', generationId: 'id' })
    expect(steps.bind).toHaveBeenCalledWith({ generationId: 'id', workflowRunId: 'run-1' })
    expect(steps.bind.mock.invocationCallOrder[0]).toBeLessThan(steps.process.mock.invocationCallOrder[0])
  })
  it('does not process a duplicate workflow', async () => {
    steps.bind.mockResolvedValue({ owned: false })
    expect(await audioSceneGenerationWorkflow({ generationId: 'id' })).toEqual({ status: 'duplicate', generationId: 'id' })
    expect(steps.process).not.toHaveBeenCalled()
  })
  it('marks a crash after provider acceptance indeterminate without replaying the step', async () => {
    steps.process.mockRejectedValue(new Error('worker died after acceptance'))
    expect(await audioSceneGenerationWorkflow({ generationId: 'id' })).toEqual({ status: 'indeterminate', generationId: 'id' })
    expect(steps.process).toHaveBeenCalledTimes(1)
    expect(steps.uncertain).toHaveBeenCalledWith({ generationId: 'id', workflowRunId: 'run-1' })
  })
})
