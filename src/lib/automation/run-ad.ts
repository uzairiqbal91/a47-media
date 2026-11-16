/**
 * One ad automation run. It quotes and charges through `make_ad`, saves the video
 * to that account's library, and never posts. Out of usage pauses the row so the
 * next minute does not try again.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { makeAd, type MakeAdDeps } from '@/lib/mcp/make-ad'
import { chooseAdBrandWorkspace, type AdBrandWorkspace } from '@/lib/mcp/ad-brand-workspace'
import type { AdAutomationFields } from '@/lib/automation/output-type'
import {
  chargeWorkspaceUsage,
  noteWorkspaceOutOfUsageSafely,
  resolveWorkspaceBilling,
  workspaceCanPay,
  type WorkspaceBilling,
} from '@/lib/usage/workspace-billing'

export const AD_OUT_OF_USAGE_MESSAGE =
  'This ad did not run. The workspace is out of usage, so the automation is paused. Nothing was charged.'

export const AD_UNPRICED_MESSAGE =
  'This ad did not run. It has no confirmed price, so it is paused. Save it again to confirm the price. Nothing was charged.'

export const AD_PRICE_CHANGED_MESSAGE =
  'This ad did not run. The price changed, so the automation is paused. Open it and save again to confirm the new price. Nothing was charged.'

export const AD_USAGE_UNREAD_MESSAGE =
  'This ad did not run. Usage could not be checked, so nothing was started.'

/** ENG-2114: the automation's workspace can't make ads yet. Paused, so the next run doesn't repeat it. */
export function adBrandLockedMessage(name: string): string {
  return `This ad did not run. ${name} is not set up yet: its voice has to be set up and approved before it can make ads, so the automation is paused. Nothing was charged.`
}

export const AD_BRAND_REFUSED_MESSAGE =
  'This ad did not run. The automation\'s owner can no longer make ads in this workspace, so the automation is paused. Nothing was charged.'

export const AD_BRAND_UNREAD_MESSAGE =
  'This ad did not run. The brand could not be read just now, so nothing was started. Nothing was charged.'

export const AD_NO_PAYER_MESSAGE =
  'This ad did not run. There is no usage account to charge, so the automation is paused. Nothing was charged.'

export type AdUsageDecision =
  | { ok: true; publisherId: string; billing: WorkspaceBilling }
  | {
      ok: false
      pause: true
      kind: 'out_of_usage'
      message: string
      billing: WorkspaceBilling
    }
  | { ok: false; pause: boolean; kind: 'unpriced' | 'unread' | 'no_payer'; message: string }

type UsageDeps = {
  resolveBilling?: typeof resolveWorkspaceBilling
  canPay?: typeof workspaceCanPay
  chargeUsage?: typeof chargeWorkspaceUsage
}

function runKey(automationId: string, claimedAt: string): string {
  const stamp = claimedAt.replace(/[^A-Za-z0-9_.:-]/g, '')
  const key = `ad-auto.${automationId}.${stamp}`
  return key.slice(0, 180)
}

export async function assessAdUsage(
  service: SupabaseClient,
  input: { workspaceId: string; ownerUserId: string; cents: number | null },
  deps: UsageDeps = {},
): Promise<AdUsageDecision> {
  if (input.cents == null || input.cents < 1) {
    return { ok: false, pause: true, kind: 'unpriced', message: AD_UNPRICED_MESSAGE }
  }
  const resolve = deps.resolveBilling ?? resolveWorkspaceBilling
  const canPay = deps.canPay ?? workspaceCanPay
  let billing: WorkspaceBilling
  try {
    billing = await resolve(service, { workspaceId: input.workspaceId, actorUserId: input.ownerUserId })
  } catch (error) {
    console.error('[automation] ad usage check failed', error instanceof Error ? error.message : 'unknown')
    return { ok: false, pause: false, kind: 'unread', message: AD_USAGE_UNREAD_MESSAGE }
  }
  if (billing.paidBy === 'client') {
    try {
      const covered = await canPay(service, billing, input.cents)
      if (!covered) {
        return { ok: false, pause: true, kind: 'out_of_usage', message: AD_OUT_OF_USAGE_MESSAGE, billing }
      }
    } catch (error) {
      console.error('[automation] ad usage check failed', error instanceof Error ? error.message : 'unknown')
      return { ok: false, pause: false, kind: 'unread', message: AD_USAGE_UNREAD_MESSAGE }
    }
    // A client workspace always has an account to charge; null here is a broken row.
    if (!billing.chargeTo) {
      return { ok: false, pause: true, kind: 'no_payer', message: AD_NO_PAYER_MESSAGE }
    }
    return { ok: true, publisherId: billing.chargeTo, billing }
  }
  // ENG-2082 (Andre 14 Nov): A47-paid workspaces run even when chargeTo is null. The library row
  // is owned by the charge account when one exists (unlimited actor), otherwise the workspace owner.
  // paid_by: a47 is recorded after a successful start (see executeAdAutomation).
  return { ok: true, publisherId: billing.chargeTo ?? input.ownerUserId, billing }
}

