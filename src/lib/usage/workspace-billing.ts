/**
 * ENG-1144 (pricing step 5) — Mission Control bills the client account.
 *
 * Every charge a Mission Control workspace makes goes to ONE account: the client account staff
 * picked for the workspace (`client_workspaces.billing_publisher_id`), weekly limit first, then
 * extra usage (`usage_take` inside `deduct_credits`). Never the acting human.
 *
 * A47 pays (the cost is still recorded — `ai_call_usage`, `workspace_cost_ledger` — but no client
 * is charged) when:
 *   - no client account is picked yet (`no_billing_account`)
 *   - it is a test client (`test_workspace`) or a Mission Control preview (`preview_workspace`)
 *   - the picked account is a staff account (`staff_account`)
 *   - staff chose "run anyway on A47" for a turn while the client was out of usage (`staff_confirmed`)
 *   - the client's first brand setup (`first_brand_setup`)
 * When A47 pays and the person who started the work has unlimited usage, the charge is still written
 * against them: they are never blocked or decremented, so it only leaves the cost on their ledger.
 * Otherwise (a staff member without unlimited usage, or no actor) nothing is charged.
 *
 * A personal workspace with no picked account bills its own (non-staff) owner, as before.
 *
 * The billing account grants NO access: nothing here is read by `resolveWorkspaceActor`.
 *
 * Node-only (dedupe ids hash with node:crypto). Never import from a client component or the
 * workflow-safe tool registry.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { dedupeUuidFromIdempotencyKey } from '@/lib/agent/durable/canonical-effect-args'
import { readUsageLeftCents } from '@/lib/usage/usage-left'
import { dedupeUsageRef } from '@/lib/usage/usage-ref'
import {
  asA47Paid,
  decideWorkspaceBilling,
  loadStaffIds,
  loadWorkspaceBillingRow,
  resolveWorkspaceBilling,
  staffConfirmedTurnKey,
  staffMayRunOnA47,
  WorkspaceBillingLookupError,
  type A47PaysReason,
  type WorkspaceBilling,
  type WorkspaceBillingRow,
  type WorkspaceUsageKind,
} from '@/lib/usage/workspace-payer'

export {
  asA47Paid,
  decideWorkspaceBilling,
  loadStaffIds,
  loadWorkspaceBillingRow,
  resolveWorkspaceBilling,
  staffConfirmedTurnKey,
  staffMayRunOnA47,
  WorkspaceBillingLookupError,
}
export type { A47PaysReason, WorkspaceBilling, WorkspaceBillingRow, WorkspaceUsageKind }

// ── Charging ────────────────────────────────────────────────────────────────────────────

export interface WorkspaceChargeInput {
  billing: WorkspaceBilling
  kind: WorkspaceUsageKind
  cents: number
  /** Unique per charged thing within the workspace (a turn id, a piece's run id...). */
  dedupeKey: string
  /** Use an existing deduct dedupe UUID (keeps a tool's old idempotency); else derived from the key. */
  dedupeId?: string
  description: string
  relatedId?: string | null
  costUsd?: number | null
  /**
   * What to do when the client is out of usage. 'refuse' (default): charge nothing and say so — the
   * caller stops. 'a47': the work already happened (a finished turn); A47 pays and it is recorded.
   */
  whenOutOfUsage?: 'refuse' | 'a47'
}

export type WorkspaceChargeResult =
  | {
    status: 'ok'
    paidBy: 'client' | 'a47'
    a47Reason: A47PaysReason | null
    /** The account `deduct_credits` was called against (refund this one), or null. */
    chargedTo: string | null
    cents: number
    alreadyCharged: boolean
    /**
     * ENG-1142 charge ref (`dd:<dedupe id>`, derived by `deduct_credits`). A refund of this charge
     * must pass it, so the usage goes back to the bucket (week / extra) it came from. Null when
     * nothing was charged.
     */
    usageRef: string | null
  }
  | { status: 'out_of_usage'; billingPublisherId: string; cents: number }
  | { status: 'error'; message: string }

