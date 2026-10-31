import type { createServiceClient } from '@/lib/supabase/server'
import type { Json } from '@/types/database'

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

export type MediaRequestKind = 'image' | 'video'

export type IdempotencyGeneration = { id: string; status: string }

export type IdempotencyLookup = {
  requestId: string
  generations: IdempotencyGeneration[]
} | null

/** What `claim_media_generation_request` decided (20261030_01). */
export type MediaClaimResult =
  | { outcome: 'claimed'; requestId: string }
  | { outcome: 'duplicate' }
  | { outcome: 'active_cap'; active: number }
  | { outcome: 'hourly_cap'; recent: number }
  | { outcome: 'error' }

export type MediaClaimOutcome =
  | { kind: 'inserted'; row: { id: string } }
  | { kind: 'replay'; ids: string[]; status: string }
  | { kind: 'busy' }
  | { kind: 'active_cap'; active: number }
  | { kind: 'hourly_cap'; recent: number }
  | { kind: 'failed' }

/** The body of a 409 for a submit whose key is claimed but whose generations are not created yet. */
export const ALREADY_STARTING_CODE = 'already_starting'

const REPLAY_WAITS_MS = [0, 40, 80, 120, 160]
const IDEMPOTENCY_KEY = /^[A-Za-z0-9_.:-]{8,200}$/

/** `null` = no key sent; `'invalid'` = a key that must be refused (400). */
export function parseIdempotencyKey(value: unknown): string | null | 'invalid' {
  if (typeof value !== 'string' || !value.trim()) return null
  const key = value.trim()
  return IDEMPOTENCY_KEY.test(key) ? key : 'invalid'
}

export const INVALID_IDEMPOTENCY_KEY_MESSAGE = 'Idempotency key must be 8 to 200 letters, numbers, or . _ : -'

export function replayFromLookup(
  found: IdempotencyLookup,
): { kind: 'replay'; ids: string[]; status: string } | null {
  if (!found || found.generations.length === 0) return null
  const statuses = found.generations.map((row) => row.status)
  const status = statuses.every((value) => value === 'completed')
    ? 'completed'
    : statuses.some((value) => value === 'failed' || value === 'cancelled')
      ? 'failed'
      : 'pending'
  return { kind: 'replay', ids: found.generations.map((row) => row.id), status }
}

/**
 * Claims the request (caps + idempotency key, atomically in the database) before the caller may
 * deduct. A second call with the same key replays the generation ids and must not deduct; one
 * that arrives before the first call has created its generations is `busy` (HTTP 409).
 */
export async function coordinateMediaRequestClaim(args: {
  key: string | null
  lookup: () => Promise<IdempotencyLookup>
  claim: () => Promise<MediaClaimResult>
  sleep?: (ms: number) => Promise<void>
}): Promise<MediaClaimOutcome> {
  if (args.key) {
    const first = replayFromLookup(await args.lookup())
    if (first) return first
  }
  const claimed = await args.claim()
  if (claimed.outcome === 'claimed') return { kind: 'inserted', row: { id: claimed.requestId } }
  if (claimed.outcome === 'active_cap') return { kind: 'active_cap', active: claimed.active }
  if (claimed.outcome === 'hourly_cap') return { kind: 'hourly_cap', recent: claimed.recent }
  if (claimed.outcome !== 'duplicate' || !args.key) return { kind: 'failed' }
  const sleep = args.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)))
  for (const wait of REPLAY_WAITS_MS) {
    if (wait > 0) await sleep(wait)
    const again = replayFromLookup(await args.lookup())
    if (again) return again
  }
  return { kind: 'busy' }
}

