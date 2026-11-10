import { beforeEach, expect, it, vi } from 'vitest'

const steps = vi.hoisted(() => ({ learn: vi.fn(), fail: vi.fn() }))
vi.mock('@/lib/clip-reel/learn-reel-look-steps', () => ({ learnReelLookStep: steps.learn, failReelLearningStep: steps.fail }))
import { learnReelLookWorkflow } from './learn-reel-look'

const input = { styleId: 's1', workspaceId: 'w1', actorUserId: 'u1' }

beforeEach(() => {
  vi.resetAllMocks()
})

it('learns the look in one step and reports how it ended (ENG-2018)', async () => {
  steps.learn.mockResolvedValue('ready')
  expect(await learnReelLookWorkflow(input)).toEqual({ styleId: 's1', status: 'ready' })
  expect(steps.learn).toHaveBeenCalledWith(input)
  expect(steps.fail).not.toHaveBeenCalled()
})

it('never leaves the style "Learning…" when the step runs out of retries', async () => {
  steps.learn.mockRejectedValue(new Error('Step exceeded max retries'))
  expect(await learnReelLookWorkflow(input)).toEqual({ styleId: 's1', status: 'failed' })
  expect(steps.fail).toHaveBeenCalledWith(input)
})