/** The `deduct_credits` dedupe id of a workspace charge, from its key. Stable across retries. */
export function workspaceDedupeId(workspaceId: string, dedupeKey: string): string {
  return dedupeUuidFromIdempotencyKey(`workspace-usage:${workspaceId}:${dedupeKey}`)
}

async function recordWorkspaceUsageEvent(
  service: SupabaseClient,
  event: {
    workspaceId: string
    dedupeKey: string
    kind: WorkspaceUsageKind
    cents: number
    costUsd?: number | null
    paidBy: 'client' | 'a47'
    billingPublisherId: string | null
    a47Reason: A47PaysReason | null
    actorUserId: string | null
  },
): Promise<void> {
  try { // rpc-trycatch-ok: a record, never a gate — a failed write is logged, not thrown
    const { error } = await service.from('workspace_usage_events').upsert({
      workspace_id: event.workspaceId,
      dedupe_key: event.dedupeKey,
      kind: event.kind,
      cents: Math.max(0, Math.trunc(event.cents)),
      cost_usd: event.costUsd ?? null,
      paid_by: event.paidBy,
      billing_publisher_id: event.billingPublisherId,
      a47_reason: event.paidBy === 'a47' ? event.a47Reason ?? 'no_billing_account' : null,
      actor_user_id: event.actorUserId,
    }, { onConflict: 'workspace_id,dedupe_key', ignoreDuplicates: true })
    if (error) console.error('[workspace-billing] usage event not recorded:', error.message)
  } catch (error) {
    console.error('[workspace-billing] usage event not recorded:', error)
  }
}

/** Plain-English refusal for an agent tool when the client is out of usage. */
export function outOfUsageMessage(billing: WorkspaceBilling): string {
  if (billing.actorIsStaff && billing.selfServe === true) {
    return "This customer's usage is used up, so this was not run. It comes back when their week resets or they add extra usage. A47 does not cover a customer's own brand."
  }
  return billing.actorIsStaff
    ? "The client's weekly usage is used up, so this was not run. It comes back when their week resets or they add extra usage. To run it anyway on A47, send your message again and choose “Run on A47”."
    : 'Your weekly usage is used up, so this was not run. It comes back when your week resets, or add extra usage.'
}

/**
 * Charge one workspace action to whoever pays for the workspace. Idempotent per `dedupeKey`
 * (deduct_credits' own dedupe guard). Never throws.
 */
export async function chargeWorkspaceUsage(
  service: SupabaseClient,
  input: WorkspaceChargeInput,
): Promise<WorkspaceChargeResult> {
  const { billing } = input
  const cents = Number.isFinite(input.cents) ? Math.max(0, Math.ceil(input.cents)) : 0
  const recordAs = (paidBy: 'client' | 'a47', a47Reason: A47PaysReason | null) => recordWorkspaceUsageEvent(service, {
    workspaceId: billing.workspaceId,
    dedupeKey: input.dedupeKey,
    kind: input.kind,
    cents,
    costUsd: input.costUsd,
    paidBy,
    billingPublisherId: billing.billingPublisherId,
    a47Reason,
    actorUserId: billing.actorUserId,
  })

  if (cents === 0 || !billing.chargeTo) {
    // chargeTo is only null when A47 pays (a client always has an account to charge).
    await recordAs(billing.paidBy, billing.a47Reason)
    return { status: 'ok', paidBy: billing.paidBy, a47Reason: billing.a47Reason, chargedTo: null, cents: 0, alreadyCharged: false, usageRef: null }
  }

  let result: number | null = null
  const dedupeId = input.dedupeId ?? workspaceDedupeId(billing.workspaceId, input.dedupeKey)
  try { // rpc-trycatch-ok: { error } checked below; try guards a network throw
    const { data, error } = await service.rpc('deduct_credits', {
      p_publisher_id: billing.chargeTo,
      p_amount: cents,
      p_description: input.description.slice(0, 500),
      p_related_id: input.relatedId ?? null,
      p_dedupe_id: dedupeId,
    })
    if (error) {
      if (error.message?.includes('Insufficient credits') && billing.paidBy === 'client' && billing.billingPublisherId) {
        await noteWorkspaceOutOfUsageSafely(service, billing, input.description.toLowerCase())
        if (input.whenOutOfUsage === 'a47') {
          await recordAs('a47', 'client_out_of_usage')
          return { status: 'ok', paidBy: 'a47', a47Reason: 'client_out_of_usage', chargedTo: null, cents: 0, alreadyCharged: false, usageRef: null }
        }
        return { status: 'out_of_usage', billingPublisherId: billing.billingPublisherId, cents }
      }
      console.error('[workspace-billing] deduct_credits failed:', error.message)
      return { status: 'error', message: error.message }
    }
    result = typeof data === 'number' ? data : null
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[workspace-billing] deduct_credits threw:', message)
    return { status: 'error', message }
  }

  await recordAs(billing.paidBy, billing.a47Reason)
  return {
    status: 'ok',
    paidBy: billing.paidBy,
    a47Reason: billing.a47Reason,
    chargedTo: billing.chargeTo,
    cents,
    alreadyCharged: result === -1,
    usageRef: dedupeUsageRef(dedupeId),
  }
}

