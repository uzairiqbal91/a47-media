import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/usage/workspace-billing', () => ({
  noteWorkspaceOutOfUsageSafely: vi.fn(async () => undefined),
  resolveWorkspaceBilling: vi.fn(),
  workspaceCanPay: vi.fn(),
  chargeWorkspaceUsage: vi.fn(async () => ({ status: 'ok' })),
}))

vi.mock('@/lib/mcp/ad-brand-workspace', () => ({
  chooseAdBrandWorkspace: vi.fn(),
}))

import { chooseAdBrandWorkspace } from '@/lib/mcp/ad-brand-workspace'
import {
  AD_BRAND_UNREAD_MESSAGE,
  AD_EARLIER_RUN_WAITING_MESSAGE,
  AD_RETRY_FAILED_MESSAGE,
  AD_VIDEO_SLOT_GIVE_UP_MS,
  AD_VIDEO_SLOT_RETRY_MS,
  AD_VIDEO_SLOT_WAIT_UNSAVED_MESSAGE,
  adVideoSlotGaveUpMessage,
  executeAdAutomation,
  retryWaitingAdAutomations,
  sameWaitInstant,
  waitForVideoSlot,
} from '@/lib/automation/run-ad'

const AUTO = '99999999-9999-4999-8999-999999999999'
const USER = '11111111-1111-4111-8111-111111111111'
const WS = '22222222-2222-4222-8222-222222222222'
const PAYER = '33333333-3333-4333-8333-333333333333'
const GEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const FIRST_TRY = '2026-11-22T09:00:05.000Z'
/** Same instant as FIRST_TRY, the form Postgres used to return before timestamptz(3). */
const STORED_WAIT = '2026-11-22T09:00:05.000456+00:00'

const fields = {
  productUrl: 'https://shop.example/shoe',
  template: null,
  style: null,
  durationSec: 15,
  confirmedRunCents: 844,
}

type Update = { payload: Record<string, unknown>; filters: [string, unknown][] }

/** A small fake of the Supabase calls run-ad.ts makes. */
function store(options: {
  waiting?: Record<string, unknown>[]
  claimWins?: boolean
  updateError?: boolean
  /** Current ad_wait_started_at on the row, for the fallback read. */
  storedWait?: string | null
  /** Rows a filtered update matches; default every update matches one row. */
  matches?: (update: Update) => boolean
} = {}) {
  const updates: Update[] = []
  const notes: Record<string, unknown>[] = []
  const client = {
    from: (table: string) => ({
      update: (payload: Record<string, unknown>) => {
        const update: Update = { payload, filters: [] }
        updates.push(update)
        const result = () => ({
          error: options.updateError ? { message: 'column does not exist' } : null,
          data: options.claimWins === false || options.matches?.(update) === false ? [] : [{ id: AUTO }],
        })
        const chain = {
          eq: (column: string, value: unknown) => {
            update.filters.push([column, value])
            return chain
          },
          is: (column: string, value: unknown) => {
            update.filters.push([`${column} is`, value])
            return chain
          },
          select: async () => result(),
          then: (resolve: (value: unknown) => void) => resolve(result()),
        }
        return chain
      },
      insert: async (payload: Record<string, unknown>) => {
        if (table === 'notifications') notes.push(payload)
        return { error: null }
      },
      select: () => {
        const filters: [string, unknown][] = []
        const chain = {
          not: () => chain,
          lte: () => chain,
          eq: (column: string, value: unknown) => {
            filters.push([column, value])
            return chain
          },
          order: async () => ({ data: options.waiting ?? [], error: null }),
          maybeSingle: async () => ({
            data: options.storedWait ? { ad_wait_started_at: options.storedWait } : { ad_wait_started_at: null },
            error: null,
          }),
        }
        return chain
      },
    }),
  }
  return { client, updates, notes }
}

function matchOwnWait(stored: string) {
  return (update: Update) => {
    if (update.filters.some(([column]) => column === 'ad_wait_started_at is')) return false
    const waitEq = update.filters.find(([column]) => column === 'ad_wait_started_at')
    if (!waitEq) return true
    return waitEq[1] === stored
  }
}

const run = (client: unknown, deps: Parameters<typeof executeAdAutomation>[2]) =>
  executeAdAutomation(client as never, {
    automationId: AUTO,
    ownerUserId: USER,
    workspaceId: WS,
    name: 'Sole Press · Daily Reel 1',
    publisherId: PAYER,
    claimedAt: FIRST_TRY,
    fields,
  }, deps)

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(chooseAdBrandWorkspace).mockResolvedValue({ ok: true, workspaceId: WS, name: 'Sole Press' })
})

