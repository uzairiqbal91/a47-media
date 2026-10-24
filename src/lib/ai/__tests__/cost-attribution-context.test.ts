import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  addCostAttribution,
  currentCostAttribution,
  withCostAttribution,
} from '../cost-attribution-context'
import { onAiUsage, recordAiUsage, type AiUsageEvent } from '../usage-meter'
import { recordVendorCost } from '@/lib/costs/record-vendor-cost'

/**
 * ENG-1609 — a call deep inside a piece, a task, a morning or a research search is recorded against
 * them without each caller threading a `CostAttribution`. These pin the rules the cost readout relies
 * on: the call site's own ids win, a scope of another workspace lends nothing, a loader shared with
 * other paths cannot attach its run to someone else's scope, and recording still never fails a call.
 */

const WS = '11111111-1111-4111-8111-111111111111'
const OTHER_WS = '22222222-2222-4222-8222-222222222222'
const TASK = '33333333-3333-4333-8333-333333333333'
const RUN = '44444444-4444-4444-8444-444444444444'
const OTHER_RUN = '55555555-5555-4555-8555-555555555555'
const USER = '66666666-6666-4666-8666-666666666666'
const ITEM = '77777777-7777-4777-8777-777777777777'

const base: AiUsageEvent = { label: 'chat:API', tag: 'judge.relevance', requestedModel: 'm', status: 'ok', durationMs: 1 }

let fetchMock: ReturnType<typeof vi.fn>
let events: AiUsageEvent[]
let unsubscribe: () => void

beforeEach(() => {
  fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 201, text: async () => '' })
  vi.stubGlobal('fetch', fetchMock)
  process.env.AI_USAGE_METER = 'on'
  process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co'
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key'
  events = []
  unsubscribe = onAiUsage((event) => { events.push(event) })
})

afterEach(() => {
  unsubscribe()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete process.env.AI_USAGE_METER
  delete process.env.NEXT_PUBLIC_SUPABASE_URL
  delete process.env.SUPABASE_SERVICE_ROLE_KEY
})

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
const postedRows = () => fetchMock.mock.calls.map((call) => JSON.parse((call[1] as { body: string }).body) as Record<string, unknown>)

describe('the ambient scope fills the usage row', () => {
  it('outside any scope a call records only what it passed', async () => {
    recordAiUsage(base)
    await flush()
    expect(postedRows()[0]).toMatchObject({ workspace_id: null, task_id: null, run_id: null, plan_item_id: null, publisher_id: null })
  })

  it('a call with no attribution inside a scope is recorded against it, across awaits and timers', async () => {
    await withCostAttribution({ workspaceId: WS, taskId: TASK, publisherId: USER, runId: RUN, planItemId: ITEM }, async () => {
      await flush()
      await Promise.all([1, 2].map(async () => {
        await new Promise((resolve) => setTimeout(resolve, 1))
        recordAiUsage(base)
      }))
    })
    await flush()
    for (const row of postedRows()) {
      expect(row).toMatchObject({ workspace_id: WS, task_id: TASK, publisher_id: USER, run_id: RUN, plan_item_id: ITEM, tag: 'judge.relevance' })
    }
    expect(postedRows()).toHaveLength(2)
    // The in-process tap sees the same attribution.
    expect(events[0]).toMatchObject({ workspaceId: WS, runId: RUN })
  })

  it('the call site\'s own ids win; the scope fills only the gaps', async () => {
    await withCostAttribution({ workspaceId: WS, taskId: TASK, runId: RUN }, async () => {
      recordAiUsage({ ...base, runId: OTHER_RUN })
    })
    await flush()
    expect(postedRows()[0]).toMatchObject({ workspace_id: WS, task_id: TASK, run_id: OTHER_RUN })
  })

  it('a call naming ANOTHER workspace borrows nothing from the scope', async () => {
    await withCostAttribution({ workspaceId: WS, taskId: TASK, runId: RUN }, async () => {
      recordAiUsage({ ...base, workspaceId: OTHER_WS })
    })
    await flush()
    expect(postedRows()[0]).toMatchObject({ workspace_id: OTHER_WS, task_id: null, run_id: null })
  })

  it('nested scopes: the inner adds its run, the outer lends its task', async () => {
    await withCostAttribution({ workspaceId: WS, taskId: TASK, publisherId: USER }, () =>
      withCostAttribution({ runId: RUN }, async () => { recordAiUsage(base) }))
    await flush()
    expect(postedRows()[0]).toMatchObject({ workspace_id: WS, task_id: TASK, publisher_id: USER, run_id: RUN })
  })

  it('an inner scope of another workspace inherits nothing from the outer one', async () => {
    await withCostAttribution({ workspaceId: WS, taskId: TASK }, () =>
      withCostAttribution({ workspaceId: OTHER_WS, runId: RUN }, async () => { recordAiUsage(base) }))
    await flush()
    expect(postedRows()[0]).toMatchObject({ workspace_id: OTHER_WS, run_id: RUN, task_id: null })
  })

  it('the scope ends with its work', async () => {
    await withCostAttribution({ workspaceId: WS, runId: RUN }, async () => {})
    expect(currentCostAttribution()).toBeNull()
    recordAiUsage(base)
    await flush()
    expect(postedRows()[0]).toMatchObject({ workspace_id: null, run_id: null })
  })
})

