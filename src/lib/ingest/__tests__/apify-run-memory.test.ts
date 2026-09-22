/**
 * ENG-791 — `runActorBounded` passes a caller's memory through to `actor.start()` and sends NO
 * memory option when none is given (the actor's own default then applies). A pay-per-event start
 * fee is charged per GB of memory, so this option is what halves a metadata lookup's price.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const startMock = vi.fn()
const waitForFinishMock = vi.fn()
vi.mock('apify-client', () => ({
  ApifyClient: class {
    actor = () => ({ start: startMock })
    run = () => ({ get: vi.fn(), waitForFinish: waitForFinishMock, abort: vi.fn() })
    dataset = () => ({ listItems: vi.fn() })
  },
}))

import { runActorBounded } from '../apify'

beforeEach(() => {
  vi.clearAllMocks()
  process.env.APIFY_TOKEN = 'test-token'
  startMock.mockResolvedValue({ id: 'run-1', status: 'SUCCEEDED', defaultDatasetId: 'ds', usageTotalUsd: 0.09 })
})

describe('runActorBounded — memory (ENG-791)', () => {
  it('passes memoryMbytes to actor.start() as `memory`', async () => {
    await runActorBounded('easyapi/facebook-video-download', { url: 'u' }, { timeoutSecs: 90, waitMs: 1_000, maxChargeUsd: 0.15, memoryMbytes: 1_024 })
    expect(startMock).toHaveBeenCalledWith({ url: 'u' }, { timeout: 90, maxTotalChargeUsd: 0.15, memory: 1_024 })
  })

  it('sends no memory option when the caller gives none', async () => {
    await runActorBounded('apify/facebook-posts-scraper', { x: 1 }, { timeoutSecs: 30, waitMs: 1_000, maxChargeUsd: 0.05 })
    const [, opts] = startMock.mock.calls[0] as [unknown, Record<string, unknown>]
    expect('memory' in opts).toBe(false)
  })
})
