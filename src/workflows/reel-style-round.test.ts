import { beforeEach, expect, it, vi } from 'vitest'

const steps = vi.hoisted(() => ({ read: vi.fn(), plan: vi.fn(), render: vi.fn(), finish: vi.fn(), stop: vi.fn() }))
vi.mock('@/lib/brand/reel-style-round-steps', () => ({
  readReelExamplesStep: steps.read,
  planReelLooksStep: steps.plan,
  renderReelLookStep: steps.render,
  finishReelRoundStep: steps.finish,
  stopReelRoundStep: steps.stop,
}))
import { reelStyleRoundWorkflow } from './reel-style-round'

const input = { generationId: 'g1', workspaceId: 'w1', actorUserId: 'u1' }

beforeEach(() => {
  vi.resetAllMocks()
  steps.read.mockResolvedValue({ continue: true })
  steps.plan.mockResolvedValue({ ok: true })
  steps.render.mockResolvedValue(undefined)
})

it('renders the three looks one at a time, never two at once (ENG-1741, ENG-1855)', async () => {
  let running = 0
  let most = 0
  steps.render.mockImplementation(async () => {
    running += 1
    most = Math.max(most, running)
    await new Promise((resolve) => setTimeout(resolve, 5))
    running -= 1
  })
  expect(await reelStyleRoundWorkflow(input)).toEqual({ generationId: 'g1', status: 'done' })
  expect(steps.render.mock.calls.map(([job]) => job.letter)).toEqual(['A', 'B', 'C'])
  expect(most).toBe(1)
  expect(steps.finish).toHaveBeenCalledTimes(1)
  expect(steps.stop).not.toHaveBeenCalled()
})

it('keeps rendering the other looks after one fails, then stops the round', async () => {
  steps.render.mockImplementation(async ({ letter }: { letter: string }) => {
    if (letter === 'B') throw new Error('Step exceeded max retries')
  })
  expect(await reelStyleRoundWorkflow(input)).toEqual({ generationId: 'g1', status: 'done' })
  expect(steps.render).toHaveBeenCalledTimes(3)
  expect(steps.finish).not.toHaveBeenCalled()
  expect(steps.stop).toHaveBeenCalledTimes(1)
})
