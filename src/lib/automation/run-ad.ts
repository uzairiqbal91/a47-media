/**
 * One ad automation run. It quotes and charges through `make_ad`, saves the video
 * to that account's library, and never posts. Out of usage pauses the row so the
 * next minute does not try again.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { failParkedAdVideo } from '@/lib/ads/park-forced-ad-video'
import { makeAd, type MakeAdDeps } from '@/lib/mcp/make-ad'
import { chooseAdBrandWorkspace, type AdBrandWorkspace } from '@/lib/mcp/ad-brand-workspace'
import { readAutomationOutput, type AdAutomationFields } from '@/lib/automation/output-type'
import { countActiveVideos, maxConcurrentVideos } from '@/lib/ai/video-active-cap'
import { mcpToolActorForPublisher } from '@/lib/mcp/tool-access'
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

export const AD_NO_PRODUCT_LINK_MESSAGE =
  'This ad did not run. It has no product page, so nothing was started.'

export const AD_NO_WORKSPACE_MESSAGE =
  'This ad did not run. It has no workspace, so nothing was started.'

export const POST_NO_INSTRUCTION_MESSAGE =
  'This post did not run. It has no instruction, so nothing was started.'

export const POST_NO_WORKSPACE_MESSAGE =
  'This post did not run. It has no workspace, so nothing was started.'

/** ENG-2243: how long a run refused by the "videos at once" limit waits before it tries again. */
export const AD_VIDEO_SLOT_RETRY_MS = 3 * 60 * 1000
/** ENG-2243: after this long without a free slot, the run gives up and says why. */
export const AD_VIDEO_SLOT_GIVE_UP_MS = 60 * 60 * 1000

export function adVideoSlotGaveUpMessage(limit: number): string {
  return `This ad did not run. The account was already making ${limit} videos at once for a whole hour, so it never got a free slot. Nothing was charged.`
}

export const AD_EARLIER_RUN_WAITING_MESSAGE =
  'This ad did not run. An earlier run of this automation is still waiting for a free video slot, so this one was skipped. Nothing was charged.'

export const AD_RETRY_FAILED_MESSAGE =
  'This ad did not run. It waited for a free video slot, but it could not be started. Nothing was charged.'

export const AD_VIDEO_SLOT_WAIT_UNSAVED_MESSAGE =
  'This ad did not run. It could not be set to wait for a free video slot, so it was not retried. Nothing was charged.'

export function adVideoSlotWaitingMessage(limit: number): string {
  return `The account is already making ${limit} videos at once. This ad waits and starts by itself when one finishes. It tries for up to 1 hour. Nothing is charged until it starts.`
}

/** True when two wait timestamps are the same instant, even if one is Z and the other is +00:00. */
export function sameWaitInstant(left: string, right: string): boolean {
  const a = Date.parse(left)
  const b = Date.parse(right)
  return Number.isFinite(a) && a === b
}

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

async function readWaitStartedAt(
  client: SupabaseClient,
  automationId: string,
): Promise<string | null> {
  const { data, error } = await client
    .from('automations')
    .select('ad_wait_started_at')
    .eq('id', automationId)
    .maybeSingle()
  if (error) {
    console.error('[automation] ad wait could not be read', automationId, error.message)
    return null
  }
  const value = data?.ad_wait_started_at
  return typeof value === 'string' && value.length > 0 ? value : null
}

/**
 * End this run's wait. First try the JavaScript timestamp. If that matches no row (Postgres +00:00
 * vs Z, leftover microseconds), read the stored value and clear only when it is the same instant.
 */
async function endOwnAdWait(
  client: SupabaseClient,
  automationId: string,
  claimedAt: string,
): Promise<void> {
  const clear = { ad_wait_started_at: null, ad_wait_next_at: null }
  const { data, error } = await client
    .from('automations')
    .update(clear)
    .eq('id', automationId)
    .eq('ad_wait_started_at', claimedAt)
    .select('id')
  if (error) {
    console.error('[automation] ad wait was not ended', automationId, error.message)
    return
  }
  if (data?.length) return
  const stored = await readWaitStartedAt(client, automationId)
  if (!stored || !sameWaitInstant(stored, claimedAt)) return
  const { error: retryError } = await client
    .from('automations')
    .update(clear)
    .eq('id', automationId)
    .eq('ad_wait_started_at', stored)
  if (retryError) console.error('[automation] ad wait was not ended', automationId, retryError.message)
}

