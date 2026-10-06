/**
 * U13 — the Apify provider.
 *
 * Two of these tests exist because the thing they check is INVISIBLE when it is missing:
 * a cost cap that is not set costs nothing until the invoice, and `maxItems` on a
 * PAY_PER_EVENT actor is accepted, ignored, and caps nothing at all.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest'

const startMock = vi.fn()
const actorMock = vi.fn(() => ({ start: startMock }))
const runGetMock = vi.fn()
const waitForFinishMock = vi.fn()
const abortMock = vi.fn()
const listItemsMock = vi.fn()

// `new ApifyClient(...)` — the mock must be constructible, so a real function, not an arrow.
vi.mock('apify-client', () => ({
  ApifyClient: class {
    actor = actorMock
    run = () => ({ get: runGetMock, waitForFinish: waitForFinishMock, abort: abortMock })
    dataset = () => ({ listItems: listItemsMock })
  },
}))

import {
  ACTORS,
  COST_SETTLE_RECHECK_MS,
  COST_SETTLE_RECHECKS,
  MAX_CHARGE_USD,
  RUN_TIMEOUT_SECS,
  fetchRun,
  runActorBounded,
  runCostUsd,
  isApifyConfigured,
  normalizeInstagramProfileUrl,
  normalizeInstagramUsername,
  startIngest,
} from '../apify'
import { instagramProfileSchema, isUsableDataset } from '../schemas'

const WEBHOOK = {
  webhookUrl: 'https://app.example.com/api/webhook/apify',
  webhookSecret: 's3cret',
}

beforeEach(() => {
  vi.clearAllMocks()
  process.env.APIFY_TOKEN = 'test-token'
  delete process.env.APIFY_API_KEY
  startMock.mockResolvedValue({ id: 'run-1' })
})

describe('startIngest', () => {
  it('starts the actor and returns immediately — it does not poll', async () => {
    const result = await startIngest({ sourceType: 'instagram', sourceRef: '@purehealthae', ...WEBHOOK })

    expect(actorMock).toHaveBeenCalledWith(ACTORS.instagram)
    expect(result).toEqual({ externalRunId: 'run-1', actorId: ACTORS.instagram })
  })

  it('sets maxTotalChargeUsd on EVERY call — a missing cost cap is invisible', async () => {
    // `.call()` would poll client-side against a SEVEN-DAY actor default, on a platform with a
    // 300s ceiling. And `maxItems` is a silent no-op on PAY_PER_EVENT actors: set it, and it
    // caps nothing. `maxTotalChargeUsd` is the one that works.
    for (const sourceType of ['instagram', 'youtube'] as const) {
      startMock.mockClear()
      await startIngest({ sourceType, sourceRef: 'x', ...WEBHOOK })

      const [, options] = startMock.mock.calls[0]
      expect(options.maxTotalChargeUsd).toBe(MAX_CHARGE_USD)
      expect(options.timeout).toBe(RUN_TIMEOUT_SECS)
    }
  })

  it('puts the webhook secret in a HEADER, never in the URL', async () => {
    // A URL-borne secret is written verbatim into Vercel's request logs, into any proxy in
    // front of them, and into error breadcrumbs. It is a secret that leaks by design.
    await startIngest({ sourceType: 'instagram', sourceRef: 'x', ...WEBHOOK })

    const [, options] = startMock.mock.calls[0]
    const webhook = options.webhooks[0]

    expect(webhook.requestUrl).toBe(WEBHOOK.webhookUrl)
    expect(webhook.requestUrl).not.toContain(WEBHOOK.webhookSecret)
    expect(JSON.parse(webhook.headersTemplate)).toEqual({ 'x-apify-secret': WEBHOOK.webhookSecret })
  })

  it('subscribes to FAILURE events, not just success', async () => {
    // Without these, a failed run is indistinguishable from a run still in progress, forever.
    await startIngest({ sourceType: 'instagram', sourceRef: 'x', ...WEBHOOK })

    const [, options] = startMock.mock.calls[0]
    expect(options.webhooks[0].eventTypes).toEqual(
      expect.arrayContaining(['ACTOR.RUN.SUCCEEDED', 'ACTOR.RUN.FAILED', 'ACTOR.RUN.TIMED_OUT', 'ACTOR.RUN.ABORTED']),
    )
  })

  it('omits webhooks for localhost so the polling reconciler can complete local runs', async () => {
    await startIngest({
      sourceType: 'instagram',
      sourceRef: 'x',
      webhookUrl: 'http://localhost:3000/api/webhook/apify',
      webhookSecret: 'local-secret',
    })

    const [, options] = startMock.mock.calls[0]
    expect(options).not.toHaveProperty('webhooks')
    expect(options.maxTotalChargeUsd).toBe(MAX_CHARGE_USD)
    expect(options.timeout).toBe(RUN_TIMEOUT_SECS)
  })

  it('normalises an Instagram handle however the operator pasted it', async () => {
    for (const input of [
      '@purehealthae',
      'purehealthae',
      'https://instagram.com/purehealthae/',
      'https://www.instagram.com/purehealthae',
      'https://www.instagram.com/purehealthae/?hl=en',
      'instagram.com/purehealthae?igsh=abc123',
    ]) {
      startMock.mockClear()
      await startIngest({ sourceType: 'instagram', sourceRef: input, ...WEBHOOK })

      const [actorInput] = startMock.mock.calls[0]
      expect(actorInput).toEqual({
        directUrls: ['https://www.instagram.com/purehealthae/'],
        resultsType: 'posts',
        resultsLimit: 30,
        addParentData: false,
      })
    }
  })

  it('canonicalises profile URLs and removes locale/tracking parameters', () => {
    expect(normalizeInstagramProfileUrl('https://instagram.com/purehealthae/?hl=en')).toBe(
      'https://www.instagram.com/purehealthae/',
    )
  })

  it('rejects Instagram content URLs because a brand source must be a profile feed', () => {
    for (const input of [
      'https://instagram.com/p/ABC123/',
      'https://instagram.com/reel/ABC123/',
      'https://instagram.com/stories/purehealthae/123/',
    ]) {
      expect(() => normalizeInstagramUsername(input)).toThrow(/profile URL|@handle/)
    }
  })

  it('rejects non-Instagram URLs instead of billing an actor for an invalid username', () => {
    expect(() => normalizeInstagramUsername('https://example.com/purehealthae')).toThrow(/valid Instagram/)
  })

  it('refuses to run without a token rather than failing somewhere further in', async () => {
    delete process.env.APIFY_TOKEN
    delete process.env.APIFY_API_KEY

    expect(isApifyConfigured()).toBe(false)
    await expect(startIngest({ sourceType: 'instagram', sourceRef: 'x', ...WEBHOOK })).rejects.toThrow(
      /APIFY_TOKEN/,
    )
  })

  it('falls back to APIFY_API_KEY when APIFY_TOKEN is blank', async () => {
    process.env.APIFY_TOKEN = '  '
    process.env.APIFY_API_KEY = 'legacy-token'

    expect(isApifyConfigured()).toBe(true)
    await startIngest({ sourceType: 'instagram', sourceRef: 'x', ...WEBHOOK })

    expect(actorMock).toHaveBeenCalledWith(ACTORS.instagram)
  })
})

describe('fetchRun', () => {
  it('reads the dataset id from APIFY, never from a webhook payload', async () => {
    // This is the whole defence. A webhook CLAIMS a dataset id; believing it lets a forged
    // webhook point us at an attacker's dataset — which becomes a brand kit, which becomes an
    // Editorial Guideline, which is loaded into the agent's system prompt as ground truth.
    runGetMock.mockResolvedValue({
      status: 'SUCCEEDED',
      defaultDatasetId: 'the-real-dataset',
      usageTotalUsd: 0.004,
    })

    const run = await fetchRun('run-1')

    expect(run).toEqual({
      status: 'SUCCEEDED',
      defaultDatasetId: 'the-real-dataset',
      usageTotalUsd: 0.004,
      finishedAt: null,
    })
  })

  it('ENG-843 — carries when the run finished, for the cost reconciler', async () => {
    runGetMock.mockResolvedValue({
      status: 'SUCCEEDED',
      defaultDatasetId: 'ds',
      usageTotalUsd: 0.005,
      finishedAt: new Date('2026-09-26T07:59:52.000Z'),
    })
    expect((await fetchRun('run-2'))?.finishedAt).toBe('2026-09-26T07:59:52.000Z')
  })

  it('returns null for a run Apify has never heard of', async () => {
    runGetMock.mockResolvedValue(undefined)
    expect(await fetchRun('forged')).toBeNull()
  })
})

/**
 * ENG-790 — a pay-per-event run's `usageTotalUsd` is still 0 the moment it settles; the total lands
 * seconds later. The record's charged events and per-event prices are there at that moment, so the
 * ledger reads the cost from them. `PPE_POST_RUN` is the shape of a `facebook_post_fetch` run
 * (staging, 2026-09-21: four ledger rows at $0.000000 for a $0.005 run each).
 */
