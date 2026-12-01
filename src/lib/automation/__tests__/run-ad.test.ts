import type { MakeAdDeps } from '@/lib/mcp/make-ad'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/usage/workspace-billing', () => ({
  noteWorkspaceOutOfUsageSafely: vi.fn(async () => undefined),
  resolveWorkspaceBilling: vi.fn(),
  workspaceCanPay: vi.fn(),
  chargeWorkspaceUsage: vi.fn(async () => ({ status: 'ok', paidBy: 'a47', a47Reason: 'test_workspace', chargedTo: null, cents: 0, alreadyCharged: false, usageRef: null })),
}))

vi.mock('@/lib/mcp/ad-brand-workspace', () => ({
  chooseAdBrandWorkspace: vi.fn(),
}))

import { chooseAdBrandWorkspace } from '@/lib/mcp/ad-brand-workspace'
import { chargeWorkspaceUsage, noteWorkspaceOutOfUsageSafely } from '@/lib/usage/workspace-billing'
import type { WorkspaceBilling } from '@/lib/usage/workspace-payer'
import {
  AD_BRAND_REFUSED_MESSAGE,
  AD_BRAND_UNREAD_MESSAGE,
  AD_NO_PAYER_MESSAGE,
  AD_OUT_OF_USAGE_MESSAGE,
  AD_PRICE_CHANGED_MESSAGE,
  AD_USAGE_UNREAD_MESSAGE,
  adBrandLockedMessage,
  assessAdUsage,
  executeAdAutomation,
  OWNER_CANNOT_GENERATE_MESSAGE,
  pauseRefusedAutomation,
  refuseAdAutomation,
} from '@/lib/automation/run-ad'
import { dueScheduledSlot } from '@/lib/automation/scheduler'

const AUTO = '99999999-9999-4999-8999-999999999999'
const USER = '11111111-1111-4111-8111-111111111111'
const WS = '22222222-2222-4222-8222-222222222222'
const PAYER = '33333333-3333-4333-8333-333333333333'
const GEN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'

function billing(overrides: Partial<WorkspaceBilling> = {}): WorkspaceBilling {
  return {
    workspaceId: WS,
    paidBy: 'client',
    a47Reason: null,
    billingPublisherId: PAYER,
    chargeTo: PAYER,
    actorUserId: USER,
    actorIsStaff: true,
    actorHasUnlimitedUsage: false,
    ...overrides,
  }
}

function store() {
  const updates: unknown[] = []
  const notes: unknown[] = []
  const client = {
    from: (table: string) => ({
      update: (payload: unknown) => {
        updates.push(payload)
        const result = { error: null, data: [{ id: AUTO }] }
        const chain = {
          eq: () => chain,
          select: async () => result,
          then: (resolve: (value: unknown) => void) => resolve(result),
        }
        return chain
      },
      insert: async (payload: unknown) => {
        if (table === 'notifications') notes.push(payload)
        return { error: null }
      },
      select: () => {
        const chain = {
          eq: () => chain,
          maybeSingle: async () => ({ data: { ad_wait_started_at: null }, error: null }),
        }
        return chain
      },
    }),
  }
  return { client, updates, notes }
}

const fields = {
  productUrl: 'https://shop.example/shoe',
  template: null,
  style: null,
  durationSec: 15,
  confirmedRunCents: 450,
}

const BRAND = { ok: true as const, workspaceId: WS, name: 'Kettle & Co' }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(chooseAdBrandWorkspace).mockResolvedValue(BRAND)
})