/**
 * ENG-2243: the line the automation card shows about its last ad run (null clears it). When `claimedAt`
 * is this run's wait, the wait ends too: this run is over. Another run's wait is never touched.
 */
export async function noteAdRun(
  client: SupabaseClient,
  automationId: string,
  note: string | null,
  claimedAt?: string,
): Promise<void> {
  try {
    const { error } = await client.from('automations').update({ last_run_note: note }).eq('id', automationId)
    if (error) console.error('[automation] ad run note was not saved', automationId, error.message)
    if (!claimedAt) return
    await endOwnAdWait(client, automationId, claimedAt)
  } catch (error) {
    console.error('[automation] ad run note was not saved', automationId, error instanceof Error ? error.message : 'unknown')
  }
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
    /** ENG-2243: set when this refusal ends a run that was waiting for a video slot. */
    claimedAt?: string
  },
): Promise<void> {
  if (input.decision.pause) await pauseAdAutomation(client, input.automationId)
  await noteAdRun(client, input.automationId, input.decision.message, input.claimedAt)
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

/** ENG-2377: shown to the owner, and to staff who press Run now on that automation. */
export const OWNER_CANNOT_GENERATE_MESSAGE =
  'The person who owns this automation has review-only access, so it cannot make content. Ask the workspace owner or staff to make it instead.'

/**
 * A scheduled run that can never succeed as it stands: pause it and tell the owner once, the same way an
 * ad that can't be paid for is refused, so it doesn't skip silently every day.
 * ENG-2094: a POST whose workspace has no House Lens (turning it back on is refused until Brand Setup is
 * done). ENG-2377: an automation whose owner is review-only (turning it on is refused to them).
 */
export async function pauseRefusedAutomation(
  client: SupabaseClient,
  input: { automationId: string; ownerUserId: string; name: string; message: string },
): Promise<void> {
  await pauseAdAutomation(client, input.automationId)
  await noteAdRun(client, input.automationId, input.message)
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
  | { ok: false; message: string; videoLimit?: false; retryLater?: false }
  /** ENG-2243: a retry whose brand could not be read just now. Nothing was written; the wait goes on. */
  | { ok: false; message: string; retryLater: true; videoLimit?: false }
  /**
   * ENG-2243: no free video slot. Nothing was started or charged and no bell was written: the caller
   * passes this to `waitForVideoSlot`, with the same `claimedAt`, so a retry reuses this run's key.
   */
  | { ok: false; message: string; videoLimit: true; claimedAt: string }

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
    /** ENG-2158: `instruction` is the saved one. make_ad reads it into the brief on every run. */
    fields: AdAutomationFields & { confirmedRunCents: number; instruction?: string | null }
    /** From assessAdUsage — used to record paid_by: a47 after a successful start. */
    billing?: WorkspaceBilling
    /** ENG-2243: a retry of a run waiting for a video slot. A brand read error keeps it waiting. */
    retrying?: boolean
  },
  deps: {
    makeAd?: typeof makeAd
    makeAdDeps?: MakeAdDeps
    chargeUsage?: typeof chargeWorkspaceUsage
    chooseBrand?: typeof chooseAdBrandWorkspace
    countActive?: typeof countActiveVideos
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
    if (brand.reason === 'unread' && input.retrying) return { ok: false, retryLater: true, message }
    if (brand.reason !== 'unread') await pauseAdAutomation(service, input.automationId)
    await noteAdRun(service, input.automationId, message, input.claimedAt)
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

  // ENG-2243: no free slot means the start would be refused. Asking first skips reading the product page
  // and writing the lines again on every retry. An unreadable count goes on: the route checks again.
  const limit = maxConcurrentVideos()
  const active = await (deps.countActive ?? countActiveVideos)(service, input.publisherId).catch(() => null)
  if (active !== null && active >= limit) {
    return { ok: false, videoLimit: true, claimedAt: input.claimedAt, message: adVideoSlotWaitingMessage(limit) }
  }

  const reel = input.fields.mode === 'reel'
  const instruction = input.fields.instruction?.trim()
  // ENG-2470 (Andre, 28 Nov): on an A47-paid workspace A47 only pays. The video starts with `a47Pays`
  // (the route re-reads who pays for the workspace, keeps the claim and stores credit_cost 0), so
  // nothing comes off the owner.
  const a47Pays = input.billing?.paidBy === 'a47'
  let started: Awaited<ReturnType<typeof makeAd>>
  try {
    started = await run(input.publisherId, {
      productUrl: input.fields.productUrl,
      count: 1,
      ...(input.fields.durationSec != null ? { durationSec: input.fields.durationSec } : {}),
      ...(reel ? { mode: 'reel' as const } : {}),
      ...(input.fields.template ? { template: input.fields.template } : {}),
      ...(input.fields.style ? { style: input.fields.style } : {}),
      ...(instruction ? { instruction } : {}),
      confirmedUsageCents: input.fields.confirmedRunCents,
      idempotencyKey: key,
      ...(chosen.workspaceId ? { workspaceId: chosen.workspaceId } : {}),
    }, {
      chooseBrand: async () => chosen,
      // ENG-2158: Reel mode is staff only. The payer may be a client account, so make_ad checks the
      // automation's owner, the person who saved it as a Reel (create and update check the same person).
      ...(reel ? { lookupActor: () => mcpToolActorForPublisher(input.ownerUserId, service) } : {}),
      ...deps.makeAdDeps,
    }, ...(a47Pays ? [{ a47Pays: true, a47PaysWorkspaceId: input.workspaceId }] as const : [] as const))
  } catch (error) {
    const message = 'This ad did not run. The ad could not be started. Nothing was posted.'
    console.error('[automation] ad run failed', error instanceof Error ? error.message : 'unknown')
    await noteAdRun(service, input.automationId, message, input.claimedAt)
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
  // The route refused before any claim or charge, so a retry with the same key cannot charge twice.
  if (started.error && started.videoLimit) {
    return { ok: false, videoLimit: true, claimedAt: input.claimedAt, message: adVideoSlotWaitingMessage(limit) }
  }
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
    await noteAdRun(service, input.automationId, message, input.claimedAt)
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
  // forced null so this write never deducts: since ENG-2470 make_ad started the video with `a47Pays`,
  // so nobody's usage moved; this record is A47's cost.
  if (a47Pays && input.billing) {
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
    // ENG-2475: saving the result is not an edit. `updated_at` marks a schedule change, and a later one makes the
    // scheduler treat this run as belonging to the old schedule, so a Run now before the slot did not take it.
    .update({ last_result_id: generationId })
    .eq('id', input.automationId)
  if (error) console.error('[automation] ad result was not saved', input.automationId, error.message)
  // Its own write, so the result id is saved even where the ENG-2243 columns are not there yet.
  // ENG-2344: the card says when the post caption was not saved, or had a sentence cut out. A person saving a
  // caption on the video clears it (`clearCaptionNote`).
  const captionNote = started.captionNote ?? null
  await noteAdRun(service, input.automationId, captionNote, input.claimedAt)

  const name = input.name.trim() || 'Automation'
  await bell(service, {
    automationId: input.automationId,
    ownerUserId: input.ownerUserId,
    failed: false,
    title: 'Ad started',
    message: `"${name}" started an ad. It is in the library. Nothing was posted.${captionNote ? ` ${captionNote}` : ''}`,
  })
  // The ledger row and last_result_id exist now, so a parked proof failure can notify and reverse them.
  await failParkedAdVideo(service, generationId)
  return { ok: true, generationId }
}

export type VideoSlotWait =
  | { waiting: true; nextAt: string; message: string }
  | { waiting: false; message: string }

/**
 * ENG-2243: a run refused only by the "videos at once" limit tries again in a few minutes instead of
 * being dropped. After an hour without a slot it gives up, and the card and the bell say why.
 * `claimedAt` is the first attempt's (see AdRunResult), so every retry reuses its idempotency key.
 */
export async function waitForVideoSlot(
  client: SupabaseClient,
  input: { automationId: string; ownerUserId: string; name: string; claimedAt: string; now?: Date },
): Promise<VideoSlotWait> {
  const now = input.now ?? new Date()
  const limit = maxConcurrentVideos()
  const name = input.name.trim() || 'Automation'
  const startedMs = new Date(input.claimedAt).getTime()
  const waitedMs = Number.isFinite(startedMs) ? now.getTime() - startedMs : AD_VIDEO_SLOT_GIVE_UP_MS
  if (waitedMs < AD_VIDEO_SLOT_GIVE_UP_MS) {
    const nextAt = new Date(now.getTime() + AD_VIDEO_SLOT_RETRY_MS).toISOString()
    const payload = { ad_wait_started_at: input.claimedAt, ad_wait_next_at: nextAt, last_run_note: null }
    // Start a wait only when none is pending, or keep this run's own. Never overwrite another run's.
    let saved = await client.from('automations').update(payload)
      .eq('id', input.automationId).is('ad_wait_started_at', null).select('id')
    if (!saved.error && !saved.data?.length) {
      saved = await client.from('automations').update(payload)
        .eq('id', input.automationId).eq('ad_wait_started_at', input.claimedAt).select('id')
      if (!saved.error && !saved.data?.length) {
        const stored = await readWaitStartedAt(client, input.automationId)
        if (stored && sameWaitInstant(stored, input.claimedAt)) {
          saved = await client.from('automations').update(payload)
            .eq('id', input.automationId).eq('ad_wait_started_at', stored).select('id')
        }
      }
      if (!saved.error && !saved.data?.length) {
        // An earlier run of this automation is still waiting; it makes the same ad. Say this one was skipped.
        await bell(client, {
          automationId: input.automationId,
          ownerUserId: input.ownerUserId,
          failed: true,
          title: 'Ad automation did not run',
          message: `"${name}" ${AD_EARLIER_RUN_WAITING_MESSAGE.charAt(0).toLowerCase()}${AD_EARLIER_RUN_WAITING_MESSAGE.slice(1)}`,
        })
        return { waiting: false, message: AD_EARLIER_RUN_WAITING_MESSAGE }
      }
    }
    if (!saved.error) return { waiting: true, nextAt, message: adVideoSlotWaitingMessage(limit) }
    // The wait could not be saved, so nothing would retry it. Say so now instead of going quiet.
    console.error('[automation] ad wait was not saved', input.automationId, saved.error.message)
    const unsaved = AD_VIDEO_SLOT_WAIT_UNSAVED_MESSAGE
    await noteAdRun(client, input.automationId, unsaved, input.claimedAt)
    await bell(client, {
      automationId: input.automationId,
      ownerUserId: input.ownerUserId,
      failed: true,
      title: 'Ad automation did not run',
      message: `"${name}" ${unsaved.charAt(0).toLowerCase()}${unsaved.slice(1)}`,
    })
    return { waiting: false, message: unsaved }
  }
  const message = adVideoSlotGaveUpMessage(limit)
  await noteAdRun(client, input.automationId, message, input.claimedAt)
  await bell(client, {
    automationId: input.automationId,
    ownerUserId: input.ownerUserId,
    failed: true,
    title: 'Ad automation did not run',
    message: `"${name}" ${message.charAt(0).toLowerCase()}${message.slice(1)}`,
  })
  return { waiting: false, message }
}

type WaitingAdRow = {
  id: string
  publisher_id: string
  name: string | null
  status: string
  client_workspace_id: string | null
  run_count: number | null
  ad_wait_started_at: string | null
  ad_wait_next_at: string
} & Record<string, unknown>

export type WaitingAdSummary = { automationId: string; ok: boolean; status?: string; reason?: string }

/**
 * ENG-2243: the cron's pass over ad runs waiting for a video slot whose next try is due. Each row is
 * claimed by moving its next try forward (compare-and-set), so two overlapping ticks never both run it.
 * `hasTime` is checked before each claim; a row left unclaimed is picked up next minute.
 */
export async function retryWaitingAdAutomations(
  client: SupabaseClient,
  input: {
    hasTime: () => boolean
    /** ENG-2397: a story run needs a longer reserve than an ad (episode writer + face uploads). */
    hasStoryTime?: () => boolean
    onStarted: (row: WaitingAdRow) => Promise<void>
    now?: () => Date
  },
  deps: {
    assessUsage?: typeof assessAdUsage
    execute?: typeof executeAdAutomation
    /** ENG-2397: story videos wait for a slot like ads; loaded lazily (run-story imports this file). */
    executeStory?: typeof import('@/lib/automation/run-story').executeStoryAutomation
    wait?: typeof waitForVideoSlot
  } = {},
): Promise<WaitingAdSummary[]> {
  const now = input.now ?? (() => new Date())
  const { data, error } = await client
    .from('automations')
    .select('*')
    .not('ad_wait_next_at', 'is', null)
    .lte('ad_wait_next_at', now().toISOString())
    .order('ad_wait_next_at', { ascending: true })
  if (error) {
    // Never fatal: the scheduled runs below must still go.
    console.error('[automation] waiting ads could not be read', error.message)
    return []
  }
  const results: WaitingAdSummary[] = []
  for (const row of (data ?? []) as WaitingAdRow[]) {
    const output = readAutomationOutput(row)
    const workspaceId = row.client_workspace_id
    const waits = output.type === 'ad' || output.type === 'story'
    if (row.status !== 'active' || !waits || !workspaceId || !row.ad_wait_started_at) {
      // Paused, deleted from ads, or broken while it waited: stop waiting, quietly.
      await client
        .from('automations')
        .update({ ad_wait_started_at: null, ad_wait_next_at: null })
        .eq('id', row.id)
        .eq('ad_wait_next_at', row.ad_wait_next_at)
      results.push({ automationId: row.id, ok: false, reason: 'wait_cleared' })
      continue
    }
    if (!input.hasTime()) break
    if (output.type === 'story' && input.hasStoryTime && !input.hasStoryTime()) {
      // Left unclaimed for the next minute; an ad behind it may still fit.
      results.push({ automationId: row.id, ok: false, reason: 'deferred_no_time' })
      continue
    }

    const { data: claimed, error: claimError } = await client
      .from('automations')
      .update({ ad_wait_next_at: new Date(now().getTime() + AD_VIDEO_SLOT_RETRY_MS).toISOString() })
      .eq('id', row.id)
      .eq('ad_wait_next_at', row.ad_wait_next_at)
      .select('id')
    if (claimError || !claimed || claimed.length === 0) {
      results.push({ automationId: row.id, ok: false, reason: claimError ? 'claim_error' : 'already_claimed' })
      continue
    }

    const name = row.name ?? 'Automation'
    // Postgres returns '+00:00'; the first attempt's key was built from toISOString(). Same instant, same key.
    const claimedAt = new Date(row.ad_wait_started_at).toISOString()
    const overdue = () => now().getTime() - new Date(claimedAt).getTime() >= AD_VIDEO_SLOT_GIVE_UP_MS
    // A read error or a throw is not the run's fault: it keeps waiting (the claim above moved its next try),
    // but never past the hour.
    const retryLater = async (reason: string) => {
      if (overdue()) {
        await noteAdRun(client, row.id, AD_RETRY_FAILED_MESSAGE, claimedAt)
        await bell(client, {
          automationId: row.id,
          ownerUserId: row.publisher_id,
          failed: true,
          title: 'Ad automation did not run',
          message: `"${name.trim() || 'Automation'}" ${AD_RETRY_FAILED_MESSAGE.charAt(0).toLowerCase()}${AD_RETRY_FAILED_MESSAGE.slice(1)}`,
        })
      }
      results.push({ automationId: row.id, ok: false, reason })
    }
    try {
      const usage = await (deps.assessUsage ?? assessAdUsage)(client, {
        workspaceId,
        ownerUserId: row.publisher_id,
        cents: output.confirmedRunCents,
      })
      if (!usage.ok && usage.kind === 'unread') {
        await retryLater('usage_unread')
        continue
      }
      if (!usage.ok) {
        await refuseAdAutomation(client, { automationId: row.id, ownerUserId: row.publisher_id, name, decision: usage, claimedAt })
        results.push({ automationId: row.id, ok: false, reason: usage.kind })
        continue
      }
      // assessAdUsage refuses a missing price, so this only narrows the type.
      const confirmedRunCents = output.confirmedRunCents as number
      const common = {
        automationId: row.id,
        ownerUserId: row.publisher_id,
        workspaceId,
        name,
        publisherId: usage.publisherId,
        claimedAt,
        billing: usage.billing,
        retrying: true,
      }
      const started = output.type === 'story'
        ? await (deps.executeStory ?? (await import('@/lib/automation/run-story')).executeStoryAutomation)(client, {
            ...common,
            fields: { ...output, confirmedRunCents },
          })
        : await (deps.execute ?? executeAdAutomation)(client, {
            ...common,
            fields: { ...output, confirmedRunCents },
          })
      if (started.ok) {
        await input.onStarted(row)
        results.push({ automationId: row.id, ok: true, status: 'started' })
      } else if (started.videoLimit) {
        const wait = await (deps.wait ?? waitForVideoSlot)(client, {
          automationId: row.id,
          ownerUserId: row.publisher_id,
          name,
          claimedAt: started.claimedAt,
          now: now(),
        })
        results.push({ automationId: row.id, ok: false, reason: wait.waiting ? 'waiting_for_video_slot' : 'video_slot_gave_up' })
      } else if (started.retryLater) {
        await retryLater('brand_unread')
      } else {
        results.push({ automationId: row.id, ok: false, reason: 'ad_failed' })
      }
    } catch (err) {
      console.error('[automation] waiting ad run threw', row.id, err instanceof Error ? err.message : 'unknown')
      await retryLater('infra_error')
    }
  }
  return results
}
