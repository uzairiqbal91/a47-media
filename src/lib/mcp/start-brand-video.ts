/**
 * ENG-2136 — `start_video` with a brand. The brand is chosen (`chooseVideoBrand`) before any quote or
 * charge, then the video is started with `startVideo` (without the brand fields) and filed under it.
 * Kept apart from brand-videos.ts so `my_brand` does not load the video start route.
 *
 * ENG-2349: a video from a plan_ad `planId`, filed under a brand, is an ad. It gets the same automatic
 * check as a make_ad ad (`enqueueAutoCheck`, behind `AD_AUTO_CHECK_ENABLED`), with the inputs it was
 * started with, so a staff brand's remake starts from the same plan and inputs. A47 pays the check.
 *
 * ENG-2390: a plan with stills is refused until they are approved (review_stills), before any quote or
 * charge; once approved it opens and ends on still 1 instead of carrying the product photo.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { MediaLinkResult } from '@/lib/mcp/b2c-media-links'
import { withAdNeverList } from '@/lib/ads/ad-never-list'
import { fileAdUnderBrand } from '@/lib/ads/brand-ad-card'
import { cardTitle, chooseVideoBrand, type BrandVideoDeps, type VideoBrandChoice } from '@/lib/mcp/brand-videos'
import {
  AUTO_CHECK_QUEUED_ONE_NOTE,
  autoCheckMode,
  autoCheckStartInput,
  enqueueAutoCheck,
  type AutoCheckMode,
} from '@/lib/ads/auto-check-ad'
import { saveAdCaptionPlan } from '@/lib/ads/burn-ad-captions'
import { captionsFromSavedPlan, loadAdPlan, PLAN_NOT_FOUND, saveCaptionsFromPlan, type SavedAdPlan } from '@/lib/ads/saved-ad-plan'
import { withPlanProductPhoto } from '@/lib/mcp/brand-product-photo'
import { stillsForStart, STILLS_RENDER_LINE } from '@/lib/mcp/plan-stills'
import { startVideo } from '@/lib/mcp/start-media'
import { GUEST_WORKSPACE_RETRY } from '@/lib/mcp/guest-workspace-gate'
import { checkGuestWorkspace, guestOwnAccountEnabled } from '@/lib/workspace/guest-own-account'
import type { McpVideoStartInput } from '@/lib/mcp/video-catalog'

/** The brand a video of this person's is filed under, or null (none, or not readable: filing then decides). */
async function videoBrandOf(service: SupabaseClient, publisherId: string, id: string): Promise<string | null> {
  const { data } = await service
    .from('ai_video_generations')
    .select('client_workspace_id')
    .eq('id', id)
    .eq('publisher_id', publisherId)
    .maybeSingle()
  const value = (data as { client_workspace_id?: unknown } | null)?.client_workspace_id
  return typeof value === 'string' ? value : null
}

function withLine(result: MediaLinkResult, line: string): MediaLinkResult {
  return { ...result, text: `${line}\n${result.text}` }
}

export const PLAN_FOR_ANOTHER_BRAND =
  'That plan was made for another brand, so nothing was started or charged. Pass the workspaceId the plan was made for, or run plan_ad again for this brand.'

export const PLAN_FOR_REVIEWED_BRAND =
  'That plan was made for a brand this account can only view, approve and reject on, so nothing was started or charged. Run plan_ad again in your own account.'

export const PLAN_CAPTIONS_NOT_SAVED =
  'The plan\'s captions could not be saved on this video, so it has none burned in.'

/**
 * ENG-2007 part 2: the started video gets its plan's captions and end card, from the server's copy of
 * the plan, and a pointer to the plan. Safe to repeat on a replayed start (a burned record is kept).
 */
async function savePlanCaptions(
  service: SupabaseClient,
  publisherId: string,
  generationId: string,
  saved: SavedAdPlan,
  save: typeof saveAdCaptionPlan,
): Promise<boolean> {
  try {
    await saveCaptionsFromPlan(service, publisherId, generationId, saved, save)
    return true
  } catch (error) {
    console.error('[mcp/brand-videos] plan captions were not saved', {
      generationId,
      message: error instanceof Error ? error.message : 'unknown',
    })
    return false
  }
}

type QueueCheck = typeof enqueueAutoCheck

/**
 * ENG-2349: queues the automatic check on a plan's video once it is filed under a brand. Only a video ad
 * plan: a Reel has no offer or shop line, so the check would fail it (as in make_ad). Best effort: a
 * miss is logged and the video stands.
 */
async function queuePlanCheck(
  service: SupabaseClient,
  publisherId: string,
  generationId: string,
  saved: SavedAdPlan,
  started: McpVideoStartInput,
  mode: AutoCheckMode,
  queue: QueueCheck,
): Promise<boolean> {
  if (mode === 'off' || saved.plan.medium !== 'video' || saved.plan.mode === 'reel') return false
  try {
    return await queue(service, {
      generationId,
      publisherId,
      startInput: autoCheckStartInput(started),
      beats: captionsFromSavedPlan(saved).beats,
    })
  } catch (error) {
    console.error('[mcp/brand-videos] automatic check was not queued', {
      generationId,
      message: error instanceof Error ? error.message : 'unknown',
    })
    return false
  }
}

