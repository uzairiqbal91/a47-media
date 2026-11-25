/**
 * ENG-2049: the real services behind the automatic ad check (`auto-check-ad.ts`). Kept apart so the
 * loop's tests run on fakes and never call a paid model or start a video.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { a47PaysForRemakes, recordA47PaidRemake, reverseA47PaidRemake } from '@/lib/ads/a47-pays-remake'
import { requoteChargeInput } from '@/lib/ads/ads-from-product-link'
import { fileAdUnderBrand } from '@/lib/ads/brand-ad-card'
import { autoCheckMode, supabaseAutoCheckStore, type AutoCheckDeps, type ClipState } from '@/lib/ads/auto-check-ad'
import { proposeRepeatFailLessons } from '@/lib/ads/ad-check-lessons'
import { readCaptionRecord, requeueAdCaptions, saveAdCaptionPlan, type AdCaptionBeat } from '@/lib/ads/burn-ad-captions'
import { adPlanIdOf, loadAdPlan, saveCaptionsFromPlan } from '@/lib/ads/saved-ad-plan'
import { adCheckData, formatAdCheck, reviewStoredAd } from '@/lib/mcp/check-ad'
import { startVideo } from '@/lib/mcp/start-media'
import { mcpToolActorForPublisher } from '@/lib/mcp/tool-access'
import { mcpVideoStartSchema } from '@/lib/mcp/video-catalog'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { copyAdPostCaption } from '@/lib/social/ad-post-caption'
import { REUPLOAD_COMPLETED } from '@/lib/storage/reupload-claim'

const FAILED_STATUSES = new Set(['failed', 'cancelled', 'canceled'])

/** Ready once the file is stored and its captions are done (burned, or failed and left without). */
export async function readAutoCheckClip(client: SupabaseClient, generationId: string): Promise<ClipState> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('status, reupload_status, storage_path, options')
    .eq('id', generationId)
    .maybeSingle()
  if (error || !data) return { state: 'waiting' }
  const row = data as { status?: unknown; reupload_status?: unknown; storage_path?: unknown; options?: unknown }
  if (typeof row.status === 'string' && FAILED_STATUSES.has(row.status)) return { state: 'failed' }
  if (row.reupload_status !== REUPLOAD_COMPLETED || typeof row.storage_path !== 'string' || !row.storage_path.trim()) {
    return { state: 'waiting' }
  }
  const captions = readCaptionRecord(row.options)
  if (captions && (captions.status === 'pending' || captions.status === 'burning')) return { state: 'waiting' }
  // ENG-2267: a burn that failed, or a re-burn that failed and went back to the first captions.
  const captionsFailed = captions?.status === 'failed' || Boolean(captions?.reburnFailure)
  return {
    state: 'ready',
    ...(captionsFailed ? { captionsFailed } : {}),
    ...(captions?.reburns ? { captionReburns: captions.reburns } : {}),
  }
}

/**
 * ENG-2071: a remake keeps the brand workspace of the ad it remakes, so it is checked against the same
 * brand and lands in the same feed. ENG-2320: it keeps the saved post caption too. Best effort: a miss
 * is logged and the remake still stands.
 */