const PPE_POST_RUN = {
  status: 'SUCCEEDED',
  defaultDatasetId: 'ds-post',
  usageTotalUsd: 0,
  chargedEventCounts: { post: 1, 'actor-start': 1 },
  pricingInfo: {
    pricingModel: 'PAY_PER_EVENT',
    pricingPerEvent: { actorChargeEvents: { post: { eventPriceUsd: 0.005 }, 'actor-start': { eventPriceUsd: 0.001 } } },
  },
}

describe('runCostUsd — ENG-790', () => {
  it('sums the charged events when the run total is still 0', () => {
    expect(runCostUsd(PPE_POST_RUN)).toBeCloseTo(0.006, 6)
  })

  it('the run total wins when it covers the events — it also carries platform usage the events do not', () => {
    expect(runCostUsd({ ...PPE_POST_RUN, usageTotalUsd: 0.18305 })).toBe(0.18305)
  })

  it('a partial total below the events sum loses to the events sum', () => {
    // A Facebook video run settled with $0.000051 of platform usage and its $0.09 start fee still to come.
    expect(runCostUsd({ ...PPE_POST_RUN, usageTotalUsd: 0.000051 })).toBeCloseTo(0.006, 6)
  })

  it('an event with no price is skipped, and a record with no pricing keeps the total it has', () => {
    expect(runCostUsd({ ...PPE_POST_RUN, chargedEventCounts: { mystery: 3, post: 1 } })).toBeCloseTo(0.005, 6)
    expect(runCostUsd({ usageTotalUsd: 0 })).toBe(0)
    expect(runCostUsd({ usageTotalUsd: null })).toBeNull()
    expect(runCostUsd(null)).toBeNull()
  })
})