/** `start_video` with a brand: the brand is chosen before any quote or charge, and the video filed after it starts. */
export async function startVideoForBrand(
  service: SupabaseClient,
  publisherId: string,
  input: McpVideoStartInput & VideoBrandChoice,
  deps: BrandVideoDeps & {
    start?: typeof startVideo
    filedBrand?: typeof videoBrandOf
    loadPlan?: typeof loadAdPlan
    saveCaptions?: typeof saveAdCaptionPlan
    /** The off switch; left out, `AD_AUTO_CHECK_ENABLED` decides. */
    checkMode?: AutoCheckMode
    queueCheck?: QueueCheck
  } = {},
): Promise<MediaLinkResult> {
  const { workspaceId: requested, library, planId, ...video } = input
  // A planId that is not this person's video plan stops here, before any quote or charge.
  const saved = planId ? await (deps.loadPlan ?? loadAdPlan)(service, publisherId, planId).catch(() => null) : null
  if (planId && !saved) return { text: PLAN_NOT_FOUND, error: true }
  // ENG-2390: a plan with stills renders only once a person approved them, and then from them.
  const fromStills = saved ? stillsForStart(saved, video) : { kind: 'none' as const }
  if (fromStills.kind === 'refuse') return { text: fromStills.text, error: true }
  // ENG-2365: a plan carries its brand's product, offer and lessons. A guest who now only reviews that brand may not make it.
  if (saved?.workspaceId) {
    const guest = await checkGuestWorkspace(service, publisherId, saved.workspaceId)
    if (guest === 'unknown') return { text: GUEST_WORKSPACE_RETRY, error: true }
    if (guest === 'refused') return { text: PLAN_FOR_REVIEWED_BRAND, error: true }
  }

  const brand = await chooseVideoBrand(service, publisherId, { workspaceId: requested, library }, deps)
  if (!brand.ok) return brand.isError ? { text: brand.text, error: true } : { text: brand.text }
  // A brand's plan carries its product, offer and lessons: it is never burned onto another brand's video.
  if (saved?.workspaceId && brand.workspaceId && brand.workspaceId !== saved.workspaceId) {
    return { text: PLAN_FOR_ANOTHER_BRAND, error: true }
  }

  // ENG-2259: the plan's product photo goes in as @Image 1 when nothing was attached; the quote says either way.
  // ENG-2268: a video from an ad plan always carries the shared never list, even when the caller left it out.
  const photo = fromStills.kind === 'render'
    ? { video: fromStills.video, line: STILLS_RENDER_LINE }
    : saved ? withPlanProductPhoto(video, saved.brief) : { video, line: null }
  const toStart = saved
    ? { ...photo.video, negativePrompt: withAdNeverList(video.negativePrompt) }
    : photo.video
  const start = deps.start ?? startVideo
  // ENG-2365: this is the chat tool's own path, so a guest's start is on their own account.
  const reply = guestOwnAccountEnabled()
    ? await start(publisherId, toStart, { guestOwnAccount: true })
    : await start(publisherId, toStart)
  const started = photo.line ? withLine(reply, photo.line) : reply
  const startedId = started.item?.id
  const result = saved && startedId && !started.error
    && !(await savePlanCaptions(service, publisherId, startedId, saved, deps.saveCaptions ?? saveAdCaptionPlan))
    ? withLine(started, PLAN_CAPTIONS_NOT_SAVED)
    : started
  if (brand.workspaceId === null) return brand.note ? withLine(result, brand.note) : result

  const id = result.item?.id
  // A quote or a refusal: name the brand, so a yes is a yes for this brand.
  if (!id || result.error) return withLine(result, `Brand: ${brand.name}.`)
  // A replayed start returns an earlier video. One already filed under another brand stays there.
  const filedUnder = await (deps.filedBrand ?? videoBrandOf)(service, publisherId, id)
  if (filedUnder && filedUnder !== brand.workspaceId) {
    return withLine(result, `This video is already filed under another brand, so it stays there. It was not filed under ${brand.name}.`)
  }
  try {
    await (deps.file ?? fileAdUnderBrand)(service, {
      publisherId,
      generationId: id,
      workspaceId: brand.workspaceId,
      title: cardTitle(video.prompt),
    })
  } catch (error) {
    console.error('[mcp/brand-videos] video was not filed', { id, message: error instanceof Error ? error.message : 'unknown' })
    return withLine(
      result,
      `Brand: ${brand.name}. The video could not be filed under it just now, so it is in your library. Move it with my_brand, workspaceId and fileVideos.`,
    )
  }
  const filed = withLine(result, `Brand: ${brand.name}. It shows on ${brand.name}'s Ads page and in Mission Control, where it can be posted.`)
  // Only once it is filed: the check judges the ad against the brand on its row.
  const queued = saved
    ? await queuePlanCheck(service, publisherId, id, saved, toStart, deps.checkMode ?? autoCheckMode(), deps.queueCheck ?? enqueueAutoCheck)
    : false
  return queued ? { ...filed, text: `${filed.text}\n${AUTO_CHECK_QUEUED_ONE_NOTE}` } : filed
}
