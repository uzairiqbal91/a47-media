/**
 * The minute cron claims a row so it is not picked again, but run_count moves only when
 * a run starts. An ad with no instruction still waits for the time budget.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NextRequest } from 'next/server'

const due = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }))
const lens = vi.hoisted(() => ({ result: { ok: true, lensId: 'lens-1', lensName: 'Master' } as Record<string, unknown> }))
const access = vi.hoisted(() => ({ answer: 'yes' }))
const ads = vi.hoisted(() => ({
  usage: { ok: false, pause: true, kind: 'out_of_usage', message: 'out', billing: {} } as Record<string, unknown>,
  started: { ok: false, message: 'no' } as Record<string, unknown>,
}))

vi.mock('@/lib/supabase/server', () => ({ createServiceClient: vi.fn() }))
vi.mock('@/lib/automation/scheduler', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/automation/scheduler')>()),
  getDueAutomations: vi.fn(async () => due.rows),
}))
vi.mock('@/lib/automation/agent-runner', () => ({
  runWorkspaceAgentTurn: vi.fn(async () => ({ ok: true, status: 'queued', draftProduced: false, taskId: 't', conversationId: 'c' })),
  DEFAULT_AGENT_TURN_CAPS: { maxWallClockMs: 30_000 },
}))
vi.mock('@/lib/automation/notify', () => ({ notifyAutomationOutcome: vi.fn() }))
vi.mock('@/lib/automation/run-ad', () => ({
  assessAdUsage: vi.fn(async () => ads.usage),
  executeAdAutomation: vi.fn(async () => ads.started),
  refuseAdAutomation: vi.fn(async () => undefined),
  noteAdRun: vi.fn(async () => undefined),
  OWNER_CANNOT_GENERATE_MESSAGE: 'review-only',
  AD_NO_PRODUCT_LINK_MESSAGE: 'This ad did not run. It has no product page, so nothing was started.',
  AD_NO_WORKSPACE_MESSAGE: 'This ad did not run. It has no workspace, so nothing was started.',
  POST_NO_INSTRUCTION_MESSAGE: 'This post did not run. It has no instruction, so nothing was started.',
  POST_NO_WORKSPACE_MESSAGE: 'This post did not run. It has no workspace, so nothing was started.',
  pauseRefusedAutomation: vi.fn(async () => undefined),
  retryWaitingAdAutomations: vi.fn(async () => []),
  waitForVideoSlot: vi.fn(async () => ({ waiting: true, nextAt: '2026-11-22T09:03:00.000Z', message: 'waiting' })),
}))
vi.mock('@/lib/automation/owner-may-run', () => ({ ownerMayRun: vi.fn(async () => access.answer) }))
vi.mock('@/lib/lens/approved-lens', () => ({
  findWorkspaceMasterLensId: vi.fn(async () => lens.result),
  NO_HOUSE_LENS_MESSAGE: 'This workspace has no House Lens yet. Finish Brand Setup first.',
}))

import { createServiceClient } from '@/lib/supabase/server'
import {
  AD_NO_PRODUCT_LINK_MESSAGE,
  assessAdUsage,
  executeAdAutomation,
  noteAdRun,
  refuseAdAutomation,
  pauseRefusedAutomation,
  POST_NO_INSTRUCTION_MESSAGE,
  retryWaitingAdAutomations,
  waitForVideoSlot,
} from '@/lib/automation/run-ad'
import { runWorkspaceAgentTurn } from '@/lib/automation/agent-runner'
import { ownerMayRun } from '@/lib/automation/owner-may-run'
import { findWorkspaceMasterLensId } from '@/lib/lens/approved-lens'
import { GET } from '@/app/api/cron/automation/route'

const AUTO = '99999999-9999-4999-8999-999999999999'
const WS = '22222222-2222-4222-8222-222222222222'

function client() {
  const updates: Array<Record<string, unknown>> = []
  const from = () => {
    const b: Record<string, unknown> = {}
    Object.assign(b, {
      update: (payload: Record<string, unknown>) => { updates.push(payload); return b },
      eq: () => b,
      is: () => b,
      select: async () => ({ data: [{ id: AUTO }], error: null }),
    })
    return b
  }
  return { value: { from } as never, updates }
}

function adRow(): Record<string, unknown> {
  return {
    id: AUTO,
    name: 'Morning ad',
    publisher_id: '11111111-1111-4111-8111-111111111111',
    client_workspace_id: WS,
    selection_criteria: {},
    output_type: 'ad',
    ad_product_url: 'https://shop.example/shoe',
    confirmed_run_cents: 858,
    last_run_at: null,
    run_count: 2,
  }
}

const send = () => GET(new NextRequest('http://localhost/api/cron/automation', {
  headers: { authorization: 'Bearer cron-test' },
}))

afterEach(() => {
  vi.restoreAllMocks()
})

beforeEach(() => {
  vi.clearAllMocks()
  process.env.CRON_SECRET = 'cron-test'
  vi.spyOn(Date, 'now').mockReturnValue(1_000)
  ads.usage = { ok: false, pause: true, kind: 'out_of_usage', message: 'out', billing: {} }
  ads.started = { ok: false, message: 'no' }
  access.answer = 'yes'
  lens.result = { ok: true, lensId: 'lens-1', lensName: 'Master' }
  const svc = client()
  vi.mocked(createServiceClient).mockResolvedValue(svc.value)
  due.rows = [adRow()]
  return svc
})

describe('automation cron cycle', () => {
  it('does not count a run that stops at the usage check', async () => {
    const svc = client()
    vi.mocked(createServiceClient).mockResolvedValue(svc.value)
    ads.usage = { ok: false, pause: true, kind: 'out_of_usage', message: 'out', billing: {} }
    const res = await send()
    expect(res.status).toBe(200)
    expect(svc.updates).toEqual([expect.objectContaining({ last_run_at: expect.any(String) })])
    expect(svc.updates[0]).not.toHaveProperty('run_count')
    expect(refuseAdAutomation).toHaveBeenCalledOnce()
    expect(executeAdAutomation).not.toHaveBeenCalled()
  })

  it('counts a run only after the ad starts', async () => {
    const svc = client()
    vi.mocked(createServiceClient).mockResolvedValue(svc.value)
    ads.usage = { ok: true, publisherId: 'payer' }
    ads.started = { ok: true, generationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }
    const res = await send()
    expect(res.status).toBe(200)
    expect(svc.updates[0]).not.toHaveProperty('run_count')
    expect(svc.updates[1]).toMatchObject({ run_count: 3 })
  })

  it('ENG-2243: an ad refused by the videos-at-once limit waits, from its own first try, and is not counted', async () => {
    const svc = client()
    vi.mocked(createServiceClient).mockResolvedValue(svc.value)
    ads.usage = { ok: true, publisherId: 'payer' }
    ads.started = { ok: false, videoLimit: true, claimedAt: '2026-11-22T09:00:05.000Z', message: 'busy' }
    const res = await send()
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({
      results: [{ automationId: AUTO, ok: false, reason: 'waiting_for_video_slot' }],
    })
    expect(waitForVideoSlot).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
      automationId: AUTO,
      claimedAt: '2026-11-22T09:00:05.000Z',
    }))
    expect(svc.updates).toHaveLength(1)
    expect(svc.updates[0]).not.toHaveProperty('run_count')
  })

  it('ENG-2243: retries waiting ads first, even when nothing is due', async () => {
    due.rows = []
    vi.mocked(retryWaitingAdAutomations).mockResolvedValueOnce([{ automationId: AUTO, ok: true, status: 'started' }])
    const res = await send()
    await expect(res.json()).resolves.toMatchObject({ executed: 1, succeeded: 1 })
    expect(retryWaitingAdAutomations).toHaveBeenCalledOnce()
  })

  it('leaves an ad unclaimed when the time budget is already spent', async () => {
    const svc = client()
    vi.mocked(createServiceClient).mockResolvedValue(svc.value)
    const now = vi.spyOn(Date, 'now')
    now.mockReset()
    let cycleClock = false
    // Vitest's console wrapper also calls Date.now. Only a call whose first frame is the route
    // moves the clock: the cycle start stays at 0 and the budget check sees 300s already elapsed.
    now.mockImplementation(() => {
      const caller = (new Error().stack ?? '')
        .split('\n')
        .slice(2)
        .find((line) => !line.includes('@vitest') && !line.includes('node_modules'))
      if (!caller?.includes('api/cron/automation/route.ts')) return 0
      if (!cycleClock) {
        cycleClock = true
        return 0
      }
      return 300_000
    })
    const res = await send()
    expect(res.status).toBe(200)
    await expect(res.json()).resolves.toMatchObject({ executed: 0 })
    expect(svc.updates).toHaveLength(0)
    expect(executeAdAutomation).not.toHaveBeenCalled()
  })

  describe('an ad with no product link', () => {
    function pageClient(website: string | null) {
      const updates: Array<Record<string, unknown>> = []
      const from = (table: string) => {
        if (table === 'client_workspaces') {
          const query = {
            select: () => query,
            eq: () => query,
            maybeSingle: async () => ({ data: { website_url: website }, error: null }),
          }
          return query
        }
        const builder: Record<string, unknown> = {}
        Object.assign(builder, {
          update: (payload: Record<string, unknown>) => { updates.push(payload); return builder },
          eq: () => builder,
          is: () => builder,
          select: async () => ({ data: [{ id: AUTO }], error: null }),
        })
        return builder
      }
      return { value: { from } as never, updates }
    }

    it('runs from the brand website and does not write that website onto the automation', async () => {
      const svc = pageClient('https://brand.example/page')
      vi.mocked(createServiceClient).mockResolvedValue(svc.value)
      due.rows = [{ ...adRow(), ad_product_url: null }]
      ads.usage = { ok: true, publisherId: 'payer', billing: {} }
      ads.started = { ok: true, generationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }
      const res = await send()
      expect(res.status).toBe(200)
      expect(executeAdAutomation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        fields: expect.objectContaining({ productUrl: 'https://brand.example/page' }),
      }))
      expect(svc.updates.some((row) => 'ad_product_url' in row)).toBe(false)
    })

    it('refuses before any charge when the brand has no website either', async () => {
      const svc = pageClient(null)
      vi.mocked(createServiceClient).mockResolvedValue(svc.value)
      due.rows = [{ ...adRow(), ad_product_url: '' }]
      ads.usage = { ok: true, publisherId: 'payer', billing: {} }
      const res = await send()
      expect(res.status).toBe(200)
      await expect(res.json()).resolves.toMatchObject({
        results: [{ automationId: AUTO, ok: false, reason: 'no_product_link' }],
      })
      expect(assessAdUsage).not.toHaveBeenCalled()
      expect(executeAdAutomation).not.toHaveBeenCalled()
      expect(noteAdRun).toHaveBeenCalledWith(expect.anything(), AUTO, AD_NO_PRODUCT_LINK_MESSAGE)
    })

    it('ENG-2351: a claimed skip writes a visible reason', async () => {
      const svc = client()
      vi.mocked(createServiceClient).mockResolvedValue(svc.value)
      due.rows = [{ ...adRow(), output_type: 'post', selection_criteria: {} }]
      const res = await send()
      await expect(res.json()).resolves.toMatchObject({
        results: [{ automationId: AUTO, ok: false, reason: 'no_instruction' }],
      })
      expect(noteAdRun).toHaveBeenCalledWith(expect.anything(), AUTO, POST_NO_INSTRUCTION_MESSAGE)
    })
  })

  describe('ENG-2094 a post automation needs a House Lens', () => {
    const postRow = () => ({ ...adRow(), name: 'Daily note', output_type: 'post', selection_criteria: { instruction: 'Write a daily note.' } })

    it('pauses and tells the owner when the workspace has no House Lens, without starting a turn', async () => {
      const svc = client()
      vi.mocked(createServiceClient).mockResolvedValue(svc.value)
      due.rows = [postRow()]
      lens.result = { ok: true, lensId: null, lensName: null }
      const res = await send()
      expect(res.status).toBe(200)
      expect(svc.updates).toEqual([expect.objectContaining({ last_run_at: expect.any(String) })])
      expect(pauseRefusedAutomation).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        automationId: AUTO,
        name: 'Daily note',
        message: 'This workspace has no House Lens yet. Finish Brand Setup first.',
      }))
      expect(runWorkspaceAgentTurn).not.toHaveBeenCalled()
    })

    it('leaves the row unclaimed when the lens read fails, so the next minute retries', async () => {
      const svc = client()
      vi.mocked(createServiceClient).mockResolvedValue(svc.value)
      due.rows = [postRow()]
      lens.result = { ok: false }
      const res = await send()
      expect(res.status).toBe(200)
      expect(svc.updates).toEqual([])
      expect(pauseRefusedAutomation).not.toHaveBeenCalled()
      expect(runWorkspaceAgentTurn).not.toHaveBeenCalled()
    })

    it('runs as before when the lens is there', async () => {
      const svc = client()
      vi.mocked(createServiceClient).mockResolvedValue(svc.value)
      due.rows = [postRow()]
      await send()
      expect(runWorkspaceAgentTurn).toHaveBeenCalledOnce()
      // ENG-2451: a cron run is kept as scheduled.
      expect(runWorkspaceAgentTurn).toHaveBeenCalledWith(expect.objectContaining({ startedBy: { via: 'schedule' } }))
      expect(pauseRefusedAutomation).not.toHaveBeenCalled()
    })

    it('never reads the lens for an ad', async () => {
      const svc = client()
      vi.mocked(createServiceClient).mockResolvedValue(svc.value)
      due.rows = [adRow()]
      await send()
      expect(findWorkspaceMasterLensId).not.toHaveBeenCalled()
    })
  })

  describe('ENG-2377 the owner must be allowed to generate on every scheduled run', () => {
    const post = () => ({ ...adRow(), name: 'Daily note', output_type: 'post', selection_criteria: { instruction: 'Write a daily note.' } })

    it.each([['post', post], ['ad', adRow]] as const)('a review-only owner\'s %s never runs: paused, and the owner is told once', async (_kind, row) => {
      const svc = client()
      vi.mocked(createServiceClient).mockResolvedValue(svc.value)
      due.rows = [row()]
      access.answer = 'review_only'
      const res = await send()
      await expect(res.json()).resolves.toMatchObject({ results: [{ automationId: AUTO, ok: false, reason: 'owner_review_only' }] })
      expect(ownerMayRun).toHaveBeenCalledWith(expect.anything(), '11111111-1111-4111-8111-111111111111', WS)
      // Claimed once, so it is not picked again every minute.
      expect(svc.updates).toEqual([{ last_run_at: expect.any(String) }])
      expect(pauseRefusedAutomation).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({ automationId: AUTO, message: 'review-only' }))
      expect(runWorkspaceAgentTurn).not.toHaveBeenCalled()
      expect(assessAdUsage).not.toHaveBeenCalled()
      expect(executeAdAutomation).not.toHaveBeenCalled()
    })

    it.each([['post', post], ['ad', adRow]] as const)('a %s whose owner could not be checked runs nothing and stays for the next minute', async (_kind, row) => {
      const svc = client()
      vi.mocked(createServiceClient).mockResolvedValue(svc.value)
      due.rows = [row()]
      access.answer = 'unreadable'
      const res = await send()
      await expect(res.json()).resolves.toMatchObject({ results: [{ automationId: AUTO, ok: false, reason: 'owner_access_unreadable' }] })
      expect(svc.updates).toEqual([])
      expect(pauseRefusedAutomation).not.toHaveBeenCalled()
      expect(runWorkspaceAgentTurn).not.toHaveBeenCalled()
      expect(executeAdAutomation).not.toHaveBeenCalled()
    })

    it('one refused row does not stop the next', async () => {
      due.rows = [post(), post()]
      vi.mocked(ownerMayRun).mockResolvedValueOnce('review_only')
      await send()
      expect(runWorkspaceAgentTurn).toHaveBeenCalledOnce()
    })
  })

  describe('ENG-2438 a held-up scheduled slot says why', () => {
    const slotRow = (over: Record<string, unknown> = {}) => ({
      ...adRow(),
      name: 'Daily carousel',
      output_type: 'post',
      selection_criteria: { instruction: 'Make a carousel.' },
      schedule_type: 'daily',
      schedule_time: '06:15:00',
      timezone: 'Asia/Kuala_Lumpur',
      last_run_at: '2026-11-26T09:08:43.843Z',
      ...over,
    })
    const WAITING = 'Scheduled run for 06:15 on 27 Nov (Asia/Kuala_Lumpur) is waiting: the brand voice could not be read.'
      + ' It tries again every minute until 07:15.'

    afterEach(() => {
      vi.useRealTimers()
    })

    it('a slot whose lens read fails stays unclaimed and notes why', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-26T22:15:50Z') })
      const svc = client()
      vi.mocked(createServiceClient).mockResolvedValue(svc.value)
      due.rows = [slotRow()]
      lens.result = { ok: false }
      await send()
      expect(svc.updates).toEqual([{ last_run_note: WAITING }])
      expect(runWorkspaceAgentTurn).not.toHaveBeenCalled()
    })

    it('the same slot, claimed later, says it started late and why', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-26T22:31:50Z') })
      const svc = client()
      vi.mocked(createServiceClient).mockResolvedValue(svc.value)
      due.rows = [slotRow({ last_run_note: WAITING })]
      await send()
      expect(svc.updates[0]).toMatchObject({ last_run_at: '2026-11-26T22:31:50.000Z' })
      expect(svc.updates[1]).toEqual({
        last_run_note: 'Scheduled run for 06:15 on 27 Nov (Asia/Kuala_Lumpur) started late, at 06:31: the brand voice could not be read.',
      })
      expect(runWorkspaceAgentTurn).toHaveBeenCalledOnce()
    })

    it('an on-time run leaves no slot note behind and writes nothing extra', async () => {
      vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-26T22:15:50Z') })
      const svc = client()
      vi.mocked(createServiceClient).mockResolvedValue(svc.value)
      due.rows = [slotRow()]
      await send()
      expect(svc.updates[0]).toMatchObject({ last_run_at: '2026-11-26T22:15:50.000Z' })
      expect(svc.updates.some((u) => 'last_run_note' in u)).toBe(false)
    })
  })
})