describe('runActorBounded — ENG-790 cost at settle', () => {
  beforeEach(() => {
    startMock.mockResolvedValue({ id: 'run-ppe', status: 'RUNNING' })
  })

  it('re-reads once a second until an event has landed AND the run\'s own total covers the events', async () => {
    vi.useFakeTimers()
    try {
      // MEASURED: at settle every count is present and ZERO, total 0 (run ppxyfhHwwyqPo4bUF); the
      // start fee lands first (a caption lookup re-read at 1.5 s recorded $0.001 of $0.005); the
      // total lands last.
      const unsettled = { ...PPE_POST_RUN, chargedEventCounts: { post: 0, 'actor-start': 0 } }
      waitForFinishMock.mockResolvedValue(unsettled)
      runGetMock
        .mockResolvedValueOnce({ ...PPE_POST_RUN, chargedEventCounts: { post: 0, 'actor-start': 1 } }) // +1 s
        .mockResolvedValueOnce(PPE_POST_RUN) // +2 s: both events, total still 0
        .mockResolvedValueOnce({ ...PPE_POST_RUN, usageTotalUsd: 0.0061 }) // +3 s: the total
        .mockResolvedValue({ ...PPE_POST_RUN, usageTotalUsd: 0.0061 })
      const pending = runActorBounded('some/actor', {}, { timeoutSecs: 30, waitMs: 30_000 })
      await vi.advanceTimersByTimeAsync(COST_SETTLE_RECHECK_MS * COST_SETTLE_RECHECKS)
      const run = await pending
      expect(run.costUsd).toBe(0.0061)
      expect(runGetMock).toHaveBeenCalledTimes(3)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a total above zero that does not yet cover the events is NOT accepted', async () => {
    vi.useFakeTimers()
    try {
      // The Facebook video run that settled at $0.000051 with its $0.09 start fee still to come.
      const platformOnly = { ...PPE_POST_RUN, usageTotalUsd: 0.000051, chargedEventCounts: { post: 0, 'actor-start': 0 } }
      waitForFinishMock.mockResolvedValue(platformOnly)
      runGetMock
        .mockResolvedValueOnce({ ...platformOnly, chargedEventCounts: { post: 1, 'actor-start': 1 } }) // events, partial total
        .mockResolvedValue({ ...PPE_POST_RUN, usageTotalUsd: 0.0062 })
      const pending = runActorBounded('some/actor', {}, { timeoutSecs: 30, waitMs: 30_000 })
      await vi.advanceTimersByTimeAsync(COST_SETTLE_RECHECK_MS * COST_SETTLE_RECHECKS)
      const run = await pending
      expect(run.costUsd).toBe(0.0062)
      expect(runGetMock).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('when the polls run out, records the higher of the two readings rather than 0', async () => {
    vi.useFakeTimers()
    try {
      const unsettled = { ...PPE_POST_RUN, chargedEventCounts: { post: 0, 'actor-start': 0 } }
      waitForFinishMock.mockResolvedValue(unsettled)
      runGetMock.mockResolvedValueOnce(unsettled).mockResolvedValue(PPE_POST_RUN) // events, never a total
      const pending = runActorBounded('some/actor', {}, { timeoutSecs: 30, waitMs: 30_000 })
      await vi.advanceTimersByTimeAsync(COST_SETTLE_RECHECK_MS * COST_SETTLE_RECHECKS)
      const run = await pending
      expect(run.costUsd).toBeCloseTo(0.006, 6)
      expect(runGetMock).toHaveBeenCalledTimes(COST_SETTLE_RECHECKS)
    } finally {
      vi.useRealTimers()
    }
  })

  it('a run priced at settle (events landed, total covers them) is recorded with no re-read', async () => {
    waitForFinishMock.mockResolvedValue({ ...PPE_POST_RUN, usageTotalUsd: 0.18 })
    const run = await runActorBounded('some/actor', {}, { timeoutSecs: 30, waitMs: 30_000 })
    expect(run.costUsd).toBe(0.18)
    expect(runGetMock).not.toHaveBeenCalled()
  })

  it('does not wait on a run that is not pay-per-event', async () => {
    waitForFinishMock.mockResolvedValue({ status: 'SUCCEEDED', defaultDatasetId: 'ds', usageTotalUsd: 0, pricingInfo: { pricingModel: 'FREE' } })
    const run = await runActorBounded('some/actor', {}, { timeoutSecs: 30, waitMs: 30_000 })
    expect(run.costUsd).toBe(0)
    expect(runGetMock).not.toHaveBeenCalled()
  })
})

describe('runActorBounded — ENG-1041 a poll that throws still aborts and returns the cost', () => {
  const FLAT = { pricingInfo: { pricingModel: 'FLAT_PRICE_PER_MONTH' } }

  beforeEach(() => {
    startMock.mockResolvedValue({ id: 'run-5xx', status: 'RUNNING' })
    abortMock.mockResolvedValue(undefined)
  })

  it('two poll failures in a row abort the run and return its settled cost instead of throwing', async () => {
    vi.useFakeTimers()
    try {
      waitForFinishMock.mockRejectedValue(new Error('Apify 502 Bad Gateway'))
      runGetMock.mockResolvedValue({ ...FLAT, status: 'ABORTED', defaultDatasetId: 'ds', usageTotalUsd: 0.0033 })
      const pending = runActorBounded('some/actor', {}, { timeoutSecs: 30, waitMs: 30_000 })
      await vi.advanceTimersByTimeAsync(5_000)
      const run = await pending
      expect(abortMock).toHaveBeenCalledTimes(1)
      expect(run).toMatchObject({ runId: 'run-5xx', costUsd: 0.0033, indeterminate: true, status: 'ABORTED' })
    } finally {
      vi.useRealTimers()
    }
  })

  it('one transient poll failure is retried and the run finishes normally', async () => {
    vi.useFakeTimers()
    try {
      waitForFinishMock
        .mockRejectedValueOnce(new Error('socket hang up'))
        .mockResolvedValue({ ...FLAT, status: 'SUCCEEDED', defaultDatasetId: 'ds', usageTotalUsd: 0.005 })
      const pending = runActorBounded('some/actor', {}, { timeoutSecs: 30, waitMs: 30_000 })
      await vi.advanceTimersByTimeAsync(5_000)
      const run = await pending
      expect(abortMock).not.toHaveBeenCalled()
      expect(run).toMatchObject({ status: 'SUCCEEDED', costUsd: 0.005 })
      expect(run.indeterminate).toBeFalsy()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('isUsableDataset — SUCCEEDED is not success', () => {
  it('rejects an empty dataset — a private profile scrapes cleanly and produces nothing', async () => {
    // Apify reports SUCCEEDED when the actor EXITED cleanly, including when it exited cleanly
    // having found a private profile. This will be the #1 support ticket.
    expect(isUsableDataset([])).toBe(false)
  })

  it('rejects a dataset whose first row is an error row', () => {
    expect(isUsableDataset([{ error: 'not_found', errorDescription: 'The profile is private' }])).toBe(false)
  })

  it('accepts a dataset with real rows', () => {
    expect(isUsableDataset([{ username: 'purehealthae' }])).toBe(true)
  })
})

describe('schemas', () => {
  it('parses a real-shaped Instagram profile', () => {
    const parsed = instagramProfileSchema.parse({
      username: 'purehealthae',
      fullName: 'Pure Health',
      biography: 'UAE health',
      followersCount: 1000,
      latestPosts: [{ displayUrl: 'https://scontent.cdninstagram.com/x.jpg?oe=1&oh=2', caption: 'hi' }],
    })

    expect(parsed.username).toBe('purehealthae')
    expect(parsed.latestPosts?.[0].displayUrl).toContain('oe=')
  })

  it('fails loudly on a row that is not a profile at all', () => {
    // Actor output is untyped by the client. Anything that slips through un-parsed travels all
    // the way into the agent's system prompt.
    expect(() => instagramProfileSchema.parse({ nonsense: true })).toThrow()
  })
})