export async function pauseAdAutomation(client: SupabaseClient, automationId: string): Promise<void> {
  const { error } = await client
    .from('automations')
    .update({ status: 'paused', updated_at: new Date().toISOString() })
    .eq('id', automationId)
  if (error) console.error('[automation] ad pause failed', automationId, error.message)
}

async function bell(
  client: SupabaseClient,
  input: {
    automationId: string
    ownerUserId: string
    failed: boolean
    title: string
    message: string
  },
): Promise<void> {
  try {
    const { error } = await client.from('notifications').insert({
      publisher_id: input.ownerUserId,
      type: input.failed ? 'automation_failed' : 'automation_complete',
      title: input.title,
      message: input.message,
      related_automation_id: input.automationId,
    })
    if (error) console.error('[automation] ad bell failed', error.message)
  } catch (error) {
    console.error('[automation] ad bell failed', error instanceof Error ? error.message : 'unknown')
  }
}

/** Pause when the decision says so, email once when usage is gone, and ring the bell. */
export async function refuseAdAutomation(
  client: SupabaseClient,
  input: {
    automationId: string
    ownerUserId: string
    name: string
    decision: Exclude<AdUsageDecision, { ok: true }>
  },
): Promise<void> {
  if (input.decision.pause) await pauseAdAutomation(client, input.automationId)
  if (input.decision.kind === 'out_of_usage') {
    await noteWorkspaceOutOfUsageSafely(client, input.decision.billing, 'ad automations')
  }
  const name = input.name.trim() || 'Automation'
  await bell(client, {
    automationId: input.automationId,
    ownerUserId: input.ownerUserId,
    failed: true,
    title: 'Ad automation did not run',
    message: `"${name}" ${input.decision.message.charAt(0).toLowerCase()}${input.decision.message.slice(1)}`,
  })
}

/**
 * ENG-2094: a scheduled POST automation whose workspace has no House Lens can never write a draft.
 * Pause it and tell the owner once, the same way an ad that can't be paid for is refused, so it
 * doesn't skip silently every day. Turning it back on is refused until Brand Setup is done.
 */
export async function refusePostAutomationNoHouseLens(
  client: SupabaseClient,
  input: { automationId: string; ownerUserId: string; name: string; message: string },
): Promise<void> {
  await pauseAdAutomation(client, input.automationId)
  const name = input.name.trim() || 'Automation'
  await bell(client, {
    automationId: input.automationId,
    ownerUserId: input.ownerUserId,
    failed: true,
    title: 'Automation paused',
    message: `"${name}" did not run and is paused. ${input.message}`,
  })
}

export type AdRunResult =
  | { ok: true; generationId: string }
  | { ok: false; message: string }