describe('ENG-2243 an ad run that hits the videos-at-once limit', () => {
  it('does not start, charge or ring when the account already makes 2 videos', async () => {
    const { client, updates, notes } = store()
    const makeAd = vi.fn()
    const result = await run(client, { makeAd, countActive: async () => 2 })
    expect(result).toMatchObject({ ok: false, videoLimit: true, claimedAt: FIRST_TRY })
    expect(makeAd).not.toHaveBeenCalled()
    expect(updates).toHaveLength(0)
    expect(notes).toHaveLength(0)
  })

  it('treats the route refusing on the limit the same way, with no bell', async () => {
    const { client, notes } = store()
    const makeAd = vi.fn(async () => ({
      text: 'You already have 2 videos generating. Please wait for one to finish.',
      error: true,
      videoLimit: true,
    }))
    const result = await run(client, { makeAd, countActive: async () => 1 })
    expect(makeAd).toHaveBeenCalledOnce()
    expect(result).toMatchObject({ ok: false, videoLimit: true, claimedAt: FIRST_TRY })
    expect(notes).toHaveLength(0)
  })

  it('still asks make_ad when the count cannot be read (the route checks again)', async () => {
    const { client } = store()
    const makeAd = vi.fn(async () => ({ text: 'Started', item: { id: GEN, type: 'video' as const, status: 'processing', title: 'Ad' } }))
    const result = await run(client, { makeAd, countActive: async () => null })
    expect(result).toEqual({ ok: true, generationId: GEN })
  })

  it('a start clears the wait and the card note', async () => {
    const { client, updates } = store()
    const makeAd = vi.fn(async () => ({ text: 'Started', item: { id: GEN, type: 'video' as const, status: 'processing', title: 'Ad' } }))
    await run(client, { makeAd, countActive: async () => 0 })
    expect(updates[0]?.payload).toMatchObject({ last_result_id: GEN })
    expect(updates[1]?.payload).toEqual({ last_run_note: null })
    // Only this run's own wait ends; another run's wait is left alone.
    expect(updates[2]).toEqual({
      payload: { ad_wait_started_at: null, ad_wait_next_at: null },
      filters: [['id', AUTO], ['ad_wait_started_at', FIRST_TRY]],
    })
  })

  it('a different failure still rings at once and ends any wait', async () => {
    const { client, updates, notes } = store()
    const makeAd = vi.fn(async () => ({ text: 'The product page could not be read.', error: true }))
    const result = await run(client, { makeAd, countActive: async () => 0 })
    expect(result).toEqual({ ok: false, message: 'This ad did not run. The product page could not be read.' })
    expect(updates[0]?.payload).toEqual({ last_run_note: 'This ad did not run. The product page could not be read.' })
    expect(updates[1]?.filters).toContainEqual(['ad_wait_started_at', FIRST_TRY])
    expect(notes).toHaveLength(1)
  })

  it('on a retry, a brand read error keeps waiting with no bell; a first run still rings', async () => {
    vi.mocked(chooseAdBrandWorkspace).mockResolvedValue({ ok: false, text: 'x', isError: true, reason: 'unread' })
    const retry = store()
    const result = await executeAdAutomation(retry.client as never, {
      automationId: AUTO, ownerUserId: USER, workspaceId: WS, name: 'Sole Press', publisherId: PAYER,
      claimedAt: FIRST_TRY, fields, retrying: true,
    }, { makeAd: vi.fn() })
    expect(result).toEqual({ ok: false, retryLater: true, message: AD_BRAND_UNREAD_MESSAGE })
    expect(retry.updates).toHaveLength(0)
    expect(retry.notes).toHaveLength(0)

    const first = store()
    await run(first.client, { makeAd: vi.fn() })
    expect(first.notes).toHaveLength(1)
  })
})

