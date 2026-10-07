import { randomUUID } from 'node:crypto'

import type { SupabaseClient } from '@supabase/supabase-js'

import { dedupeUuidFromIdempotencyKey } from '@/lib/agent/durable/canonical-effect-args'

import {
  SCAN_PLATFORMS,
  SCAN_PLATFORM_SPECS,
  scanTrending,
  type ScanPlatform,
  type ScanTrendingResult,
} from './scan-trending'
import { SCAN_TRENDING_CREDIT_COST } from './tool-costs'
import { formatUsageDollars } from '@/lib/usage/prices'
import { loadWorkspaceBeat } from './workspace-beat-loader'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { dedupeUsageRef } from '@/lib/usage/usage-ref'

/**
 * ENG-532 (ENG-529 U2) — one trend scan, charged, for a workspace. The SERVICE behind the tool.
 *
 * ── Why this exists ──
 * `executeScanTrending` in `agent-tools.ts` used to hold this whole sequence — validate the
 * platform, answer the unreadable ones for free, load the beat, refuse before spending when there
 * is nothing to search, meter, scan, refund on a throw. The daily editorial routine's morning run
 * needs exactly that sequence from a CRON, with no agent turn anywhere near it. Copying it would
 * have produced two credit-metering paths for one vendor call, and the copy is the one that ends up
 * charging twice or refunding never.
 *
 * So the body moved here and `executeScanTrending` became a thin mapping onto it. The tool's
 * behaviour is unchanged down to its error strings, which are built HERE and returned in `message`
 * precisely so the two callers cannot word the same failure differently.
 *
 * ── The agent tool stays `headless: 'forbidden'`, and this is why that is still right ──
 * That ban exists because a scan PROPOSES WORK TO A HUMAN and an unattended agent turn has nobody
 * to pick from the list — the turn would either park on `ask_operator` (refused three ways for a
 * non-chat trigger) or invent a choice. The morning run is not an agent turn: it is a deterministic
 * pipeline that writes a `daily_plans` row and shows it on a card, and the human picks from THAT.
 * Nothing here lifts the ban, nothing here needs it lifted, and `tool-registrations.ts` is not
 * touched — see its `scan_trending` docblock.
 *
 * ⚠ NODE-ONLY, and it must stay unreachable from `tool-registrations.ts`. `node:crypto` is imported
 * directly and `workspace-beat-loader` reaches `undici`/`node:dns` through `loadBrandIdentity`. The
 * workflow bundle has no Node. `agent-tools.ts` is reached by a dynamic `await import(...)`, which
 * is what keeps this out of that graph; importing this file from the registry breaks the build in a
 * way neither tsc nor vitest can see.
 */

/** Why a scan could not produce a result. Each carries the operator-facing sentence in `message`. */
export type ScanTrendingFailureReason =
  | 'invalid_platform'
  | 'insufficient_credits'
  | 'charge_failed'
  | 'scan_failed'

export type ScanTrendingServiceResult =
  | {
      ok: true
      result: ScanTrendingResult
      /** True only when a credit actually left the account for this call. */
      charged: boolean
    }
  | {
      ok: false
      reason: ScanTrendingFailureReason
      /** The exact sentence the agent tool returns to the operator. */
      message: string
      charged: boolean
      /** True when a charge landed and was given back. Only ever set on `scan_failed`. */
      refunded: boolean
    }

export interface ScanTrendingForWorkspaceInput {
  workspaceId: string
  /** ENG-1141 — the run the scan's live search is charged to (the morning passes its own). */
  attribution?: CostAttribution
  /**
   * The human whose credit balance pays for this scan — the agent's acting operator, or the
   * routine's `owner_user_id`. Never a service identity: `deduct_credits` bills a publisher.
   */
  publisherUserId: string
  platform: ScanPlatform | string
  /**
   * What the OPERATOR named. Omitted (the morning run always omits it) means "what is trending?",
   * and the workspace's own beat becomes the subject — which is the whole reason a finance desk's
   * routine scans finance rather than whatever the world is loudest about.
   */
  subject?: string | null
  /**
   * Idempotency key for the credit charge. The agent passes its effect-ledger key; the morning run
   * passes `morning:<planId>:<attempt>:<platform>`, so one attempt charges once per platform and a
   * genuinely new attempt (a crashed run reclaimed the day) pays for the vendor call it makes.
   * Absent, a fresh UUID is minted — i.e. no deduplication, which is the correct default for a
   * caller that has no replayable identity.
   */
  idempotencyKey?: string | null
}