/**
 * Give a charge back (the work failed before it cost anything). Only what was charged. Resolves
 * false when the refund itself failed (ENG-1182: so a caller can try again), true otherwise.
 */
export async function refundWorkspaceCharge(
  service: SupabaseClient,
  charge: WorkspaceChargeResult,
  description: string,
): Promise<boolean> {
  if (charge.status !== 'ok' || !charge.chargedTo || charge.cents <= 0) return true
  const { error } = await service.rpc('refund_credits', {
    p_publisher_id: charge.chargedTo,
    p_amount: charge.cents,
    p_description: description.slice(0, 500),
    p_related_id: null,
    p_video_gen_id: null,
    // ENG-1142 — back to the bucket the charge came from.
    p_usage_ref: charge.usageRef,
  })
  if (error) console.error('[workspace-billing] refund failed:', error.message)
  return !error
}

/**
 * The ad automation run key (`ad-auto.{id}.{stamp}`) as stored on workspace_usage_events.
 * make_ad appends `.{16 hex}` and the video start appends `:{slot}` before the claim. Anything else is not this ledger row.
 */
const AD_AUTOMATION_USAGE_KEY = /^ad-auto\.([0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12})\.(.+)\.([0-9a-f]{16})(?::\d+)?$/i

export function adAutomationUsageDedupeKey(idempotencyKey: string | null | undefined): string | null {
  if (!idempotencyKey) return null
  const match = AD_AUTOMATION_USAGE_KEY.exec(idempotencyKey)
  if (!match) return null
  return `ad-auto.${match[1]}.${match[2]}`
}