export async function keepBrandWorkspace(
  client: SupabaseClient,
  publisherId: string,
  originalGenerationId: string,
  remakeGenerationId: string,
): Promise<void> {
  try {
    const { data, error } = await client
      .from('ai_video_generations')
      .select('client_workspace_id')
      .eq('id', originalGenerationId)
      .eq('publisher_id', publisherId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    const workspaceId = (data as { client_workspace_id?: unknown } | null)?.client_workspace_id
    if (typeof workspaceId !== 'string') return
    // ENG-2194: the remake gets its own postable card, like the ad it replaces.
    await fileAdUnderBrand(client, { publisherId, generationId: remakeGenerationId, workspaceId })
    await keepPostCaption(client, originalGenerationId, remakeGenerationId, workspaceId)
  } catch (error) {
    console.error('[ads/auto-check] remake did not keep the brand workspace', {
      remakeGenerationId,
      message: error instanceof Error ? error.message : 'unknown',
    })
  }
}

/**
 * ENG-2320: a remake takes the post caption of the version before it (a person may have fixed it there),
 * else the original ad's. Never throws.
 */
async function keepPostCaption(
  client: SupabaseClient,
  originalGenerationId: string,
  remakeGenerationId: string,
  workspaceId: string,
): Promise<void> {
  try {
    const earlier = (await supabaseAutoCheckStore(client).remakes(originalGenerationId))
      .map((remake) => remake.remake_generation_id)
      .filter((id): id is string => id !== null && id !== remakeGenerationId)
    for (const source of [...earlier.reverse(), originalGenerationId]) {
      if (await copyAdPostCaption(client, source, remakeGenerationId, workspaceId)) return
    }
  } catch (error) {
    console.error('[ads/auto-check] remake did not keep the post caption', {
      remakeGenerationId,
      message: error instanceof Error ? error.message : 'unknown',
    })
  }
}

/**
 * ENG-2349: a remake's caption plan. An ad started from a plan_ad plan (start_video with a planId) gets
 * that same plan's captions, end card and spoken lines again, read from the server's copy. Any other ad,
 * or a plan that cannot be read, gets the beats stored on its row, as before. Throws when nothing is saved.
 */
export async function saveRemakeCaptions(
  client: SupabaseClient,
  publisherId: string,
  remakeGenerationId: string,
  beats: AdCaptionBeat[],
  originalGenerationId: string,
): Promise<void> {
  const { data, error } = await client
    .from('ai_video_generations')
    .select('options')
    .eq('id', originalGenerationId)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  const planId = error ? null : adPlanIdOf((data as { options?: unknown } | null)?.options)
  const saved = planId ? await loadAdPlan(client, publisherId, planId).catch(() => null) : null
  if (saved) return saveCaptionsFromPlan(client, publisherId, remakeGenerationId, saved)
  if (planId) console.error('[ads/auto-check] remake plan was not readable, stored beats used', { originalGenerationId, planId })
  return saveAdCaptionPlan(client, publisherId, remakeGenerationId, beats)
}

export function liveAutoCheckDeps(client: SupabaseClient): AutoCheckDeps {
  return {
    mode: autoCheckMode(),
    store: supabaseAutoCheckStore(client),
    readClip: async (generationId) => {
      const clip = await readAutoCheckClip(client, generationId)
      if (clip.state === 'failed') await reverseA47PaidRemake(client, generationId)
      return clip
    },
    review: (publisherId, generationId, platform) => reviewStoredAd(client, publisherId, generationId, platform),
    format: (review, cents) => ({ text: formatAdCheck(review, cents), data: adCheckData(review, cents) }),
    isStaff: async (publisherId) => (await mcpToolActorForPublisher(publisherId, client)).role === 'staff',
    quoteRemake: (input) => {
      const parsed = mcpVideoStartSchema.safeParse(input)
      if (!parsed.success) return null
      const quote = requoteChargeInput(parsed.data)
      return quote.ok ? quote.usageCents : null
    },
    startRemake: async (publisherId, input, usageCents, idempotencyKey, originalGenerationId) => {
      const parsed = mcpVideoStartSchema.safeParse({ ...input, confirmedUsageCents: usageCents, idempotencyKey })
      if (!parsed.success) return { ok: false, unknown: false, message: 'the remake input is not valid' }
      try {
        // Staff brands only. ENG-2321: with AD_REMAKE_A47_PAYS_ENABLED on, A47 pays and the staff member's
        // usage is not touched. Off, the remake is charged to them like any video (no one has had unlimited
        // usage since ENG-1636).
        const a47Pays = a47PaysForRemakes()
        const started = a47Pays
          ? await startVideo(publisherId, parsed.data, { a47Pays: true })
          : await startVideo(publisherId, parsed.data)
        if (started.error || !started.item?.id) return { ok: false, unknown: false, message: started.text.slice(0, 200) }
        await keepBrandWorkspace(client, publisherId, originalGenerationId, started.item.id)
        // A replay may be of a start made under the other switch state: its own claim says who paid.
        if (a47Pays || started.replayed) {
          await recordA47PaidRemake(client, { publisherId, originalGenerationId, remakeGenerationId: started.item.id })
        }
        return { ok: true, generationId: started.item.id }
      } catch (error) {
        return { ok: false, unknown: true, message: error instanceof Error ? error.message.slice(0, 200) : 'unknown' }
      }
    },
    saveCaptions: (publisherId, generationId, beats, originalGenerationId) =>
      saveRemakeCaptions(client, publisherId, generationId, beats, originalGenerationId),
    // ENG-2267: no ffmpeg here. The record is fixed and set pending; the caption job burns it. A throw
    // (no answer from the database) reaches the loop as unknown, which flags and never retries.
    reburnCaptions: async (publisherId, generationId) => {
      const requeued = await requeueAdCaptions(client, publisherId, generationId)
      return requeued.state === 'queued' ? { state: 'queued', added: requeued.added } : requeued
    },
    proposeLessons: async (ad) => {
      const outcome = await proposeRepeatFailLessons(client, ad)
      if ('proposed' in outcome && outcome.proposed.length > 0) {
        console.info('[ads/auto-check] brand ad lessons proposed', ad.generationId, outcome.proposed)
      }
    },
    alert: async (alert) => {
      await reportOpsAlert(client, alert)
    },
  }
}