export async function claimMediaGenerationRequest(
  client: ServiceClient,
  args: {
    publisherId: string
    kind: MediaRequestKind
    prompt: string
    negativePrompt: string | null
    settings: Record<string, unknown>
    slots: number
    maxActive: number
    maxHourly?: number | null
    idempotencyKey: string | null
  },
): Promise<MediaClaimResult> {
  const { data, error } = await client.rpc('claim_media_generation_request', {
    p_publisher_id: args.publisherId,
    p_kind: args.kind,
    p_prompt: args.prompt,
    p_negative_prompt: args.negativePrompt,
    p_settings: args.settings as Json,
    p_slots: args.slots,
    p_max_active: args.maxActive,
    ...(args.maxHourly != null ? { p_max_hourly: args.maxHourly } : {}),
    ...(args.idempotencyKey ? { p_idempotency_key: args.idempotencyKey } : {}),
  })
  if (error || !data || typeof data !== 'object') {
    console.error(`[media-request-claim] ${args.kind} claim failed:`, error)
    return { outcome: 'error' }
  }
  const result = data as { outcome?: unknown; request_id?: unknown; active?: unknown; recent?: unknown }
  if (result.outcome === 'claimed' && typeof result.request_id === 'string') {
    return { outcome: 'claimed', requestId: result.request_id }
  }
  if (result.outcome === 'duplicate') return { outcome: 'duplicate' }
  if (result.outcome === 'active_cap') return { outcome: 'active_cap', active: Number(result.active) || 0 }
  if (result.outcome === 'hourly_cap') return { outcome: 'hourly_cap', recent: Number(result.recent) || 0 }
  return { outcome: 'error' }
}

export async function lookupMediaIdempotency(
  client: ServiceClient,
  kind: MediaRequestKind,
  publisherId: string,
  key: string,
): Promise<IdempotencyLookup> {
  const { data, error } = await client
    .from('media_generation_requests')
    .select('id')
    .eq('publisher_id', publisherId)
    .eq('kind', kind)
    .eq('idempotency_key', key)
    .maybeSingle()
  if (error || !data) return null
  const generations = await client
    .from(kind === 'image' ? 'ai_image_generations' : 'ai_video_generations')
    .select('id, status')
    .eq('publisher_id', publisherId)
    .eq('media_request_id', data.id)
  if (generations.error || !generations.data?.length) {
    return { requestId: data.id, generations: [] }
  }
  return {
    requestId: data.id,
    generations: generations.data.flatMap((row) => (
      typeof row.id === 'string' && typeof row.status === 'string'
        ? [{ id: row.id, status: row.status }]
        : []
    )),
  }
}

/**
 * Frees the claim of a request that will create no generations: its slot stops counting and its
 * key can be used again. An update, not a delete — a request that was charged and refunded is
 * referenced by credit_transactions.
 */
export async function releaseMediaRequestClaim(
  client: ServiceClient,
  publisherId: string,
  requestId: string,
): Promise<void> {
  const { error } = await client
    .from('media_generation_requests')
    .update({ idempotency_key: null, claimed_slots: 0 })
    .eq('id', requestId)
    .eq('publisher_id', publisherId)
  if (error) console.error('[media-request-claim] release failed:', error)
}

/** A submit that claimed a key and has not written generation rows yet. */
export type OpenMediaClaim = {
  requestId: string
  /** Set only after `deduct_credits` returns without an error. */
  charged: boolean
  /** Set once generation rows exist. A later throw must leave the key in place. */
  rowsWritten: boolean
  /**
   * Set for the duration of the `deduct_credits` call. A throw in that window is an unknown
   * charge, so the key stays until someone can see whether the charge landed.
   */
  deducting: boolean
}

/**
 * The handler threw after a successful claim and before any generation row. Give a charge
 * back when one landed, then clear the key so the same submit can try again. A throw while
 * `deduct_credits` is in flight leaves the claim: the charge may have landed.
 */
export async function releaseUnwrittenMediaClaim(
  client: ServiceClient,
  args: {
    publisherId: string
    claim: OpenMediaClaim
    refund?: () => Promise<{ error: unknown }>
    onRefundProblem?: (problem: unknown) => Promise<void>
  },
): Promise<void> {
  const { claim } = args
  if (!claim.requestId || claim.rowsWritten) return
  if (claim.deducting) {
    console.error('[media-request-claim] deduct outcome unknown; leaving the claim', claim.requestId)
    return
  }
  if (claim.charged && args.refund) {
    try {
      const { error } = await args.refund()
      if (error) {
        console.error('[media-request-claim] refund before release failed:', error)
        try {
          await args.onRefundProblem?.(error)
        } catch (reportErr) {
          console.error('[media-request-claim] refund report threw:', reportErr)
        }
      }
    } catch (err) {
      console.error('[media-request-claim] refund before release threw:', err)
      try {
        await args.onRefundProblem?.(err)
      } catch (reportErr) {
        console.error('[media-request-claim] refund report threw:', reportErr)
      }
    }
  }
  await releaseMediaRequestClaim(client, args.publisherId, claim.requestId)
  claim.requestId = ''
}