/**
 * Run one scan for a workspace, metering it against `publisherUserId`.
 *
 * Order is load-bearing and unchanged from the tool it was extracted from:
 *
 *   1. an unknown platform is a caller fault, answered before anything else;
 *   2. a KNOWN-UNREADABLE platform is answered from the table — free, no vendor call;
 *   3. the beat is loaded SERVER-SIDE (never taken from a model's arguments, never from a request);
 *   4. no subject AND no beat means there is nothing to search — refused BEFORE any charge, as
 *      `no_subject` rather than `nothing_found`, because the latter asserts the platform was quiet;
 *   5. meter, then scan, then refund if the scan throws.
 *
 * An EMPTY result is charged and is not an error: the measured worst case was a full live search
 * that correctly found nothing and cost the most of any call in the probe.
 */
export async function scanTrendingForWorkspace(
  serviceClient: SupabaseClient,
  input: ScanTrendingForWorkspaceInput,
): Promise<ScanTrendingServiceResult> {
  const platform = String(input.platform ?? '').trim() as ScanPlatform
  if (!SCAN_PLATFORMS.includes(platform)) {
    return {
      ok: false,
      reason: 'invalid_platform',
      message: `platform must be one of: ${SCAN_PLATFORMS.join(', ')}.`,
      charged: false,
      refunded: false,
    }
  }

  const rawSubject = String(input.subject ?? '').trim().slice(0, 200)
  const subject = rawSubject.length >= 3 ? rawSubject : null

  // 1. A platform we already know cannot be read is answered from the table. No vendor call, no
  //    charge — and the refusal is a fact the tool returned rather than something anyone guessed.
  if (SCAN_PLATFORM_SPECS[platform].unreadable) {
    return { ok: true, result: await scanTrending({ platform, subject }), charged: false }
  }

  const beat = await loadWorkspaceBeat(input.workspaceId, serviceClient)

  // 2. NOTHING TO SEARCH — answered before any charge. Charging first and discovering this inside
  //    `scanTrending` billed a credit for a search that never ran AND reported it as
  //    `nothing_found`, a false claim that the platform was quiet.
  if (!subject && !beat) {
    return { ok: true, result: await scanTrending({ platform, subject, beat, attribution: { workspaceId: input.workspaceId, publisherId: input.publisherUserId, ...input.attribution } }), charged: false }
  }

  // 3. Meter BEFORE the vendor call, billed to the acting human. `deduct_credits` is atomic: an
  //    error means NO charge landed and no refund is needed. Everything answerable without a search
  //    has already returned, so a charge here always corresponds to a real vendor call.
  const chargeDedupeId = dedupeUuidFromIdempotencyKey(input.idempotencyKey || randomUUID())
  const { error: deductError } = await serviceClient.rpc('deduct_credits', {
    p_publisher_id: input.publisherUserId,
    p_amount: SCAN_TRENDING_CREDIT_COST,
    p_description: `Agent trend scan (scan_trending, ${platform})`,
    p_related_id: null,
    p_dedupe_id: chargeDedupeId,
  })
  if (deductError) {
    console.error('[agent-credits] deduct_credits failed:', deductError.message)
    const insufficient = Boolean(deductError.message?.includes('Insufficient credits'))
    return {
      ok: false,
      reason: insufficient ? 'insufficient_credits' : 'charge_failed',
      message: insufficient
        ? `Not enough usage left to scan (${formatUsageDollars(SCAN_TRENDING_CREDIT_COST)}). Add usage and try again.`
        : 'The usage charge failed — try again.',
      charged: false,
      refunded: false,
    }
  }

  try {
    return { ok: true, result: await scanTrending({ platform, subject, beat, attribution: { workspaceId: input.workspaceId, publisherId: input.publisherUserId, ...input.attribution } }), charged: true }
  } catch (e) {
    const { error: refundError } = await serviceClient.rpc('refund_credits', {
      p_publisher_id: input.publisherUserId,
      p_amount: SCAN_TRENDING_CREDIT_COST,
      p_description: 'scan_trending refund — scan failed',
      p_related_id: null,
      p_video_gen_id: null,
      // ENG-1142: back to the bucket the charge came from.
      p_usage_ref: dedupeUsageRef(chargeDedupeId),
    })
    if (refundError) console.error('[scan_trending] refund failed:', refundError.message)
    return {
      ok: false,
      reason: 'scan_failed',
      message: `The ${platform} scan failed (${(e as Error).message}). The usage was refunded.`,
      charged: true,
      refunded: !refundError,
    }
  }
}