describe('waitForVideoSlot', () => {
  it('within the hour, tries again in 3 minutes from the same first try, quietly', async () => {
    const { client, updates, notes } = store()
    const now = new Date('2026-11-22T09:30:00.000Z')
    const wait = await waitForVideoSlot(client as never, {
      automationId: AUTO,
      ownerUserId: USER,
      name: 'Sole Press',
      claimedAt: FIRST_TRY,
      now,
    })
    expect(wait).toMatchObject({ waiting: true, nextAt: new Date(now.getTime() + AD_VIDEO_SLOT_RETRY_MS).toISOString() })
    expect(updates[0]).toEqual({
      payload: { ad_wait_started_at: FIRST_TRY, ad_wait_next_at: '2026-11-22T09:33:00.000Z', last_run_note: null },
      filters: [['id', AUTO], ['ad_wait_started_at is', null]],
    })
    expect(notes).toHaveLength(0)
  })

  it('keeps waiting on its own wait when it is the run already waiting', async () => {
    const { client, updates } = store({ matches: (update) => !update.filters.some(([column]) => column === 'ad_wait_started_at is') })
    const wait = await waitForVideoSlot(client as never, {
      automationId: AUTO, ownerUserId: USER, name: 'Sole Press', claimedAt: FIRST_TRY, now: new Date('2026-11-22T09:30:00.000Z'),
    })
    expect(wait.waiting).toBe(true)
    expect(updates[1]?.filters).toEqual([['id', AUTO], ['ad_wait_started_at', FIRST_TRY]])
  })

  it('keeps its own wait when the stored time is the same instant in another form', async () => {
    const { client, updates, notes } = store({ storedWait: STORED_WAIT, matches: matchOwnWait(STORED_WAIT) })
    const wait = await waitForVideoSlot(client as never, {
      automationId: AUTO, ownerUserId: USER, name: 'Sole Press', claimedAt: FIRST_TRY, now: new Date('2026-11-22T09:30:00.000Z'),
    })
    expect(wait.waiting).toBe(true)
    expect(notes).toHaveLength(0)
    expect(updates.map((update) => update.filters.find(([column]) => column === 'ad_wait_started_at')?.[1]))
      .toContain(STORED_WAIT)
  })

  it('never overwrites an earlier run that is still waiting: this run is skipped and says so', async () => {
    const { client, updates, notes } = store({ matches: () => false })
    const wait = await waitForVideoSlot(client as never, {
      automationId: AUTO, ownerUserId: USER, name: 'Sole Press', claimedAt: '2026-11-22T10:00:05.000Z',
      now: new Date('2026-11-22T10:00:10.000Z'),
    })
    expect(wait).toEqual({ waiting: false, message: AD_EARLIER_RUN_WAITING_MESSAGE })
    expect(updates).toHaveLength(2)
    expect(notes).toEqual([expect.objectContaining({ type: 'automation_failed', message: expect.stringContaining('earlier run') })])
  })

  it('after an hour, gives up and says why on the card and in the bell', async () => {
    const { client, updates, notes } = store()
    const wait = await waitForVideoSlot(client as never, {
      automationId: AUTO,
      ownerUserId: USER,
      name: 'Sole Press',
      claimedAt: FIRST_TRY,
      now: new Date(new Date(FIRST_TRY).getTime() + AD_VIDEO_SLOT_GIVE_UP_MS),
    })
    const message = adVideoSlotGaveUpMessage(2)
    expect(wait).toEqual({ waiting: false, message })
    expect(message).toBe(
      'This ad did not run. The account was already making 2 videos at once for a whole hour, so it never got a free slot. Nothing was charged.',
    )
    expect(updates[0]?.payload).toEqual({ last_run_note: message })
    expect(updates[1]?.payload).toEqual({ ad_wait_started_at: null, ad_wait_next_at: null })
    expect(notes).toEqual([expect.objectContaining({
      type: 'automation_failed',
      title: 'Ad automation did not run',
      message: `"Sole Press" this ad did not run. The account was already making 2 videos at once for a whole hour, so it never got a free slot. Nothing was charged.`,
      related_automation_id: AUTO,
    })])
  })

  it('gives up and still clears the wait when the stored time has leftover microseconds', async () => {
    const { client, updates, notes } = store({ storedWait: STORED_WAIT, matches: matchOwnWait(STORED_WAIT) })
    const wait = await waitForVideoSlot(client as never, {
      automationId: AUTO,
      ownerUserId: USER,
      name: 'Sole Press',
      claimedAt: FIRST_TRY,
      now: new Date(new Date(FIRST_TRY).getTime() + AD_VIDEO_SLOT_GIVE_UP_MS),
    })
    expect(wait.waiting).toBe(false)
    expect(wait.message).toBe(adVideoSlotGaveUpMessage(2))
    expect(updates[0]?.payload).toEqual({ last_run_note: adVideoSlotGaveUpMessage(2) })
    expect(updates[1]?.filters).toContainEqual(['ad_wait_started_at', FIRST_TRY])
    expect(updates[2]?.payload).toEqual({ ad_wait_started_at: null, ad_wait_next_at: null })
    expect(updates[2]?.filters).toContainEqual(['ad_wait_started_at', STORED_WAIT])
    expect(notes).toHaveLength(1)
  })

  it('rings at once when the wait cannot be saved, so the run is never lost quietly', async () => {
    const { client, notes } = store({ updateError: true })
    const wait = await waitForVideoSlot(client as never, {
      automationId: AUTO,
      ownerUserId: USER,
      name: 'Sole Press',
      claimedAt: FIRST_TRY,
      now: new Date('2026-11-22T09:01:00.000Z'),
    })
    expect(wait).toEqual({ waiting: false, message: AD_VIDEO_SLOT_WAIT_UNSAVED_MESSAGE })
    expect(notes).toEqual([expect.objectContaining({
      type: 'automation_failed',
      message: expect.stringContaining('could not be set to wait'),
    })])
  })
})

