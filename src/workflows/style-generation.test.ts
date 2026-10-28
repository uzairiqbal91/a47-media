import { beforeEach, expect, it, vi } from 'vitest'

const steps = vi.hoisted(() => ({
  read: vi.fn(),
  mark: vi.fn(),
  expire: vi.fn(),
  prepare: vi.fn(),
  paint: vi.fn(),
  unknown: vi.fn(),
  finish: vi.fn(),
  stop: vi.fn(),
  createHook: vi.fn(),
}))
vi.mock('@/lib/brand/style-generation-steps', () => ({
  readRoundStep: steps.read,
  markAwaitingStep: steps.mark,
  expireReadingStep: steps.expire,
  prepareSetsStep: steps.prepare,
  paintSetStep: steps.paint,
  paintUnknownStep: steps.unknown,
  finishRoundStep: steps.finish,
  stopRoundStep: steps.stop,
}))
vi.mock('workflow', () => ({ createHook: steps.createHook, sleep: () => new Promise(() => {}) }))
import { styleGenerationWorkflow } from './style-generation'

const input = { generationId: 'g1', workspaceId: 'w1', actorUserId: 'u1' }

beforeEach(() => {
  vi.resetAllMocks()
  steps.prepare.mockResolvedValue({ ok: true })
  steps.paint.mockResolvedValue(undefined)
  steps.createHook.mockReturnValue(Object.assign(Promise.resolve({ outcome: 'approved' }), { getConflict: async () => null }))
})

it('paints straight after a reading that approved itself, with no stop for it (ENG-1766)', async () => {
  steps.read.mockResolvedValue({ continue: true, skipReading: true })
  expect(await styleGenerationWorkflow(input)).toEqual({ generationId: 'g1', status: 'done' })
  expect(steps.createHook).not.toHaveBeenCalled()
  expect(steps.mark).not.toHaveBeenCalled()
  expect(steps.paint).toHaveBeenCalledTimes(5)
  expect(steps.finish).toHaveBeenCalledTimes(1)
})

it('otherwise stops on the reading and paints once it is approved', async () => {
  steps.read.mockResolvedValue({ continue: true })
  expect(await styleGenerationWorkflow(input)).toEqual({ generationId: 'g1', status: 'done' })
  expect(steps.createHook).toHaveBeenCalledTimes(1)
  expect(steps.mark).toHaveBeenCalledTimes(1)
  expect(steps.prepare.mock.invocationCallOrder[0]).toBeGreaterThan(steps.mark.mock.invocationCallOrder[0]!)
  expect(steps.paint).toHaveBeenCalledTimes(5)
})