export async function executeAdAutomation(
  service: SupabaseClient,
  input: {
    automationId: string
    ownerUserId: string
    /** ENG-2114: the automation's own workspace. The ad is made for, and filed under, that brand. */
    workspaceId: string
    name: string
    publisherId: string
    claimedAt: string
    fields: AdAutomationFields & { confirmedRunCents: number }
    /** From assessAdUsage — used to record paid_by: a47 after a successful start. */
    billing?: WorkspaceBilling
  },
  deps: {
    makeAd?: typeof makeAd
    makeAdDeps?: MakeAdDeps
    chargeUsage?: typeof chargeWorkspaceUsage
    chooseBrand?: typeof chooseAdBrandWorkspace
  } = {},
): Promise<AdRunResult> {
  const run = deps.makeAd ?? makeAd
  const key = runKey(input.automationId, input.claimedAt)

  // ENG-2114: the ad is for the automation's own workspace brand, checked as its owner (owner or staff),
  // before any quote or charge. The payer can be a client account that doesn't own the workspace.
  let brand: AdBrandWorkspace
  try {
    brand = await (deps.chooseBrand ?? chooseAdBrandWorkspace)(service, input.ownerUserId, input.workspaceId)
  } catch (error) {
    console.error('[automation] ad brand check failed', error instanceof Error ? error.message : 'unknown')
    brand = { ok: false, text: AD_BRAND_UNREAD_MESSAGE, isError: true, reason: 'unread' }
  }
  if (!brand.ok) {
    const message = brand.reason === 'locked'
      ? adBrandLockedMessage(brand.name)
      : brand.reason === 'refused' || brand.reason === 'ask'
        ? AD_BRAND_REFUSED_MESSAGE
        : AD_BRAND_UNREAD_MESSAGE
    // A read error is not the automation's fault: the next run tries again. A refusal would repeat.
    if (brand.reason !== 'unread') await pauseAdAutomation(service, input.automationId)
    await bell(service, {
      automationId: input.automationId,
      ownerUserId: input.ownerUserId,
      failed: true,
      title: 'Ad automation did not run',
      message: `"${input.name.trim() || 'Automation'}" ${message.charAt(0).toLowerCase()}${message.slice(1)}`,
    })
    return { ok: false, message }
  }
  const chosen = brand

  let started: Awaited<ReturnType<typeof makeAd>>
  try {
    started = await run(input.publisherId, {
      productUrl: input.fields.productUrl,
      count: 1,
      ...(input.fields.durationSec != null ? { durationSec: input.fields.durationSec } : {}),
      ...(input.fields.template ? { template: input.fields.template } : {}),
      ...(input.fields.style ? { style: input.fields.style } : {}),
      confirmedUsageCents: input.fields.confirmedRunCents,
      idempotencyKey: key,
      ...(chosen.workspaceId ? { workspaceId: chosen.workspaceId } : {}),
    }, { chooseBrand: async () => chosen, ...deps.makeAdDeps })
  } catch (error) {
    const message = 'This ad did not run. The ad could not be started. Nothing was posted.'
    console.error('[automation] ad run failed', error instanceof Error ? error.message : 'unknown')
    await bell(service, {
      automationId: input.automationId,
      ownerUserId: input.ownerUserId,
      failed: true,
      title: 'Ad automation did not run',
      message: `"${input.name}" ${message.charAt(0).toLowerCase()}${message.slice(1)}`,
    })
    return { ok: false, message }
  }

  const generationId = started.item?.id
  if (started.error || !generationId) {
    const text = started.text?.trim() || 'The ad did not start.'
    const priceChanged = text.includes('would use') && text.includes('confirmedUsageCents')
    const outOfUsage = /insufficient credits/i.test(text)
    const message = priceChanged
      ? AD_PRICE_CHANGED_MESSAGE
      : outOfUsage
        ? AD_OUT_OF_USAGE_MESSAGE
        : `This ad did not run. ${text}`
    if (priceChanged || outOfUsage) await pauseAdAutomation(service, input.automationId)
    await bell(service, {
      automationId: input.automationId,
      ownerUserId: input.ownerUserId,
      failed: true,
      title: 'Ad automation did not run',
      message: `"${input.name}" ${message.charAt(0).toLowerCase()}${message.slice(1)}`,
    })
    return { ok: false, message }
  }

  // ENG-2082: A47-paid runs are recorded on workspace_usage_events (paid_by: a47). chargeTo is
  // forced null so this write never double-deducts — make_ad already moved money when a charge
  // account existed; when chargeTo was null, chargeWorkspaceUsage only records (ENG-1144).
  if (input.billing?.paidBy === 'a47') {
    const charge = deps.chargeUsage ?? chargeWorkspaceUsage
    await charge(service, {
      billing: { ...input.billing, chargeTo: null },
      kind: 'media',
      cents: input.fields.confirmedRunCents,
      dedupeKey: key,
      description: `Ad automation: ${input.name.trim() || 'Automation'}`,
      relatedId: generationId,
    })
  }

  const { error } = await service
    .from('automations')
    .update({ last_result_id: generationId, updated_at: new Date().toISOString() })
    .eq('id', input.automationId)
  if (error) console.error('[automation] ad result was not saved', input.automationId, error.message)

  const name = input.name.trim() || 'Automation'
  await bell(service, {
    automationId: input.automationId,
    ownerUserId: input.ownerUserId,
    failed: false,
    title: 'Ad started',
    message: `"${name}" started an ad. It is in the library. Nothing was posted.`,
  })
  return { ok: true, generationId }
}
