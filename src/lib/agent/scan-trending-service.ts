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
import { chargeAgentTool } from '@/lib/usage/workspace-billing'
import { loadWorkspaceBeat } from './workspace-beat-loader'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import type { ScanAudience } from './scan-social-video'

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
      /** ENG-2138: on `scan_failed`, why it did not finish, in plain words (the Today card shows this). */
      detail?: string
    }

export interface ScanTrendingForWorkspaceInput {
  workspaceId: string
  /** ENG-1141 — the run the scan's live search is charged to (the morning passes its own). */
  attribution?: CostAttribution
  /**
   * The human who started the scan — the agent's acting operator, or the routine's `owner_user_id`.
   * ENG-1144: the charge itself goes to whoever pays for the WORKSPACE (its client account; A47
   * when none is picked), never to this person.
   */
  publisherUserId: string
  /** ENG-1144 — the agent turn, so a turn staff chose to run on A47 is not charged to the client. */
  taskId?: string | null
  /**
   * ENG-1144 — the morning run's two scans are part of its own price (198 cents), so they are not
   * charged again. Only the morning plan passes this.
   */
  includedInMorningRun?: boolean
  /**
   * ENG-2138 — the Instagram/TikTok scan's wall clock, shorter than the chat's. The morning run reads
   * footage and calls its model after the scans, all inside the route's 300 s.
   */
  socialScanMaxMs?: number
  platform: ScanPlatform | string
  /**
   * What the OPERATOR named. Omitted (the morning run always omits it) means "what is trending?",
   * and the workspace's own beat becomes the subject — which is the whole reason a finance desk's
   * routine scans finance rather than whatever the world is loudest about.
   */
  subject?: string | null
  /**
   * ENG-1369 — the audience region TikTok's search is held to (`editorial_routines.audience_region`).
   * The morning passes its routine's; left out (a chat scan), the workspace's routine is read.
   */
  region?: string | null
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
/** ENG-1369 — the workspace routine's audience region, or null (none set, or unreadable). */
async function routineRegion(serviceClient: SupabaseClient, workspaceId: string): Promise<string | null> {
  const { data } = await serviceClient.from('editorial_routines').select('audience_region').eq('client_workspace_id', workspaceId).limit(1).maybeSingle()
    .then((r) => r, () => ({ data: null }))
  return (data as { audience_region?: string | null } | null)?.audience_region ?? null
}

/**
 * ENG-2138 — a brand made in chat (`add_brand`, origin `chat`) is scanned for its product, not as a
 * newsroom. Mission Control workspaces, newsrooms among them, keep the newsroom scan. Unreadable: newsroom.
 */
async function scanAudience(serviceClient: SupabaseClient, workspaceId: string): Promise<ScanAudience> {
  try {
    const { data } = await serviceClient.from('client_workspaces').select('origin').eq('id', workspaceId).maybeSingle()
    return (data as { origin?: string | null } | null)?.origin === 'chat' ? 'brand' : 'newsroom'
  } catch {
    return 'newsroom'
  }
}

/** "The Instagram scan did not finish: <why>. The usage was refunded…", for the person (ENG-2138). */
export function scanFailedText(label: string, why: string, refunded: boolean): string {
  const reason = why.trim().replace(/\.$/, '') || 'something went wrong'
  const money = refunded ? ' The usage was refunded, so nothing was charged.' : ''
  return `The ${label} scan did not finish: ${reason}.${money} Try again in a minute.`
}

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

  // 3. Meter BEFORE the vendor call. ENG-1144: billed to whoever pays for the workspace, never the
  //    acting human. A refusal means NO charge landed and no refund is needed. Everything
  //    answerable without a search has already returned, so a charge here is a real vendor call.
  //    The morning run's own scans are inside its price and are not charged again.
  let chargedTo: string | null = null
  let chargedCents = 0
  let usageRef: string | null = null
  if (!input.includedInMorningRun) {
    const metered = await chargeAgentTool(serviceClient, {
      workspaceId: input.workspaceId,
      actorUserId: input.publisherUserId,
      taskId: input.taskId ?? null,
      kind: 'trend_scan',
      cents: SCAN_TRENDING_CREDIT_COST,
      dedupeId: dedupeUuidFromIdempotencyKey(input.idempotencyKey || randomUUID()),
      description: `Agent trend scan (scan_trending, ${platform})`,
    })
    if (!metered.ok) {
      const insufficient = metered.reason === 'out_of_usage'
      return {
        ok: false,
        reason: insufficient ? 'insufficient_credits' : 'charge_failed',
        message: metered.error,
        charged: false,
        refunded: false,
      }
    }
    chargedTo = metered.charge.chargedTo
    chargedCents = metered.charge.cents
    usageRef = metered.charge.usageRef
  }

  try {
    const region = platform !== 'tiktok' ? null : input.region !== undefined ? input.region : await routineRegion(serviceClient, input.workspaceId)
    const social = platform === 'instagram' || platform === 'tiktok'
    const audience = social ? { audience: await scanAudience(serviceClient, input.workspaceId) } : {}
    const clock = social && input.socialScanMaxMs ? { socialDeps: { maxMs: input.socialScanMaxMs } } : {}
    return { ok: true, result: await scanTrending({ platform, subject, beat, region, ...audience, ...clock, attribution: { workspaceId: input.workspaceId, publisherId: input.publisherUserId, ...input.attribution } }), charged: chargedTo !== null }
  } catch (e) {
    let refundError: { message: string } | null = null
    if (chargedTo && chargedCents > 0) {
      const refunded = await serviceClient.rpc('refund_credits', {
        p_publisher_id: chargedTo,
        p_amount: chargedCents,
        p_description: 'scan_trending refund — scan failed',
        p_related_id: null,
        p_video_gen_id: null,
        // ENG-1142 — back to the bucket the charge came from.
        p_usage_ref: usageRef,
      })
      refundError = refunded.error
      if (refundError) console.error('[scan_trending] refund failed:', refundError.message)
    }
    const refunded = chargedTo !== null && !refundError
    return {
      ok: false,
      reason: 'scan_failed',
      message: scanFailedText(SCAN_PLATFORM_SPECS[platform].label, (e as Error).message, refunded),
      charged: chargedTo !== null,
      refunded,
      detail: (e as Error).message,
    }
  }
}