describe('sameWaitInstant', () => {
  it('treats Z, +00:00 and leftover microseconds as the same instant', () => {
    expect(sameWaitInstant(FIRST_TRY, '2026-11-22T09:00:05+00:00')).toBe(true)
    expect(sameWaitInstant(FIRST_TRY, STORED_WAIT)).toBe(true)
    expect(sameWaitInstant(FIRST_TRY, '2026-11-22T10:00:05.000Z')).toBe(false)
  })
})

describe('retryWaitingAdAutomations', () => {
  const waitingRow = (overrides: Record<string, unknown> = {}) => ({
    id: AUTO,
    publisher_id: USER,
    name: 'Sole Press',
    status: 'active',
    client_workspace_id: WS,
    run_count: 4,
    output_type: 'ad',
    ad_product_url: fields.productUrl,
    ad_duration_sec: 15,
    confirmed_run_cents: 844,
    ad_wait_started_at: FIRST_TRY,
    ad_wait_next_at: '2026-11-22T09:03:05.000Z',
    ...overrides,
  })
  const okUsage = async () => ({ ok: true as const, publisherId: PAYER, billing: {} as never })
  const now = () => new Date('2026-11-22T09:03:10.000Z')

  it('claims the row, retries with the first try\'s time (same run key) and counts the start', async () => {
    const { client, updates } = store({ waiting: [waitingRow()] })
    const execute = vi.fn(async () => ({ ok: true as const, generationId: GEN }))
    const onStarted = vi.fn(async () => {})
    const results = await retryWaitingAdAutomations(client as never, { hasTime: () => true, onStarted, now }, {
      assessUsage: okUsage,
      execute,
    })
    expect(updates[0]).toEqual({
      payload: { ad_wait_next_at: '2026-11-22T09:06:10.000Z' },
      filters: [['id', AUTO], ['ad_wait_next_at', '2026-11-22T09:03:05.000Z']],
    })
    expect(execute).toHaveBeenCalledWith(client, expect.objectContaining({ claimedAt: FIRST_TRY, publisherId: PAYER }))
    expect(onStarted).toHaveBeenCalledOnce()
    expect(results).toEqual([{ automationId: AUTO, ok: true, status: 'started' }])
  })

  it('ENG-2397: a waiting story video is retried through the story runner, not dropped', async () => {
    const { client } = store({
      waiting: [waitingRow({
        output_type: 'story',
        ad_product_url: null,
        selection_criteria: { instruction: 'Daily episodes of the crew.', variety: true },
      })],
    })
    const execute = vi.fn(async () => ({ ok: true as const, generationId: GEN }))
    const executeStory = vi.fn(async () => ({ ok: true as const, generationId: GEN }))
    const onStarted = vi.fn(async () => {})
    const results = await retryWaitingAdAutomations(client as never, { hasTime: () => true, onStarted, now }, {
      assessUsage: okUsage,
      execute,
      executeStory,
    })
    expect(execute).not.toHaveBeenCalled()
    expect(executeStory).toHaveBeenCalledWith(client, expect.objectContaining({
      claimedAt: FIRST_TRY,
      retrying: true,
      publisherId: PAYER,
      fields: expect.objectContaining({ type: 'story', confirmedRunCents: 844, instruction: 'Daily episodes of the crew.' }),
    }))
    expect(onStarted).toHaveBeenCalledOnce()
    expect(results).toEqual([{ automationId: AUTO, ok: true, status: 'started' }])
  })

  it('ENG-2397: leaves a waiting story unclaimed when the cycle lacks a story run\'s time', async () => {
    const { client, updates } = store({ waiting: [waitingRow({ output_type: 'story', ad_product_url: null })] })
    const executeStory = vi.fn()
    const results = await retryWaitingAdAutomations(client as never, {
      hasTime: () => true,
      hasStoryTime: () => false,
      onStarted: vi.fn(),
      now,
    }, { assessUsage: okUsage, executeStory })
    expect(executeStory).not.toHaveBeenCalled()
    expect(updates).toEqual([])
    expect(results).toEqual([{ automationId: AUTO, ok: false, reason: 'deferred_no_time' }])
  })

  it('retries with the same run key when Postgres returns the time as +00:00', async () => {
    const { client } = store({ waiting: [waitingRow({ ad_wait_started_at: '2026-11-22T09:00:05+00:00' })] })
    const execute = vi.fn(async () => ({ ok: true as const, generationId: GEN }))
    await retryWaitingAdAutomations(client as never, { hasTime: () => true, onStarted: vi.fn(async () => {}), now }, {
      assessUsage: okUsage,
      execute,
    })
    expect(execute).toHaveBeenCalledWith(client, expect.objectContaining({ claimedAt: FIRST_TRY, retrying: true }))
  })

  it('keeps waiting, quietly, when usage cannot be read just now', async () => {
    const { client, notes } = store({ waiting: [waitingRow()] })
    const execute = vi.fn()
    const results = await retryWaitingAdAutomations(client as never, { hasTime: () => true, onStarted: vi.fn(), now }, {
      assessUsage: async () => ({ ok: false as const, pause: false, kind: 'unread' as const, message: 'x' }),
      execute,
    })
    expect(execute).not.toHaveBeenCalled()
    expect(notes).toHaveLength(0)
    expect(results).toEqual([{ automationId: AUTO, ok: false, reason: 'usage_unread' }])
  })

  it('skips a row another tick already claimed', async () => {
    const { client } = store({ waiting: [waitingRow()], claimWins: false })
    const execute = vi.fn()
    const results = await retryWaitingAdAutomations(client as never, { hasTime: () => true, onStarted: vi.fn(), now }, {
      assessUsage: okUsage,
      execute,
    })
    expect(execute).not.toHaveBeenCalled()
    expect(results).toEqual([{ automationId: AUTO, ok: false, reason: 'already_claimed' }])
  })

  it('keeps waiting when there is still no free slot', async () => {
    const { client } = store({ waiting: [waitingRow()] })
    const execute = vi.fn(async () => ({ ok: false as const, videoLimit: true as const, claimedAt: FIRST_TRY, message: 'busy' }))
    const wait = vi.fn(async () => ({ waiting: true as const, nextAt: 'x', message: 'busy' }))
    const results = await retryWaitingAdAutomations(client as never, { hasTime: () => true, onStarted: vi.fn(), now }, {
      assessUsage: okUsage,
      execute,
      wait,
    })
    expect(wait).toHaveBeenCalledWith(client, expect.objectContaining({ automationId: AUTO, claimedAt: FIRST_TRY }))
    expect(results).toEqual([{ automationId: AUTO, ok: false, reason: 'waiting_for_video_slot' }])
  })

  it('stops waiting, without a bell, when the automation was paused meanwhile', async () => {
    const { client, updates, notes } = store({ waiting: [waitingRow({ status: 'paused' })] })
    const execute = vi.fn()
    const results = await retryWaitingAdAutomations(client as never, { hasTime: () => true, onStarted: vi.fn(), now }, { execute })
    expect(execute).not.toHaveBeenCalled()
    expect(updates[0]?.payload).toEqual({ ad_wait_started_at: null, ad_wait_next_at: null })
    expect(notes).toHaveLength(0)
    expect(results).toEqual([{ automationId: AUTO, ok: false, reason: 'wait_cleared' }])
  })

  it('leaves the row for the next minute when the tick is out of time', async () => {
    const { client, updates } = store({ waiting: [waitingRow()] })
    const execute = vi.fn()
    await retryWaitingAdAutomations(client as never, { hasTime: () => false, onStarted: vi.fn(), now }, { execute })
    expect(updates).toHaveLength(0)
    expect(execute).not.toHaveBeenCalled()
  })

  it('a run that keeps throwing ends after the hour with a plain bell', async () => {
    const { client, notes } = store({ waiting: [waitingRow()] })
    const execute = vi.fn(async () => { throw new Error('pooler down') })
    const late = () => new Date(new Date(FIRST_TRY).getTime() + AD_VIDEO_SLOT_GIVE_UP_MS + 1000)
    await retryWaitingAdAutomations(client as never, { hasTime: () => true, onStarted: vi.fn(), now: late }, {
      assessUsage: okUsage,
      execute,
    })
    expect(notes).toEqual([expect.objectContaining({ message: expect.stringContaining(AD_RETRY_FAILED_MESSAGE.slice(1)) })])
  })
})