describe('addCostAttribution', () => {
  it('fills a piece scope once its row is read, never overwriting', async () => {
    await withCostAttribution({ runId: RUN, workspaceId: WS }, async () => {
      addCostAttribution(RUN, { runId: RUN, workspaceId: WS, taskId: TASK, publisherId: USER })
      addCostAttribution(RUN, { runId: RUN, taskId: '88888888-8888-4888-8888-888888888888' })
      expect(currentCostAttribution()).toEqual({ runId: RUN, workspaceId: WS, taskId: TASK, publisherId: USER })
    })
  })

  it('changes nothing outside its own scope (a shared loader called from an export or a task)', async () => {
    addCostAttribution(RUN, { runId: RUN, taskId: TASK })
    expect(currentCostAttribution()).toBeNull()
    await withCostAttribution({ workspaceId: WS, taskId: TASK }, async () => {
      addCostAttribution(RUN, { runId: RUN, workspaceId: WS })
      expect(currentCostAttribution()).toEqual({ workspaceId: WS, taskId: TASK })
    })
    await withCostAttribution({ runId: OTHER_RUN }, async () => {
      addCostAttribution(RUN, { runId: RUN, workspaceId: WS })
      expect(currentCostAttribution()).toEqual({ runId: OTHER_RUN })
    })
  })

  it('a reel scope keyed by the reel id takes its workspace and plan item once claimed', async () => {
    const reelId = '99999999-9999-4999-8999-999999999999'
    await withCostAttribution(null, async () => {
      addCostAttribution(reelId, { workspaceId: WS, planItemId: ITEM, taskId: null })
      recordAiUsage({ ...base, tag: 'reel.watch' })
    }, reelId)
    await flush()
    expect(postedRows()[0]).toMatchObject({ workspace_id: WS, plan_item_id: ITEM, task_id: null, tag: 'reel.watch' })
  })
})

describe('recording never fails the call', () => {
  it('a rejected insert inside a scope is swallowed', async () => {
    fetchMock.mockRejectedValue(new Error('network down'))
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await expect(withCostAttribution({ workspaceId: WS, runId: RUN }, async () => {
      recordAiUsage(base)
      return 'answer'
    })).resolves.toBe('answer')
    await flush()
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('[usage-meter] insert failed'))
  })

  it('a throwing tally in the scope never reaches the call', async () => {
    const onCost = vi.fn(() => { throw new Error('broken tally') })
    await withCostAttribution({ runId: RUN, onCost }, async () => {
      expect(() => recordAiUsage({ ...base, costUsd: 0.01 })).not.toThrow()
    })
    expect(onCost).toHaveBeenCalledWith(0.01)
  })

  it('a malformed id is dropped, not the whole row', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    await withCostAttribution({ workspaceId: WS, taskId: 'preview-task-1' }, async () => { recordAiUsage(base) })
    await flush()
    expect(postedRows()[0]).toMatchObject({ workspace_id: WS, task_id: null })
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('non-uuid task_id'))
  })
})

describe('the vendor ledger', () => {
  it('borrows the run, task and plan item from the scope — never the workspace or user (foreign keys)', async () => {
    await withCostAttribution({ workspaceId: WS, publisherId: USER, taskId: TASK, runId: RUN, planItemId: ITEM }, async () => {
      recordVendorCost({ provider: 'fal', operation: 'reel_subtitles', costUsd: 0.02, basis: 'reported' })
    })
    await flush()
    expect(postedRows()[0]).toMatchObject({
      client_workspace_id: null,
      actor_user_id: null,
      task_id: TASK,
      run_id: RUN,
      plan_item_id: ITEM,
    })
  })

  it('keeps the call site\'s own workspace and ids', async () => {
    await withCostAttribution({ workspaceId: WS, taskId: TASK, runId: RUN }, async () => {
      recordVendorCost({ provider: 'fal', operation: 'x', costUsd: 0.02, basis: 'reported', attribution: { workspaceId: WS, runId: OTHER_RUN } })
    })
    await flush()
    expect(postedRows()[0]).toMatchObject({ client_workspace_id: WS, run_id: OTHER_RUN, task_id: TASK })
  })
})