/** ENG-2470: a story automation's run key (`story-auto.{id}.{stamp}`) is the claim key itself. */
const STORY_AUTOMATION_USAGE_KEY = /^story-auto\.[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\..+$/i

/**
 * The workspace_usage_events keys an automation video's claim key can stand for. A story stamp may
 * itself end in `:00`, so a trailing `:{slot}` is tried both kept and dropped; only the run's own key
 * has a row.
 */
export function automationUsageDedupeKeys(idempotencyKey: string | null | undefined): string[] {
  const ad = adAutomationUsageDedupeKey(idempotencyKey)
  if (ad) return [ad]
  if (!idempotencyKey || !STORY_AUTOMATION_USAGE_KEY.test(idempotencyKey)) return []
  const withoutSlot = idempotencyKey.replace(/:\d+$/, '')
  return withoutSlot !== idempotencyKey ? [idempotencyKey, withoutSlot] : [idempotencyKey]
}

/**
 * ENG-2217: an A47-paid ad (ENG-2470: or story) run records a positive workspace_usage_events row and
 * moves no client balance (chargeTo is null). When that video fails, mark the row reversed once.
 * The cents stay non-negative; the table forbids a negative offset. A second call matches
 * no row because reversed_at is already set. Client-paid runs have no such row.
 */
export async function reverseA47AdAutomationUsage(
  service: SupabaseClient,
  input: { workspaceId: string; generationId: string },
): Promise<boolean> {
  try {
    const { data: generation, error: generationError } = await service
      .from('ai_video_generations')
      .select('media_request_id')
      .eq('id', input.generationId)
      .maybeSingle()
    if (generationError || !generation?.media_request_id) return false
    const { data: request, error: requestError } = await service
      .from('media_generation_requests')
      .select('idempotency_key')
      .eq('id', generation.media_request_id)
      .maybeSingle()
    if (requestError) {
      console.error('[workspace-billing] ad usage reversal could not read the claim:', requestError.message)
      return false
    }
    const dedupeKeys = automationUsageDedupeKeys(
      (request as { idempotency_key?: string | null } | null)?.idempotency_key,
    )
    if (dedupeKeys.length === 0) return false
    const { data, error } = await service
      .from('workspace_usage_events')
      .update({ reversed_at: new Date().toISOString() })
      .eq('workspace_id', input.workspaceId)
      .in('dedupe_key', dedupeKeys)
      .eq('paid_by', 'a47')
      .is('reversed_at', null)
      .select('id')
    if (error) {
      console.error('[workspace-billing] ad usage reversal failed:', error.message)
      return false
    }
    return Array.isArray(data) && data.length > 0
  } catch (error) {
    console.error('[workspace-billing] ad usage reversal threw:', error)
    return false
  }
}

// ── Reading usage left (read-only — no row locks) ────────────────────────────────────────

/**
 * Can the workspace's payer cover `cents` right now? A47-paid workspaces always can. A read-only
 * mirror; `deduct_credits` still decides under its lock. An unreadable balance answers true (the
 * charge itself then refuses if it must).
 */
export async function workspaceCanPay(
  service: SupabaseClient,
  billing: WorkspaceBilling,
  cents = 1,
): Promise<boolean> {
  if (billing.paidBy !== 'client' || !billing.billingPublisherId) return true
  const left = await readUsageLeftCents(service, billing.billingPublisherId)
  if (left === null) return true
  return left >= Math.max(1, cents)
}

// ── The once-per-week "out of usage" email ─────────────────────────────────────────────────

const WEEK_MS = 7 * 24 * 60 * 60 * 1000

/** Start of the weekly window that contains `now` (mirror of SQL `usage_window_start`). */
export function currentWindowStart(anchorAt: string, periodStart: string, now: number = Date.now()): string {
  const start = Date.parse(periodStart)
  if (Number.isFinite(start) && now < start + WEEK_MS) return new Date(start).toISOString()
  const anchor = Date.parse(anchorAt)
  if (!Number.isFinite(anchor) || now <= anchor) return new Date(Number.isFinite(start) ? start : now).toISOString()
  return new Date(anchor + Math.floor((now - anchor) / WEEK_MS) * WEEK_MS).toISOString()
}

async function emailOf(service: SupabaseClient, userId: string): Promise<string | null> {
  try {
    const { data } = await service.auth.admin.getUserById(userId)
    return data?.user?.email ?? null
  } catch {
    return null
  }
}

export interface OutOfUsageNotice {
  sent: boolean
  reason?: string
  recipients?: string[]
}

/**
 * Email the client account and the workspace's staff (owner + account manager, when staff) that
 * the client is out of usage — at most ONCE per workspace per weekly window. The notice row is
 * written first; only the write that wins sends.
 */
export async function noteWorkspaceOutOfUsage(
  service: SupabaseClient,
  billing: WorkspaceBilling,
  deps: {
    send?: (input: { to: string | string[]; subject: string; text: string; tag?: string }) => Promise<{ sent: boolean; reason?: string }>
    /** What could not run, in words ("the morning brief"). Used when some usage is still left. */
    action?: string
  } = {},
): Promise<OutOfUsageNotice> {
  const publisherId = billing.billingPublisherId
  if (billing.paidBy !== 'client' || !publisherId) return { sent: false, reason: 'a47 pays' }

  const [{ data: allowance }, { data: workspace }] = await Promise.all([
    service.from('usage_allowances').select('anchor_at, period_start').eq('publisher_id', publisherId).maybeSingle(),
    service.from('client_workspaces').select('name, created_by, am_user_id').eq('id', billing.workspaceId).maybeSingle(),
  ])
  if (!allowance || !workspace) return { sent: false, reason: 'missing rows' }
  const periodStart = currentWindowStart(
    (allowance as { anchor_at: string }).anchor_at,
    (allowance as { period_start: string }).period_start,
  )

  // Once per billing ACCOUNT per window, whichever of its workspaces hits it first.
  const { data: claimed, error: claimError } = await service
    .from('workspace_usage_notices')
    .upsert({
      workspace_id: billing.workspaceId,
      billing_publisher_id: publisherId,
      period_start: periodStart,
      kind: 'out_of_usage',
    }, { onConflict: 'billing_publisher_id,period_start,kind', ignoreDuplicates: true })
    .select('workspace_id')
  if (claimError) return { sent: false, reason: claimError.message }
  if (!claimed || claimed.length === 0) return { sent: false, reason: 'already sent this week' }

  const ws = workspace as { name: string; created_by: string; am_user_id: string | null }
  // Every workspace this account pays for is paused, not just the one that hit the limit.
  const { data: billed } = await service
    .from('client_workspaces')
    .select('id, name, created_by, am_user_id')
    .eq('billing_publisher_id', publisherId)
    .is('archived_at', null)
  const paused = [ws, ...((billed ?? []) as Array<{ id: string; name: string; created_by: string; am_user_id: string | null }>)
    .filter((other) => other.id !== billing.workspaceId)]
  const names = joinNames(paused.map((w) => w.name))
  const staffCandidates = paused
    .flatMap((w) => [w.created_by, w.am_user_id])
    .filter((id, i, all): id is string => Boolean(id) && id !== publisherId && all.indexOf(id) === i)
  const staffIds = await loadStaffIds(service, staffCandidates).catch(() => new Set<string>())
  const resetsAt = new Date(Date.parse(periodStart) + WEEK_MS)
  const resetText = resetsAt.toUTCString().replace(/:\d\d GMT$/, ' UTC')
  // "Used up" only when nothing is left; a balance just below an action's price is "not enough".
  const left = await readUsageLeftCents(service, publisherId).catch(() => null)
  const usedUp = left === null || left <= 0
  const action = deps.action ?? 'this'

  const clientEmail = await emailOf(service, publisherId)
  const staffEmails = (await Promise.all([...staffIds].map((id) => emailOf(service, id)))).filter((e): e is string => Boolean(e))

  const send = deps.send ?? (await import('@/lib/email/transactional')).sendTransactionalEmail
  const recipients: string[] = []
  if (clientEmail) {
    const result = await send({
      to: clientEmail,
      subject: usedUp ? 'Your A47 weekly usage is used up' : 'Not enough A47 usage left this week',
      text: [
        usedUp
          ? `Your weekly usage is used up, so work for ${names} is paused.`
          : `There is not enough usage left this week to run ${action} for ${ws.name}, so work for ${names} is paused.`,
        '',
        `Morning runs, reels and scheduled jobs start again when your week resets (${resetText}), or as soon as you add extra usage.`,
        '',
        '— A47 Media',
      ].join('\n'),
      tag: 'mc-client-out-of-usage',
    })
    if (result.sent) recipients.push(clientEmail)
  }
  if (staffEmails.length > 0) {
    const result = await send({
      to: staffEmails,
      subject: usedUp ? `${ws.name} is out of usage this week` : `${ws.name} is low on usage this week`,
      text: [
        usedUp
          ? `${ws.name}'s client account has used up its weekly usage.`
          : `${ws.name}'s client account does not have enough usage left this week to run ${action}.`,
        '',
        `Morning runs, reels and automations for ${names} are paused until ${resetText}, or until the client adds extra usage.`,
        'Anything you start in Mission Control will ask before running on A47.',
      ].join('\n'),
      tag: 'mc-staff-client-out-of-usage',
    })
    if (result.sent) recipients.push(...staffEmails)
  }
  if (recipients.length > 0) {
    await service
      .from('workspace_usage_notices')
      .update({ recipients })
      .eq('billing_publisher_id', publisherId)
      .eq('period_start', periodStart)
      .eq('kind', 'out_of_usage')
  }
  return { sent: recipients.length > 0, recipients }
}

/** "A", "A and B", "A, B and C". */
function joinNames(names: string[]): string {
  const unique = [...new Set(names.filter(Boolean))]
  if (unique.length <= 1) return unique[0] ?? 'this workspace'
  return `${unique.slice(0, -1).join(', ')} and ${unique[unique.length - 1]}`
}

export async function noteWorkspaceOutOfUsageSafely(
  service: SupabaseClient,
  billing: WorkspaceBilling,
  action?: string,
): Promise<void> {
  try {
    await noteWorkspaceOutOfUsage(service, billing, action ? { action } : {})
  } catch (error) {
    console.error('[workspace-billing] out-of-usage notice failed:', error)
  }
}

// ── Agent tools ─────────────────────────────────────────────────────────────────────────

export type AgentToolCharge =
  | { ok: true; charge: Extract<WorkspaceChargeResult, { status: 'ok' }> }
  | { ok: false; reason: 'out_of_usage' | 'charge_failed'; error: string }

/**
 * Charge a paid agent tool BEFORE its vendor call, to whoever pays for the workspace. The tool keeps
 * its own dedupe id (the effect ledger's key) so a replay is still charged once. On refusal the
 * returned `error` is the plain-English tool result; nothing was charged.
 */
export async function chargeAgentTool(
  service: SupabaseClient,
  input: {
    workspaceId: string
    actorUserId: string
    taskId?: string | null
    kind: WorkspaceUsageKind
    cents: number
    dedupeId: string
    description: string
  },
): Promise<AgentToolCharge> {
  let billing: WorkspaceBilling
  try {
    billing = await resolveWorkspaceBilling(service, {
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      taskId: input.taskId ?? null,
    })
  } catch (error) {
    console.error('[workspace-billing] billing lookup failed:', error)
    return { ok: false, reason: 'charge_failed', error: 'The usage charge failed — try again.' }
  }
  const charge = await chargeWorkspaceUsage(service, {
    billing,
    kind: input.kind,
    cents: input.cents,
    dedupeKey: `tool:${input.dedupeId}`,
    dedupeId: input.dedupeId,
    description: input.description,
  })
  if (charge.status === 'out_of_usage') return { ok: false, reason: 'out_of_usage', error: outOfUsageMessage(billing) }
  if (charge.status === 'error') return { ok: false, reason: 'charge_failed', error: 'The usage charge failed — try again.' }
  return { ok: true, charge }
}

/**
 * ENG-2469 — an A47-paid agent tool that was given back in full (a chat Reel plan turned down, expired
 * or failed before anything was made) cost A47 nothing: its `tool:{dedupeId}` record is marked reversed,
 * once. A client-paid charge has its credit refund instead and is left alone. A record, never a gate:
 * a failed write is logged.
 */
export async function reverseA47AgentToolRecord(
  service: SupabaseClient,
  input: { workspaceId: string; dedupeId: string },
): Promise<void> {
  try { // rpc-trycatch-ok: a record, never a gate — { error } checked below; try guards a network throw
    const { error } = await service
      .from('workspace_usage_events')
      .update({ reversed_at: new Date().toISOString() })
      .eq('workspace_id', input.workspaceId)
      .eq('dedupe_key', `tool:${input.dedupeId}`)
      .eq('paid_by', 'a47')
      .is('reversed_at', null)
    if (error) console.error('[workspace-billing] usage record not reversed:', error.message)
  } catch (error) {
    console.error('[workspace-billing] usage record not reversed:', error)
  }
}

/**
 * ENG-2123 — lower an A47-paid agent tool's usage record after the tool turned out to cost less
 * (a caption-only `watch_video`). A client-paid charge is lowered by its credit refund instead, so
 * its record is left alone. Only ever lowers. A record, never a gate: a failed write is logged.
 */
export async function lowerA47AgentToolRecord(
  service: SupabaseClient,
  input: { charge: Extract<WorkspaceChargeResult, { status: 'ok' }>; workspaceId: string; dedupeId: string; cents: number },
): Promise<void> {
  if (input.charge.paidBy !== 'a47') return
  const cents = Math.max(0, Math.trunc(input.cents))
  try { // rpc-trycatch-ok: a record, never a gate — { error } checked below; try guards a network throw
    const { error } = await service
      .from('workspace_usage_events')
      .update({ cents })
      .eq('workspace_id', input.workspaceId)
      .eq('dedupe_key', `tool:${input.dedupeId}`)
      .eq('paid_by', 'a47')
      .gt('cents', cents)
    if (error) console.error('[workspace-billing] usage record not lowered:', error.message)
  } catch (error) {
    console.error('[workspace-billing] usage record not lowered:', error)
  }
}

// ── Background work (morning runs, reels, automations) ────────────────────────────────────

/** The recorded reason when background work is paused for usage. */
export const BACKGROUND_PAUSED_REASON = 'client_out_of_usage'
export const BACKGROUND_PAUSED_MESSAGE =
  "Paused: the client's weekly usage is used up. This starts again by itself when their week resets or they add extra usage."

export type BackgroundGate =
  | { run: true; billing: WorkspaceBilling | null }
  | { run: false; billing: WorkspaceBilling; reason: typeof BACKGROUND_PAUSED_REASON; message: string }

/**
 * May this background job run? Only a client account that cannot cover `cents` pauses it; A47-paid
 * workspaces always run. Nothing is stored as "paused": the next scheduled run asks again, so work
 * resumes by itself at the reset or as soon as extra usage is added. When paused, the client and
 * the workspace's staff are emailed (once per weekly window). A failed billing read lets the job
 * run (the charge itself still refuses or records A47 paying).
 */
export async function backgroundWorkGate(
  service: SupabaseClient,
  input: { workspaceId: string; actorUserId?: string | null; cents: number; action?: string },
): Promise<BackgroundGate> {
  let billing: WorkspaceBilling
  try {
    billing = await resolveWorkspaceBilling(service, { workspaceId: input.workspaceId, actorUserId: input.actorUserId ?? null })
    if (await workspaceCanPay(service, billing, input.cents)) return { run: true, billing }
  } catch (error) {
    console.error('[workspace-billing] background gate could not read billing — running:', error)
    return { run: true, billing: null }
  }
  await noteWorkspaceOutOfUsageSafely(service, billing, input.action)
  return { run: false, billing, reason: BACKGROUND_PAUSED_REASON, message: BACKGROUND_PAUSED_MESSAGE }
}

/**
 * Charge a finished (or started) background job. It already ran, so a client who ran out in the
 * meantime does not undo it: A47 pays and it is recorded. Never throws.
 */
export async function chargeBackgroundWork(
  service: SupabaseClient,
  input: {
    workspaceId: string
    actorUserId?: string | null
    billing?: WorkspaceBilling | null
    kind: WorkspaceUsageKind
    cents: number
    dedupeKey: string
    description: string
  },
): Promise<WorkspaceChargeResult> {
  let billing = input.billing ?? null
  if (!billing) {
    try {
      billing = await resolveWorkspaceBilling(service, { workspaceId: input.workspaceId, actorUserId: input.actorUserId ?? null })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error('[workspace-billing] background charge could not read billing:', message)
      return { status: 'error', message }
    }
  }
  return chargeWorkspaceUsage(service, {
    billing,
    kind: input.kind,
    cents: input.cents,
    dedupeKey: input.dedupeKey,
    description: input.description,
    whenOutOfUsage: 'a47',
  })
}

/** Record that staff chose to run one chat turn on A47 while the client was out of usage. */
export async function recordStaffConfirmedTurn(
  service: SupabaseClient,
  input: { workspaceId: string; taskId: string; actorUserId: string; billingPublisherId: string | null },
): Promise<void> {
  const { error } = await service.from('workspace_usage_events').upsert({
    workspace_id: input.workspaceId,
    dedupe_key: staffConfirmedTurnKey(input.taskId),
    kind: 'chat_turn',
    cents: 0,
    paid_by: 'a47',
    a47_reason: 'staff_confirmed',
    billing_publisher_id: input.billingPublisherId,
    actor_user_id: input.actorUserId,
  }, { onConflict: 'workspace_id,dedupe_key', ignoreDuplicates: true })
  if (error) throw new Error(`Could not record the run-on-A47 choice: ${error.message}`)
}