describe('ad automation run', () => {
  it('pauses and rings the bell when the workspace is out of usage, and does not start the ad', async () => {
    const { client, updates, notes } = store()
    const makeAd = vi.fn()
    const decision = await assessAdUsage(client as never, {
      workspaceId: WS,
      ownerUserId: USER,
      cents: 450,
    }, {
      resolveBilling: async () => billing(),
      canPay: async () => false,
    })
    expect(decision.ok).toBe(false)
    if (decision.ok) return
    await refuseAdAutomation(client as never, {
      automationId: AUTO,
      ownerUserId: USER,
      name: 'Morning ad',
      decision,
    })
    expect(makeAd).not.toHaveBeenCalled()
    expect(decision).toMatchObject({ kind: 'out_of_usage', pause: true, message: AD_OUT_OF_USAGE_MESSAGE })
    expect(updates[0]).toMatchObject({ status: 'paused' })
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ type: 'automation_failed', title: 'Ad automation did not run' })
    expect(noteWorkspaceOutOfUsageSafely).toHaveBeenCalledOnce()
  })

  it('does not pause when the usage check itself fails', async () => {
    const decision = await assessAdUsage({} as never, {
      workspaceId: WS,
      ownerUserId: USER,
      cents: 450,
    }, {
      resolveBilling: async () => { throw new Error('pooler down') },
    })
    expect(decision).toMatchObject({ ok: false, pause: false, kind: 'unread', message: AD_USAGE_UNREAD_MESSAGE })
  })

  it('starts through make_ad with the confirmed cents and stores the library id', async () => {
    const { client, updates, notes } = store()
    const makeAd = vi.fn(async () => ({
      text: 'Started',
      item: { id: GEN, type: 'video' as const, status: 'processing', title: 'Ad' },
    }))
    const started = await executeAdAutomation(client as never, {
      automationId: AUTO,
      ownerUserId: USER,
      workspaceId: WS,
      name: 'Morning ad',
      publisherId: PAYER,
      claimedAt: '2026-11-13T09:00:00.000Z',
      fields,
    }, { makeAd })
    expect(started).toEqual({ ok: true, generationId: GEN })
    expect(makeAd).toHaveBeenCalledWith(PAYER, expect.objectContaining({
      productUrl: fields.productUrl,
      count: 1,
      durationSec: 15,
      confirmedUsageCents: 450,
      idempotencyKey: expect.stringMatching(/^ad-auto\./),
      workspaceId: WS,
    }), expect.objectContaining({ chooseBrand: expect.any(Function) }))
    // ENG-2114: the ad is for the automation's own workspace brand, checked as its owner, not the payer.
    expect(chooseAdBrandWorkspace).toHaveBeenCalledWith(client, USER, WS)
    const passed = (makeAd.mock.calls[0] as unknown[] | undefined)?.[2] as MakeAdDeps | undefined
    await expect(passed?.chooseBrand?.(PAYER, undefined)).resolves.toEqual(BRAND)
    expect(updates[0]).toMatchObject({ last_result_id: GEN })
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ type: 'automation_complete', title: 'Ad started' })
  })

  it('ENG-2475: saving the result is not an edit, so a Run now 30 min before the slot still takes it', async () => {
    // Stem & Sunday Reel 1 on 1 Dec: Run now at 05:00:13 UTC, slot 10:30 Karachi (05:30 UTC). The result write
    // used to set `updated_at`, so the 05:30 slot read the Run now as "before the last edit" and made a second Reel.
    const { client, updates } = store()
    const makeAd = vi.fn(async () => ({
      text: 'Started',
      item: { id: GEN, type: 'video' as const, status: 'processing', title: 'Ad' },
    }))
    const claimedAt = '2026-12-01T05:00:13.000Z'
    // The result is saved a few seconds after the claim, as on production, so an `updated_at` there lands before the slot.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-12-01T05:00:20.000Z'))
    try {
      await executeAdAutomation(client as never, {
        automationId: AUTO,
        ownerUserId: USER,
        workspaceId: WS,
        name: 'Reel 1',
        publisherId: PAYER,
        claimedAt,
        fields,
      }, { makeAd })
    } finally {
      vi.useRealTimers()
    }
    for (const update of updates) expect(update).not.toHaveProperty('updated_at')
    const row = Object.assign({
      schedule_type: 'daily',
      schedule_time: '10:30:00',
      timezone: 'Asia/Karachi',
      created_at: '2026-11-24T08:37:00.000Z',
      updated_at: '2026-11-30T05:31:04.167Z',
      last_run_at: claimedAt,
    }, ...(updates as object[]))
    expect(dueScheduledSlot(row, new Date('2026-12-01T05:30:50.000Z'))).toBeNull()
  })

  it('ENG-2158: passes the saved Reel mode and the instruction to make_ad, and checks the owner is staff', async () => {
    const { client } = store()
    const makeAd = vi.fn(async () => ({
      text: 'Started',
      item: { id: GEN, type: 'video' as const, status: 'processing', title: 'Reel' },
    }))
    const instruction = 'Hands only, no faces. One shot per step: sift, pour, whisk. No prices.'
    const started = await executeAdAutomation(client as never, {
      automationId: AUTO,
      ownerUserId: USER,
      workspaceId: WS,
      name: 'Slow Green Reel',
      publisherId: PAYER,
      claimedAt: '2026-11-13T09:00:00.000Z',
      fields: { ...fields, mode: 'reel', instruction: `  ${instruction}  ` },
    }, { makeAd })
    expect(started).toEqual({ ok: true, generationId: GEN })
    expect(makeAd).toHaveBeenCalledWith(PAYER, expect.objectContaining({
      mode: 'reel',
      instruction,
      confirmedUsageCents: 450,
    }), expect.objectContaining({ lookupActor: expect.any(Function) }))
    const input = (makeAd.mock.calls[0] as unknown[] | undefined)?.[1] as Record<string, unknown> | undefined
    expect(input).not.toHaveProperty('fromChat')
  })

  it('ENG-2158: an ad with no instruction is sent exactly as before', async () => {
    const { client } = store()
    const makeAd = vi.fn(async () => ({
      text: 'Started',
      item: { id: GEN, type: 'video' as const, status: 'processing', title: 'Ad' },
    }))
    await executeAdAutomation(client as never, {
      automationId: AUTO,
      ownerUserId: USER,
      workspaceId: WS,
      name: 'Morning ad',
      publisherId: PAYER,
      claimedAt: '2026-11-13T09:00:00.000Z',
      fields: { ...fields, mode: 'ad', instruction: null },
    }, { makeAd })
    const input = (makeAd.mock.calls[0] as unknown[] | undefined)?.[1] as Record<string, unknown> | undefined
    const passed = (makeAd.mock.calls[0] as unknown[] | undefined)?.[2] as Record<string, unknown> | undefined
    expect(input).not.toHaveProperty('mode')
    expect(input).not.toHaveProperty('instruction')
    expect(passed).not.toHaveProperty('lookupActor')
  })

  it('pauses when the live price no longer matches the confirmed cents', async () => {
    const { client, updates, notes } = store()
    const makeAd = vi.fn(async () => ({
      text: 'This ad would use $9.00. Say yes to start. confirmedUsageCents: 900. Nothing is posted.',
      error: true,
    }))
    const started = await executeAdAutomation(client as never, {
      automationId: AUTO,
      ownerUserId: USER,
      workspaceId: WS,
      name: 'Morning ad',
      publisherId: PAYER,
      claimedAt: '2026-11-13T09:00:00.000Z',
      fields,
    }, { makeAd })
    expect(started).toEqual({ ok: false, message: AD_PRICE_CHANGED_MESSAGE })
    expect(makeAd).toHaveBeenCalledOnce()
    expect(updates[0]).toMatchObject({ status: 'paused' })
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ type: 'automation_failed', title: 'Ad automation did not run' })
  })

  it('rings the bell once when the ad cannot be started', async () => {
    const { client, notes } = store()
    const started = await executeAdAutomation(client as never, {
      automationId: AUTO,
      ownerUserId: USER,
      workspaceId: WS,
      name: 'Morning ad',
      publisherId: PAYER,
      claimedAt: '2026-11-13T09:00:00.000Z',
      fields,
    }, { makeAd: async () => { throw new Error('provider down') } })
    expect(started.ok).toBe(false)
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ type: 'automation_failed' })
  })

  describe('ENG-2082 A47-paid workspaces', () => {
    it('allows an A47-paid run when chargeTo is null, using the workspace owner as library publisher', async () => {
      const decision = await assessAdUsage({} as never, {
        workspaceId: WS,
        ownerUserId: USER,
        cents: 450,
      }, {
        resolveBilling: async () => billing({
          paidBy: 'a47',
          a47Reason: 'test_workspace',
          billingPublisherId: null,
          chargeTo: null,
        }),
      })
      expect(decision).toEqual({
        ok: true,
        publisherId: USER,
        billing: expect.objectContaining({ paidBy: 'a47', chargeTo: null, a47Reason: 'test_workspace' }),
      })
    })

    it('allows an A47-paid run when chargeTo is an unlimited actor', async () => {
      const decision = await assessAdUsage({} as never, {
        workspaceId: WS,
        ownerUserId: USER,
        cents: 450,
      }, {
        resolveBilling: async () => billing({
          paidBy: 'a47',
          a47Reason: 'no_billing_account',
          billingPublisherId: null,
          chargeTo: USER,
          actorHasUnlimitedUsage: true,
        }),
      })
      expect(decision).toMatchObject({ ok: true, publisherId: USER })
    })

    it('still refuses a client-paid workspace with no charge account', async () => {
      const decision = await assessAdUsage({} as never, {
        workspaceId: WS,
        ownerUserId: USER,
        cents: 450,
      }, {
        resolveBilling: async () => billing({ chargeTo: null, billingPublisherId: null }),
        canPay: async () => true,
      })
      expect(decision).toMatchObject({ ok: false, pause: true, kind: 'no_payer', message: AD_NO_PAYER_MESSAGE })
    })

    it('records paid_by: a47 after a successful A47-paid start, without a second deduct', async () => {
      const { client } = store()
      const makeAd = vi.fn(async () => ({
        text: 'Started',
        item: { id: GEN, type: 'video' as const, status: 'processing', title: 'Ad' },
      }))
      const chargeUsage = vi.fn(async () => ({
        status: 'ok' as const,
        paidBy: 'a47' as const,
        a47Reason: 'test_workspace' as const,
        chargedTo: null,
        cents: 0,
        alreadyCharged: false,
        usageRef: null,
      }))
      const a47 = billing({
        paidBy: 'a47',
        a47Reason: 'test_workspace',
        billingPublisherId: null,
        chargeTo: null,
      })
      const started = await executeAdAutomation(client as never, {
        automationId: AUTO,
        ownerUserId: USER,
        workspaceId: WS,
        name: 'Morning ad',
        publisherId: USER,
        claimedAt: '2026-11-13T09:00:00.000Z',
        fields,
        billing: a47,
      }, { makeAd, chargeUsage })
      expect(started).toEqual({ ok: true, generationId: GEN })
      // ENG-2470: the start itself takes nothing from the owner.
      expect((makeAd.mock.calls[0] as unknown as unknown[])[3]).toEqual({ a47Pays: true, a47PaysWorkspaceId: WS })
      expect(chargeUsage).toHaveBeenCalledWith(client, expect.objectContaining({
        billing: expect.objectContaining({ paidBy: 'a47', chargeTo: null }),
        kind: 'media',
        cents: 450,
        relatedId: GEN,
        dedupeKey: expect.stringMatching(/^ad-auto\./),
      }))
      expect(chargeWorkspaceUsage).not.toHaveBeenCalled()
    })

    it('does not write a workspace usage event for a client-paid start', async () => {
      const { client } = store()
      const chargeUsage = vi.fn()
      const makeAd = vi.fn(async () => ({
        text: 'Started',
        item: { id: GEN, type: 'video' as const, status: 'processing', title: 'Ad' },
      }))
      await executeAdAutomation(client as never, {
        automationId: AUTO,
        ownerUserId: USER,
        workspaceId: WS,
        name: 'Morning ad',
        publisherId: PAYER,
        claimedAt: '2026-11-13T09:00:00.000Z',
        fields,
        billing: billing(),
      }, {
        makeAd,
        chargeUsage,
      })
      expect(chargeUsage).not.toHaveBeenCalled()
      // The client pays through the start itself (no A47 waiver).
      expect((makeAd.mock.calls[0] as unknown as unknown[])[3]).toBeUndefined()
    })
  })

  describe('ENG-2114 the automation workspace brand', () => {
    const run = (client: unknown, makeAd: ReturnType<typeof vi.fn>) => executeAdAutomation(client as never, {
      automationId: AUTO,
      ownerUserId: USER,
      workspaceId: WS,
      name: 'Morning ad',
      publisherId: PAYER,
      claimedAt: '2026-11-13T09:00:00.000Z',
      fields,
    }, { makeAd: makeAd as never })

    it('pauses a locked brand with a plain message, before make_ad and with no charge', async () => {
      vi.mocked(chooseAdBrandWorkspace).mockResolvedValueOnce({ ok: false, text: 'x', isError: false, reason: 'locked', name: 'Kettle & Co' })
      const { client, updates, notes } = store()
      const makeAd = vi.fn()
      await expect(run(client, makeAd)).resolves.toEqual({ ok: false, message: adBrandLockedMessage('Kettle & Co') })
      expect(makeAd).not.toHaveBeenCalled()
      expect(updates[0]).toMatchObject({ status: 'paused' })
      expect(notes).toHaveLength(1)
      expect(notes[0]).toMatchObject({ type: 'automation_failed', message: expect.stringContaining('Kettle & Co is not set up yet') })
    })

    it('pauses when the owner may no longer use the workspace', async () => {
      vi.mocked(chooseAdBrandWorkspace).mockResolvedValueOnce({ ok: false, text: 'x', isError: false, reason: 'refused' })
      const { client, updates } = store()
      const makeAd = vi.fn()
      await expect(run(client, makeAd)).resolves.toEqual({ ok: false, message: AD_BRAND_REFUSED_MESSAGE })
      expect(makeAd).not.toHaveBeenCalled()
      expect(updates[0]).toMatchObject({ status: 'paused' })
    })

    it('ENG-2351: a paused skip writes the reason on the automation card', async () => {
      const { client, updates } = store()
      await pauseRefusedAutomation(client as never, {
        automationId: AUTO,
        ownerUserId: USER,
        name: 'Morning ad',
        message: OWNER_CANNOT_GENERATE_MESSAGE,
      })
      expect(updates).toEqual([
        expect.objectContaining({ status: 'paused' }),
        { last_run_note: OWNER_CANNOT_GENERATE_MESSAGE },
      ])
    })

    it('does not pause when the brand could not be read, or the check throws', async () => {
      vi.mocked(chooseAdBrandWorkspace)
        .mockResolvedValueOnce({ ok: false, text: 'x', isError: true, reason: 'unread' })
        .mockRejectedValueOnce(new Error('pooler down'))
      for (let attempt = 0; attempt < 2; attempt += 1) {
        const { client, updates, notes } = store()
        const makeAd = vi.fn()
        await expect(run(client, makeAd)).resolves.toEqual({ ok: false, message: AD_BRAND_UNREAD_MESSAGE })
        expect(makeAd).not.toHaveBeenCalled()
        // Only the card note is written; the automation is not paused.
        expect(updates).toEqual([{ last_run_note: AD_BRAND_UNREAD_MESSAGE }, { ad_wait_started_at: null, ad_wait_next_at: null }])
        expect(notes).toHaveLength(1)
      }
    })
  })
})
