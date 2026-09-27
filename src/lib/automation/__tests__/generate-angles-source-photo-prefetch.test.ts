/**
 * ENG-848 (A1) — the angles step resolves a carousel's source photos beside the angles call, once,
 * and a failed angles call does not wait for them.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  generateAnglesForRun: vi.fn(),
  prefetch: vi.fn(),
}))

vi.mock('@/lib/automation/pipeline', async (original) => ({
  ...(await original<typeof import('@/lib/automation/pipeline')>()),
  generateAnglesForRun: (...args: unknown[]) => mocks.generateAnglesForRun(...args),
}))
vi.mock('@/lib/content/source-photo-prefetch', () => ({
  prefetchCarouselSourcePhotosForRun: (...args: unknown[]) => mocks.prefetch(...args),
}))

import { createDefaultContentPipelineOperations } from '@/lib/automation/orchestrator'

const client = {} as SupabaseClient

beforeEach(() => {
  mocks.generateAnglesForRun.mockReset()
  mocks.prefetch.mockReset()
})

describe('generateAngles — source photos prefetched beside the angles (ENG-848 A1)', () => {
  it('starts the prefetch before the angles call answers, once, and waits for it before the step settles', async () => {
    let releaseAngles!: () => void
    mocks.generateAnglesForRun.mockImplementation(() => new Promise((resolve) => {
      releaseAngles = () => resolve({ data: { angle_menu: [{}, {}] } })
    }))
    let prefetchSettled = false
    mocks.prefetch.mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5))
      prefetchSettled = true
      return { status: 'stored', pages: 3, ms: 5 }
    })

    const step = createDefaultContentPipelineOperations().generateAngles({ runId: 'run-1', client })
    await vi.waitFor(() => expect(mocks.prefetch).toHaveBeenCalledWith('run-1', client))
    releaseAngles()
    const result = await step

    expect(result).toEqual({ runId: 'run-1', angleIds: ['angle-0', 'angle-1'] })
    expect(prefetchSettled).toBe(true)
    expect(mocks.prefetch).toHaveBeenCalledTimes(1)
  })

  it('a failed angles call fails the step at once — it does not wait on the prefetch', async () => {
    mocks.generateAnglesForRun.mockRejectedValue(new Error('angles failed'))
    mocks.prefetch.mockImplementation(() => new Promise(() => {}))
    await expect(createDefaultContentPipelineOperations().generateAngles({ runId: 'run-1', client }))
      .rejects.toThrow('angles failed')
  })
})
