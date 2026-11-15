import type { MakeAdDeps } from '@/lib/mcp/make-ad'
import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/usage/workspace-billing', () => ({
  noteWorkspaceOutOfUsageSafely: vi.fn(async () => undefined),
  resolveWorkspaceBilling: vi.fn(),
  workspaceCanPay: vi.fn(),
  chargeWorkspaceUsage: vi.fn(async () => ({ status: 'ok', paidBy: 'a47', a47Reason: 'test_workspace', chargedTo: null, cents: 0, alreadyCharged: false, usageRef: null })),
}))

import { chargeWorkspaceUsage, noteWorkspaceOutOfUsageSafely } from '@/lib/usage/workspace-billing'
import type { WorkspaceBilling } from '@/lib/usage/workspace-payer'
import {
  AD_NO_PAYER_MESSAGE,
  AD_OUT_OF_USAGE_MESSAGE,
  AD_PRICE_CHANGED_MESSAGE,
  AD_USAGE_UNREAD_MESSAGE,
  assessAdUsage,
  executeAdAutomation,
  refuseAdAutomation,
} from '@/lib/automation/run-ad'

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
        return { eq: async () => ({ error: null }) }
      },
      insert: async (payload: unknown) => {
        if (table === 'notifications') notes.push(payload)
        return { error: null }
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

beforeEach(() => vi.clearAllMocks())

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
    }), expect.objectContaining({ chooseBrand: expect.any(Function) }))
    // ENG-2071: an automation ad keeps the payer's own brand, as before, and is never asked "which brand?".
    const passed = (makeAd.mock.calls[0] as unknown[] | undefined)?.[2] as MakeAdDeps | undefined
    const chooseBrand = passed?.chooseBrand
    await expect(chooseBrand?.(PAYER, undefined)).resolves.toEqual({ ok: true, workspaceId: null, name: null })
    expect(updates[0]).toMatchObject({ last_result_id: GEN })
    expect(notes).toHaveLength(1)
    expect(notes[0]).toMatchObject({ type: 'automation_complete', title: 'Ad started' })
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
        name: 'Morning ad',
        publisherId: USER,
        claimedAt: '2026-11-13T09:00:00.000Z',
        fields,
        billing: a47,
      }, { makeAd, chargeUsage })
      expect(started).toEqual({ ok: true, generationId: GEN })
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
      await executeAdAutomation(client as never, {
        automationId: AUTO,
        ownerUserId: USER,
        name: 'Morning ad',
        publisherId: PAYER,
        claimedAt: '2026-11-13T09:00:00.000Z',
        fields,
        billing: billing(),
      }, {
        makeAd: async () => ({
          text: 'Started',
          item: { id: GEN, type: 'video' as const, status: 'processing', title: 'Ad' },
        }),
        chargeUsage,
      })
      expect(chargeUsage).not.toHaveBeenCalled()
    })
  })
})
