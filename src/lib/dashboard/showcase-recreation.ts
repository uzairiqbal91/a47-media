import type { SupabaseClient } from '@supabase/supabase-js'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import { MAX_REFERENCE_IMAGE_SIZE, STORAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { generateGptImage } from '@/lib/ai/gpt-image'
import {
  defaultSeedanceApiKey,
  isAllowedVideoUrl,
  listSeedanceTasks,
  pollSeedanceJob,
  submitSeedance25DraftFinal,
  submitSeedance2Job,
} from '@/lib/ai/ai-video-providers'
import { isIndeterminateSubmitError, SUBMIT_LOOKUP_HORIZON_MS } from '@/lib/ai/submit-indeterminate'
import { uploadImageToStorage } from '@/lib/ai/image-storage'
import { registerOwnedVirtualPortrait, settlePendingLibraryOptions } from '@/lib/ai/byteplus-library'
import { safeFetch } from '@/lib/net/safe-fetch'
import { isFaceBlockError } from '@/lib/story-studio/model-routing'
import { downloadAndUploadVideo, VIDEO_TOO_LARGE_REASON } from '@/lib/storage/upload-video'
import {
  SEEDANCE_RATIOS,
  SHOWCASE_VARIATION_PROMPT,
  heldShowcaseSettings,
  showcaseReferenceUrls,
  showcaseStillAspect,
  showcaseCreateDuration,
  showcaseVideoPrompt,
  type ShowcaseDraft,
} from '@/lib/dashboard/showcase-intake'
import { showcaseStorageTarget } from '@/lib/dashboard/showcase-playback'
import { repairSupabaseObjectUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import { showcaseLogoChoice } from '@/lib/dashboard/showcase-logo'
import { isGenjutsuModel } from '@/lib/ai/genjutsu-rules'
import { submitGeneration, getGenerationStatus, isAmbiguousSubmitFailure, type HiggsfieldStatusResult } from '@/lib/studio/higgsfield-client'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'
import { getKeyForAccount } from '@/lib/ai/byteplus-accounts'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'

const CLAIM_MS = 6 * 60 * 1000
const SEEDANCE_MODEL_ID = AI_VIDEO_MODELS['seedance-2-5'].modelId
const ACTIVE = ['generating', 'finalizing'] as const
/** A vendor task with no result this long after its first poll is handed to a person. */
const STUCK_MS = 2 * 60 * 60 * 1000
/** Active posts read per run. Posts already handed to ops go last. */
const BATCH = 25
/** Stop starting new posts after this much of the run. The rest go next minute. */
const RUN_BUDGET_MS = 150_000
/** BytePlus lists a task as soon as the POST lands. An empty window this long after the send means it never made one. */
const NO_JOB_AFTER_MS = 10 * 60_000
/** A submit still unconfirmed this long after the send goes to a person. */
const UNKNOWN_ALERT_MS = 30 * 60_000
/** The task is created after the send starts (clock skew aside) and before the last of 4 attempts of 60 s gives up. */
const WINDOW_BEFORE_MS = 60_000
const WINDOW_AFTER_MS = 5 * 60_000

type WorkStatus = 'generating' | 'finalizing' | 'held'

type WorkRow = {
  id: string
  status: WorkStatus
  prompt: string
  title: string
  settings: ShowcaseDraft['settings']
  reference_image_url: string | null
  review_video_url: string | null
  owned_poster_path: string
  owned_prompt: string | null
  byteplus_task_id: string | null
  draft_task_id: string | null
  preview_video_url: string | null
  final_video_url: string | null
  owned_video_url: string | null
  reviewed_by: string | null
  generation_claimed_at: string | null
  logo_corner: string | null
  logo_width_ratio: number | string | null
  logo_margin_px: number | string | null
  model_key?: string | null
}

const WORK_COLUMNS = 'id, status, prompt, title, settings, reference_image_url, review_video_url, owned_poster_path, owned_prompt, byteplus_task_id, draft_task_id, preview_video_url, final_video_url, owned_video_url, reviewed_by, generation_claimed_at, logo_corner, logo_width_ratio, logo_margin_px, model_key'

type Outcome = 'published' | 'failed' | 'preview' | 'held' | 'waiting'

type SubmitUnknown = NonNullable<WorkRow['settings']['submitUnknown']>

export type ShowcaseAdvance = { published: number; failed: number; preview: number; held: number }

const IDLE: ShowcaseAdvance = { published: 0, failed: 0, preview: 0, held: 0 }

function tally(outcome: Outcome): ShowcaseAdvance {
  return {
    published: outcome === 'published' ? 1 : 0,
    failed: outcome === 'failed' ? 1 : 0,
    preview: outcome === 'preview' ? 1 : 0,
    held: outcome === 'held' ? 1 : 0,
  }
}

function missingTable(error: { code?: string; message?: string } | null): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205' || /showcase_intake/.test(error?.message ?? '')
}

function clip(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Showcase recreation failed'
  return message.slice(0, 200)
}

/**
 * Generating and finalizing posts only. A held post waiting for its logo is the scheduled logo
 * run's work (`GET /api/internal/showcase-logo`, ENG-1520), so it does not wake the video cron.
 */
export async function hasShowcaseRecreationWork(service: SupabaseClient): Promise<boolean> {
  const { data, error } = await service
    .from('showcase_intake')
    .select('id')
    .in('status', [...ACTIVE])
    .limit(1)
  if (error) {
    if (missingTable(error)) return false
    throw new Error('Unable to read showcase recreation')
  }
  return (data ?? []).length > 0
}

async function refundShowcaseCharge(service: SupabaseClient, row: WorkRow): Promise<void> {
  const settings = (row.settings || {}) as Record<string, unknown>
  const creditCost = typeof settings.creditCost === 'number' ? settings.creditCost : 0
  const usageRef = typeof settings.usageChargeRef === 'string' ? settings.usageChargeRef : null
  if (creditCost <= 0 || !row.reviewed_by) return
  try { // rpc-trycatch-ok: best-effort refund — { error } logged below; try guards a network throw
    const { error } = await service.rpc('refund_credits', {
      p_publisher_id: row.reviewed_by,
      p_amount: creditCost,
      p_description: `Showcase generation refund — ${row.id} (${creditCost} credits)`,
      ...(usageRef ? { p_usage_ref: usageRef } : {}),
    })
    if (error) await reportShowcaseRefundFailure(service, row, creditCost, error.message)
  } catch (err) {
    await reportShowcaseRefundFailure(service, row, creditCost, err instanceof Error ? err.message : String(err))
  }
}

/** The row is already failed, so nothing retries this refund: a staff alert is the only way it gets seen. */
async function reportShowcaseRefundFailure(service: SupabaseClient, row: WorkRow, amount: number, error: string): Promise<void> {
  console.error('[showcase-recreation] Failed to refund credits:', error)
  try {
    await reportRefundFailure(service, {
      dedupeKey: `showcase:${row.id}`,
      message: `Showcase generation refund of ${amount} cents FAILED`,
      context: { rpc: 'refund_credits', publisherId: row.reviewed_by, amount, showcaseId: row.id, error },
    })
  } catch (reportErr) {
    console.error('[showcase-recreation] refund alert threw:', reportErr)
  }
}

/** One worker wins the status change, and only that worker refunds. */
async function failRow(service: SupabaseClient, row: WorkRow, message: string, status: WorkStatus): Promise<void> {
  const { data } = await service
    .from('showcase_intake')
    .update({ status: 'failed', generation_error: message.slice(0, 200), generation_claimed_at: null })
    .eq('id', row.id)
    .eq('status', status)
    .select('id')
    .maybeSingle()
  if (!data) return
  await refundShowcaseCharge(service, row)
}

/** Header first. Some CDNs label a real PNG as binary/octet-stream. */
export function referencePhotoType(buffer: Buffer, header: string | null): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  const declared = (header || '').split(';')[0].trim().toLowerCase()
  if (declared === 'image/jpg') return 'image/jpeg'
  if (declared === 'image/png' || declared === 'image/jpeg' || declared === 'image/webp') return declared
  if (buffer.length >= 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) return 'image/png'
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg'
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString('ascii') === 'RIFF' && buffer.subarray(8, 12).toString('ascii') === 'WEBP') return 'image/webp'
  return null
}

async function readStoredReference(service: SupabaseClient, url: string): Promise<{ buffer: Buffer; contentType: string | null } | null> {
  const target = showcaseStorageTarget(url)
  const storage = (service as { storage?: { from?: (bucket: string) => { download: (path: string) => Promise<{ data: Blob | null; error: { message: string } | null }> } } }).storage
  if (!target || !storage?.from) return null
  const downloaded = await storage.from(target.bucket).download(target.path)
  if (downloaded.error || !downloaded.data) return null
  return {
    buffer: Buffer.from(await downloaded.data.arrayBuffer()),
    contentType: downloaded.data.type || null,
  }
}

async function loadReference(service: SupabaseClient, url: string): Promise<{ base64: string; mimeType: string }> {
  const repaired = repairSupabaseObjectUrl(url)
  const stored = await readStoredReference(service, repaired)
  let buffer = stored?.buffer ?? null
  let header = stored?.contentType ?? null
  if (!buffer) {
    const response = await safeFetch(repaired, {
      headers: {
        'user-agent': 'Mozilla/5.0',
        accept: 'image/webp,image/png,image/jpeg,image/*;q=0.8',
      },
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) throw new Error(`Reference image could not be read (${response.status})`)
    buffer = Buffer.from(await response.arrayBuffer())
    header = response.headers.get('content-type')
  }
  if (buffer.byteLength > MAX_REFERENCE_IMAGE_SIZE) throw new Error('Reference image is too large')
  const mimeType = referencePhotoType(buffer, header)
  if (!mimeType) throw new Error('Reference image is not a photo')
  return { base64: buffer.toString('base64'), mimeType }
}

/** Null when the post has no reference image. That post runs as text-to-video. */
async function makeStill(service: SupabaseClient, row: WorkRow): Promise<string | null> {
  if (row.owned_poster_path.startsWith('https://')) return row.owned_poster_path
  const urls = showcaseReferenceUrls(row.reference_image_url, row.settings ?? {})
  if (urls.length === 0) return null
  const references = []
  for (const url of urls) references.push(await loadReference(service, url))
  const still = await generateGptImage(
    SHOWCASE_VARIATION_PROMPT,
    'gpt-image-2.5-sunburst',
    'medium',
    showcaseStillAspect(row.settings.aspectRatio),
    references,
  )
  const extension = still.contentType === 'image/jpeg' ? 'jpg' : still.contentType === 'image/webp' ? 'webp' : 'png'
  const posterUrl = await uploadImageToStorage(
    still.buffer,
    still.contentType,
    `showcase/${row.id}.${extension}`,
    service,
    STORAGE_BUCKET,
  )
  const { error } = await service
    .from('showcase_intake')
    .update({ owned_poster_path: posterUrl })
    .eq('id', row.id)
    .eq('status', 'generating')
  if (error) throw new Error('Unable to save the showcase still')
  return posterUrl
}

function seedanceRatio(row: WorkRow): string {
  return row.settings.aspectRatio && SEEDANCE_RATIOS.has(row.settings.aspectRatio)
    ? row.settings.aspectRatio
    : '16:9'
}

function rememberedPortrait(settings: WorkRow['settings']): string | null {
  const url = (settings as { showcasePortraitUrl?: unknown }).showcasePortraitUrl
  return typeof url === 'string' && url.startsWith('https://') ? url : null
}

function faceBlocked(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return isFaceBlockError(message)
}

async function ownedSheetUrl(service: SupabaseClient, row: WorkRow, posterUrl: string): Promise<string> {
  if (!row.reviewed_by) throw new Error('Showcase video has no staff owner')
  const parsed = new URL(posterUrl)
  const marker = `/${STORAGE_BUCKET}/`
  const index = parsed.pathname.indexOf(marker)
  if (index < 0) throw new Error('Character sheet is not in storage')
  const objectPath = decodeURIComponent(parsed.pathname.slice(index + marker.length))
  const downloaded = await service.storage.from(STORAGE_BUCKET).download(objectPath)
  if (downloaded.error || !downloaded.data) throw new Error('Character sheet could not be copied')
  const bytes = Buffer.from(await downloaded.data.arrayBuffer())
  const dest = `${row.reviewed_by}/uploads/showcase-${row.id}.png`
  const uploaded = await service.storage.from('ai_videos').upload(dest, bytes, { contentType: 'image/png', upsert: true })
  if (uploaded.error) throw new Error('Character sheet could not be copied')
  const signed = await service.storage.from('ai_videos').createSignedUrl(dest, 60 * 60)
  if (signed.error || !signed.data?.signedUrl) throw new Error('Character sheet could not be copied')
  return signed.data.signedUrl
}

async function rememberPortrait(service: SupabaseClient, row: WorkRow, uploadUrl: string): Promise<void> {
  const settings = { ...row.settings, showcasePortraitUrl: uploadUrl }
  row.settings = settings
  await service
    .from('showcase_intake')
    .update({ settings, generation_claimed_at: null, generation_error: null })
    .eq('id', row.id)
    .eq('status', 'generating')
}

/** One virtual-portrait pass. Null means BytePlus has not marked the sheet active yet. */
async function portraitAssetUrl(service: SupabaseClient, row: WorkRow, uploadUrl: string): Promise<string | null> {
  if (!row.reviewed_by) throw new Error('Showcase video has no staff owner')
  const reference = { type: 'image' as const, role: 'reference_image' as const, url: uploadUrl }
  const saved = await registerOwnedVirtualPortrait(service, row.reviewed_by, uploadUrl, 'image', 0)
  if (saved.rejected) throw new Error('BytePlus did not accept that virtual portrait.')
  const settled = await settlePendingLibraryOptions(service, row.reviewed_by, {
    references: [reference],
    byteplusLibraryPending: true,
  }, 0)
  if (settled.state === 'failed') throw new Error(settled.message)
  if (settled.state === 'wait') return null
  const next = Array.isArray(settled.options.references)
    ? (settled.options.references as Array<{ url?: string }>)[0]?.url
    : null
  if (!next?.startsWith('asset://')) throw new Error('BytePlus did not accept that virtual portrait.')
  return next
}

async function submitDraft(service: SupabaseClient, row: WorkRow, posterUrl: string | null): Promise<void> {
  const prompt = showcaseVideoPrompt(row.prompt, posterUrl !== null, row.settings.referenceElementNames)
  const duration = showcaseCreateDuration(row.settings)
  const sentAt = new Date().toISOString()
  let taskId: string
  try {
    taskId = await submitSeedance2Job(SEEDANCE_MODEL_ID, prompt, {
      ratio: seedanceRatio(row),
      duration,
      resolution: '480p',
      draft: true,
      generate_audio: row.settings.generateAudio !== false,
      watermark: false,
      references: posterUrl ? [{ type: 'image', role: 'reference_image', url: posterUrl }] : [],
      safetyIdentifier: row.reviewed_by ?? undefined,
    })
  } catch (error) {
    if (!isIndeterminateSubmitError(error)) throw error
    await holdUnknownSubmit(service, row, { at: sentAt, phase: 'generating', reason: clip(error) }, {
      owned_prompt: prompt,
      settings: { ...row.settings, madeDuration: duration },
    })
    return
  }
  const settings = { ...row.settings, madeDuration: duration }
  row.settings = settings
  const { data, error } = await service
    .from('showcase_intake')
    .update({
      byteplus_task_id: taskId,
      draft_task_id: taskId,
      owned_prompt: prompt,
      settings,
      generation_claimed_at: null,
      generation_error: null,
    })
    .eq('id', row.id)
    .eq('status', 'generating')
    .is('byteplus_task_id', null)
    .select('id')
    .maybeSingle()
  if (error || !data) throw new Error('Unable to save the showcase preview job')
}

/** A draft from a library video lives on the account that made it. Recreation drafts use the default key. */
function draftApiKey(row: WorkRow): string | undefined {
  const account = row.settings?.draftAccount
  if (!account || !row.draft_task_id || account.taskId !== row.draft_task_id) return undefined
  return getKeyForAccount(account.index)
}

async function submitFinal(service: SupabaseClient, row: WorkRow): Promise<void> {
  const modelKey = row.model_key || ''
  if (isGenjutsuModel(modelKey)) {
    const settings = (row.settings || {}) as Record<string, unknown>
    let videoUrl = (settings.sourceVideoUrl || settings.attachedVideoUrl || settings.videoUrl || row.preview_video_url) as string
    if (!videoUrl) throw new Error('No input video found for Genjutsu 1080p render')
    videoUrl = await studioUrlForVendorFetch(videoUrl)

    let imageUrls: string[] = []
    if (Array.isArray(settings.referenceImageUrls)) {
      imageUrls = settings.referenceImageUrls.filter((u): u is string => typeof u === 'string' && u.length > 0)
    } else if (row.reference_image_url) {
      imageUrls = [row.reference_image_url]
    }
    imageUrls = await Promise.all(imageUrls.map((u) => studioUrlForVendorFetch(u)))

    const body: Record<string, unknown> = {
      video_url: videoUrl,
      resolution: (settings.resolution as string) || '1080p',
      ...(imageUrls.length > 0 ? { image_urls: imageUrls } : {}),
      ...(settings.presetId ? { preset_id: settings.presetId } : {}),
      ...(row.prompt && row.prompt.trim() && row.prompt.trim() !== '.' ? { prompt: row.prompt.trim() } : {}),
    }

    // ENG-1779: a send Higgsfield may have received is held for a person, never refunded.
    const sentAt = new Date().toISOString()
    let submitted: Awaited<ReturnType<typeof submitGeneration>>
    try {
      submitted = await submitGeneration(AI_VIDEO_MODELS[modelKey].modelId, body, undefined, { allowMissingPrompt: true })
    } catch (error) {
      if (!isAmbiguousSubmitFailure(error)) throw error
      await holdUnknownSubmit(service, row, { at: sentAt, phase: 'finalizing', reason: clip(error), provider: 'higgsfield' })
      return
    }
    const { data, error } = await service
      .from('showcase_intake')
      .update({ byteplus_task_id: submitted.requestId, generation_claimed_at: null, generation_error: null })
      .eq('id', row.id)
      .eq('status', 'finalizing')
      .is('byteplus_task_id', null)
      .select('id')
      .maybeSingle()
    if (error || !data) throw new Error('Unable to save the 1080p job')
    return
  }

  if (!row.draft_task_id) throw new Error('This preview has no Seedance draft')
  const sentAt = new Date().toISOString()
  let taskId: string
  try {
    taskId = await submitSeedance25DraftFinal(SEEDANCE_MODEL_ID, row.draft_task_id, {
      safetyIdentifier: row.reviewed_by ?? undefined,
    }, draftApiKey(row))
  } catch (error) {
    if (!isIndeterminateSubmitError(error)) throw error
    await holdUnknownSubmit(service, row, { at: sentAt, phase: 'finalizing', reason: clip(error) })
    return
  }
  const { data, error } = await service
    .from('showcase_intake')
    .update({ byteplus_task_id: taskId, generation_claimed_at: null, generation_error: null })
    .eq('id', row.id)
    .eq('status', 'finalizing')
    .is('byteplus_task_id', null)
    .select('id')
    .maybeSingle()
  if (error || !data) throw new Error('Unable to save the 1080p job')
}

function withoutHold(settings: WorkRow['settings']): WorkRow['settings'] {
  const next = { ...settings }
  delete next.submitUnknown
  return next
}

/**
 * BytePlus got the submit but never answered (ENG-1385), so it may still make and bill the video.
 * The post keeps its charge and is never claimed again; `settleUnknownSubmit` looks the task up.
 */
async function holdUnknownSubmit(
  service: SupabaseClient,
  row: WorkRow,
  hold: SubmitUnknown,
  patch: { owned_prompt?: string; settings?: WorkRow['settings'] } = {},
): Promise<void> {
  const settings = { ...(patch.settings ?? row.settings), submitUnknown: hold }
  const { data, error } = await service
    .from('showcase_intake')
    .update({ ...patch, settings, generation_claimed_at: null })
    .eq('id', row.id)
    .eq('status', hold.phase)
    .is('byteplus_task_id', null)
    .select('id')
    .maybeSingle()
  if (data) {
    row.settings = settings
    console.warn(`[showcase-recreation] ${row.id} submit got no answer; held, not refunded:`, hold.reason)
    return
  }
  if (!error) return
  // Without the hold the post can be claimed and sent again, so a person hears about it now.
  const vendor = hold.provider === 'higgsfield' ? 'Higgsfield' : 'BytePlus'
  await reportOpsAlert(service, {
    kind: 'showcase_submit_unknown',
    dedupeKey: `${row.id}:${hold.at}`,
    message: `Showcase post "${row.title}": ${vendor} didn't answer a submit and the hold could not be saved. `
      + `It may be sent again. Check ${vendor} before the next run.`,
    context: { showcaseId: row.id, phase: hold.phase, submittedAt: hold.at, reason: hold.reason, provider: vendor, saveError: error.message },
  })
}

/**
 * The task a held submit made, read from the BytePlus task list as ENG-1335 does for AI Videos.
 * Ours ran on the same account and model, carries the staff id, was created in the submit window
 * and is on no other post. `none` only when the whole window was read and nothing in it is ours.
 */
async function findUnknownTask(
  service: SupabaseClient,
  row: WorkRow,
  hold: SubmitUnknown,
): Promise<{ taskId: string } | 'none' | 'unclear'> {
  const staff = row.reviewed_by
  const apiKey = (hold.phase === 'finalizing' ? draftApiKey(row) : undefined) ?? defaultSeedanceApiKey()
  if (!staff || !apiKey) return 'unclear'
  const atMs = Date.parse(hold.at)
  let listing: Awaited<ReturnType<typeof listSeedanceTasks>>
  try {
    listing = await listSeedanceTasks(apiKey, SEEDANCE_MODEL_ID, atMs - WINDOW_BEFORE_MS)
  } catch (err) {
    console.error(`[showcase-recreation] ${row.id} task list failed:`, clip(err))
    return 'unclear'
  }
  const inWindow = listing.tasks.filter((task) => task.createdAtMs <= atMs + WINDOW_AFTER_MS)
  // AI Videos tags the same person without dashes. Such a task, or an untagged one, can't be ruled out.
  const otherTag = staff.replace(/-/g, '')
  if (inWindow.some((task) => !task.safetyIdentifier || (otherTag !== staff && task.safetyIdentifier === otherTag))) return 'unclear'
  const mine = inWindow.filter((task) => task.safetyIdentifier === staff)

  const { data: others, error: othersError } = await service
    .from('showcase_intake')
    .select('id, settings')
    .in('status', [...ACTIVE])
    .eq('reviewed_by', staff)
    .not('settings->submitUnknown', 'is', null)
  if (othersError) return 'unclear'
  const overlapping = ((others ?? []) as Array<Pick<WorkRow, 'id' | 'settings'>>).some((other) => {
    const otherAt = other.settings?.submitUnknown?.at
    return other.id !== row.id && typeof otherAt === 'string'
      && Math.abs(Date.parse(otherAt) - atMs) < WINDOW_BEFORE_MS + WINDOW_AFTER_MS
  })
  if (overlapping) return 'unclear'

  let free = mine
  if (mine.length > 0) {
    const ids = mine.map((task) => task.id).join(',')
    const { data: taken, error: takenError } = await service
      .from('showcase_intake')
      .select('byteplus_task_id, draft_task_id')
      .or(`byteplus_task_id.in.(${ids}),draft_task_id.in.(${ids})`)
    if (takenError) return 'unclear'
    const held = new Set<unknown>()
    for (const entry of (taken ?? []) as Array<Pick<WorkRow, 'byteplus_task_id' | 'draft_task_id'>>) {
      held.add(entry.byteplus_task_id)
      held.add(entry.draft_task_id)
    }
    free = mine.filter((task) => !held.has(task.id))
  }
  if (free.length === 1) {
    // ENG-1780: a post of the same person mid-submit has a listed task it hasn't saved yet.
    // Its claim is cleared once the task id is saved or the post is held; a stale claim is not.
    const { data: sending, error: sendingError } = await service
      .from('showcase_intake')
      .select('id')
      .in('status', [...ACTIVE])
      .eq('reviewed_by', staff)
      .neq('id', row.id)
      .is('byteplus_task_id', null)
      .gt('generation_claimed_at', new Date(Date.now() - CLAIM_MS).toISOString())
      .limit(1)
    if (sendingError || (sending ?? []).length > 0) return 'unclear'
    return { taskId: free[0].id }
  }
  if (free.length === 0 && listing.complete) return 'none'
  return 'unclear'
}

/**
 * Ends a held submit as failed and refunds its charge once. Only one caller can win: the write
 * matches this exact hold, so the worker and a staff refund never both refund it.
 */
async function failHeldSubmit(service: SupabaseClient, row: WorkRow, hold: SubmitUnknown, message: string): Promise<boolean> {
  const { data } = await service
    .from('showcase_intake')
    .update({
      status: 'failed',
      generation_error: message,
      settings: withoutHold(row.settings),
      generation_claimed_at: null,
    })
    .eq('id', row.id)
    .eq('status', hold.phase)
    .is('byteplus_task_id', null)
    .eq('settings->submitUnknown->>at', hold.at)
    .select('id')
    .maybeSingle()
  if (!data) return false
  await refundShowcaseCharge(service, row)
  return true
}

/**
 * ENG-1780: a person checked BytePlus and confirmed it never made this held video. Only once the
 * automatic lookup has had NO_JOB_AFTER_MS to adopt or refund it itself.
 */
export async function refundHeldShowcaseSubmit(
  service: SupabaseClient,
  id: string,
  heldAt: string,
): Promise<'refunded' | 'too-early' | 'not-held'> {
  const { data: row } = await service.from('showcase_intake').select(WORK_COLUMNS).eq('id', id).maybeSingle()
  const hold = (row as WorkRow | null)?.settings?.submitUnknown
  if (!row || !hold || hold.at !== heldAt) return 'not-held'
  // Higgsfield has no task list. Refunding here would give the charge back while Higgsfield may have billed the 1080p.
  if (showcaseHoldVendor(hold) === 'Higgsfield') return 'not-held'
  const waitedMs = Date.now() - Date.parse(hold.at)
  if (!Number.isFinite(waitedMs) || waitedMs < NO_JOB_AFTER_MS) return 'too-early'
  const failed = await failHeldSubmit(service, row as WorkRow, hold,
    'Staff confirmed BytePlus never made this video. It was refunded; use Run Again to try again.')
  return failed ? 'refunded' : 'not-held'
}

/** Minutes until a held submit may be refunded or resent by a person (0 once it may). A clock we cannot read keeps waiting. */
export function heldSubmitWaitMinutes(hold: { at: string } | undefined): number {
  if (!hold) return 0
  const remainingMs = Date.parse(hold.at) + NO_JOB_AFTER_MS - Date.now()
  if (!Number.isFinite(remainingMs)) return Math.ceil(NO_JOB_AFTER_MS / 60_000)
  return Math.max(0, Math.ceil(remainingMs / 60_000))
}

/** BytePlus is the default. A Genjutsu 1080p hold names Higgsfield. */
export function showcaseHoldVendor(hold: { provider?: string } | null | undefined): 'BytePlus' | 'Higgsfield' {
  return hold?.provider === 'higgsfield' ? 'Higgsfield' : 'BytePlus'
}

/**
 * One run for a held submit. The task BytePlus made is adopted and the normal poll finishes it.
 * No task from NO_JOB_AFTER_MS on means BytePlus never made one: fail and refund once. Anything
 * else waits; after UNKNOWN_ALERT_MS one ops alert hands it to a person, and nothing is refunded.
 * A Higgsfield hold (ENG-1779) has no task list to read, so it only ever waits for that alert.
 */
async function settleUnknownSubmit(service: SupabaseClient, row: WorkRow, hold: SubmitUnknown): Promise<Outcome> {
  const waitedMs = Date.now() - Date.parse(hold.at)
  const vendor = hold.provider === 'higgsfield' ? 'Higgsfield' : 'BytePlus'
  const found = hold.provider !== 'higgsfield' && waitedMs < SUBMIT_LOOKUP_HORIZON_MS
    ? await findUnknownTask(service, row, hold)
    : 'unclear'

  if (typeof found === 'object') {
    const { data } = await service
      .from('showcase_intake')
      .update({
        byteplus_task_id: found.taskId,
        ...(hold.phase === 'generating' ? { draft_task_id: found.taskId } : {}),
        settings: withoutHold(row.settings),
        generation_claimed_at: null,
        generation_error: null,
      })
      .eq('id', row.id)
      .eq('status', hold.phase)
      .is('byteplus_task_id', null)
      .eq('settings->submitUnknown->>at', hold.at)
      .select('id')
      .maybeSingle()
    if (data) console.log(`[showcase-recreation] ${row.id} adopted BytePlus task ${found.taskId}`)
    return 'waiting'
  }

  if (found === 'none' && waitedMs >= NO_JOB_AFTER_MS) {
    const failed = await failHeldSubmit(service, row, hold, 'BytePlus never made this video. It was refunded; use Run Again to try again.')
    return failed ? 'failed' : 'waiting'
  }

  if (hold.alertedAt || waitedMs < UNKNOWN_ALERT_MS) return 'waiting'
  const alert = await reportOpsAlert(service, {
    kind: 'showcase_submit_unknown',
    dedupeKey: `${row.id}:${hold.at}`,
    message: `Showcase post "${row.title}": ${vendor} didn't answer its ${hold.phase === 'finalizing' ? '1080p' : 'draft'} submit at ${hold.at}, `
      + `and we cannot confirm it automatically. It is held, not refunded. Check ${vendor}, then use Run Again or reject the post.`,
    context: { showcaseId: row.id, phase: hold.phase, submittedAt: hold.at, reason: hold.reason, staffId: row.reviewed_by, provider: vendor },
  })
  if (alert.outcome === 'dropped') return 'waiting'
  await service
    .from('showcase_intake')
    .update({
      settings: { ...row.settings, submitUnknown: { ...hold, alertedAt: new Date().toISOString() } },
      generation_error: `${vendor} didn't answer this submit and we couldn't confirm it automatically. `
        + `Ops was alerted; nothing was refunded. Check ${vendor}, then Run Again or reject.`,
    })
    .eq('id', row.id)
    .eq('status', hold.phase)
    .is('byteplus_task_id', null)
    .eq('settings->submitUnknown->>at', hold.at)
  return 'waiting'
}

function currentTaskWait(row: WorkRow): NonNullable<WorkRow['settings']['taskWait']> | null {
  const wait = row.settings?.taskWait
  return wait && wait.taskId === row.byteplus_task_id ? wait : null
}

async function saveTaskWait(
  service: SupabaseClient,
  row: WorkRow,
  taskWait: NonNullable<WorkRow['settings']['taskWait']>,
  generationError?: string,
): Promise<boolean> {
  const settings = { ...row.settings, taskWait }
  const { data } = await service
    .from('showcase_intake')
    .update({ settings, ...(generationError ? { generation_error: generationError } : {}) })
    .eq('id', row.id)
    .eq('status', row.status)
    .eq('byteplus_task_id', taskWait.taskId)
    .select('id')
    .maybeSingle()
  if (data) row.settings = settings
  return Boolean(data)
}

/**
 * The vendor has no usable result yet. Logs why, notes the first wait, and after STUCK_MS raises
 * one ops alert and says so on the card. Never fails or refunds: the vendor may still deliver.
 */
async function waitOn(service: SupabaseClient, row: WorkRow, reason: string | null): Promise<Outcome> {
  const taskId = row.byteplus_task_id
  if (reason) console.error(`[showcase-recreation] ${row.id} waiting on ${taskId}:`, reason)
  if (!taskId) return 'waiting'
  const wait = currentTaskWait(row)
  if (!wait) {
    await saveTaskWait(service, row, { taskId, since: new Date().toISOString() })
    return 'waiting'
  }
  if (wait.alertedAt || Date.now() - Date.parse(wait.since) < STUCK_MS) return 'waiting'
  const alert = await reportOpsAlert(service, {
    kind: 'showcase_recreation_stuck',
    dedupeKey: `${row.id}:${taskId}`,
    message: `Showcase post "${row.title}" has had no usable ${row.status === 'finalizing' ? '1080p' : 'draft'} video for over 2 hours. `
      + 'It is not failed or refunded. Check the task with the vendor, then use Run Again or reject the post.',
    context: { showcaseId: row.id, taskId, status: row.status, modelKey: row.model_key ?? null, since: wait.since, lastError: reason },
  })
  if (alert.outcome === 'dropped') return 'waiting'
  const note = `No usable video from the vendor for over 2 hours${reason ? ` (${reason})` : ''}. Ops was alerted; nothing was refunded. Check it, then Run Again or reject.`
  await saveTaskWait(service, row, { ...wait, alertedAt: new Date().toISOString() }, note.slice(0, 400))
  return 'waiting'
}

async function finishJob(service: SupabaseClient, row: WorkRow): Promise<Outcome> {
  if (!row.byteplus_task_id) return 'waiting'
  const modelKey = row.model_key || ''
  const taskId = row.byteplus_task_id
  // ENG-1521: a file over the size limit is refused again on every run, so the card says why now.
  // It is never failed or refunded here; waitOn still alerts ops after STUCK_MS.
  const notStored = async (reason: string): Promise<Outcome> => {
    if (reason === VIDEO_TOO_LARGE_REASON && !currentTaskWait(row)?.alertedAt) {
      await service
        .from('showcase_intake')
        .update({ generation_error: reason })
        .eq('id', row.id)
        .eq('status', row.status)
        .eq('byteplus_task_id', taskId)
    }
    return waitOn(service, row, reason)
  }

  if (isGenjutsuModel(modelKey)) {
    let polled: HiggsfieldStatusResult
    try {
      polled = await getGenerationStatus(row.byteplus_task_id)
    } catch (err) {
      return waitOn(service, row, clip(err))
    }
    if (polled.status === 'failed' || polled.status === 'nsfw' || polled.status === 'canceled') {
      await failRow(service, row, polled.error || 'Genjutsu 1080p generation failed', row.status)
      return 'failed'
    }
    const outputUrl = polled.outputUrls[0]
    if (polled.status !== 'completed' || !outputUrl || !isAllowedVideoUrl(outputUrl)) return waitOn(service, row, null)
    if (!row.reviewed_by) {
      await failRow(service, row, 'Showcase video has no staff owner', row.status)
      return 'failed'
    }
    const taskSuffix = row.byteplus_task_id ? `-${row.byteplus_task_id.slice(0, 8)}` : ''
    const rowId = row.status === 'finalizing' ? `${row.id}-final${taskSuffix}` : `${row.id}-preview${taskSuffix}`
    const stored = await downloadAndUploadVideo({
      videoUrl: outputUrl,
      publisherId: row.reviewed_by,
      rowId,
      serviceClient: service,
      upsert: true,
    })
    if (!stored.ok) return notStored(stored.reason)
    const phase = row.status
    if (phase === 'finalizing') {
      await mirrorShowcaseToLibrary(service, row, stored)
    }
    const patch = phase === 'finalizing'
      ? {
          status: 'held',
          final_video_url: stored.videoUrl,
          generation_error: null,
          generation_claimed_at: null,
          settings: heldShowcaseSettings(row.settings),
        }
      : { status: 'preview', preview_video_url: stored.videoUrl, generation_error: null, generation_claimed_at: null }
    const { data, error } = await service
      .from('showcase_intake')
      .update(patch)
      .eq('id', row.id)
      .eq('status', phase)
      .select('id')
      .maybeSingle()
    if (error || !data) return 'waiting'
    return phase === 'finalizing' ? 'held' : 'preview'
  }

  let polled: Awaited<ReturnType<typeof pollSeedanceJob>>
  try {
    polled = await pollSeedanceJob(row.byteplus_task_id, row.status === 'finalizing' ? draftApiKey(row) : undefined)
  } catch (err) {
    return waitOn(service, row, clip(err))
  }
  if (polled.status === 'failed') {
    await failRow(service, row, polled.errorMessage || 'Our video failed', row.status)
    return 'failed'
  }
  if (polled.status !== 'succeeded' || !polled.videoUrl || !isAllowedVideoUrl(polled.videoUrl)) return waitOn(service, row, null)
  if (!row.reviewed_by) {
    await failRow(service, row, 'Showcase video has no staff owner', row.status)
    return 'failed'
  }
  const taskSuffix = row.byteplus_task_id ? `-${row.byteplus_task_id.slice(0, 8)}` : ''
  const rowId = row.status === 'finalizing' ? `${row.id}-final${taskSuffix}` : `${row.id}-preview${taskSuffix}`
  const stored = await downloadAndUploadVideo({
    videoUrl: polled.videoUrl,
    publisherId: row.reviewed_by,
    rowId,
    serviceClient: service,
    upsert: true,
  })
  if (!stored.ok) return notStored(stored.reason)
  const phase = row.status
  if (phase === 'finalizing') {
    await mirrorShowcaseToLibrary(service, row, stored)
  }
  const heldSettings = phase === 'finalizing' ? heldShowcaseSettings(row.settings) : null
  const continueFinal = phase === 'generating' && row.settings.rerunFinal === true
  const continuedSettings = continueFinal ? { ...row.settings, rerunFinal: false } : null
  const patch = phase === 'finalizing'
    ? {
        status: 'held',
        final_video_url: stored.videoUrl,
        generation_error: null,
        generation_claimed_at: null,
        settings: heldSettings,
        ...showcaseLogoChoice(heldSettings ?? row.settings),
      }
    : continueFinal
      ? {
          status: 'finalizing' as const,
          preview_video_url: stored.videoUrl,
          byteplus_task_id: null,
          generation_error: null,
          generation_claimed_at: null,
          settings: continuedSettings,
        }
      : { status: 'preview' as const, preview_video_url: stored.videoUrl, generation_error: null, generation_claimed_at: null }
  const { data, error } = await service
    .from('showcase_intake')
    .update(patch)
    .eq('id', row.id)
    .eq('status', phase)
    .select('id')
    .maybeSingle()
  if (error || !data) return 'waiting'
  if (continueFinal) return 'waiting'
  return phase === 'finalizing' ? 'held' : 'preview'
}

async function mirrorShowcaseToLibrary(
  service: SupabaseClient,
  row: WorkRow,
  stored: { videoUrl: string; storagePath: string; storageProvider: string },
): Promise<void> {
  if (!row.reviewed_by || !stored.videoUrl) return
  const settings = (row.settings || {}) as Record<string, unknown>
  const duration = showcaseCreateDuration(settings, row.model_key)
  const genId = crypto.randomUUID()
  try {
    await service.from('ai_video_generations').insert({
      id: genId,
      publisher_id: row.reviewed_by,
      model: row.model_key || 'seedance-2-5',
      prompt: row.prompt || row.owned_prompt || 'Showcase Generation',
      status: 'completed',
      video_url: stored.videoUrl,
      storage_path: stored.storagePath,
      storage_provider: stored.storageProvider,
      duration_sec: duration,
      credit_cost: typeof settings.creditCost === 'number' ? settings.creditCost : 0,
      options: {
        ...settings,
        ...(row.reference_image_url ? { referenceImageUrl: row.reference_image_url } : {}),
        ...(row.review_video_url ? { sourceVideoUrl: row.review_video_url } : {}),
        showcaseId: row.id,
        resolution: (settings.resolution as string) || '1080p',
      },
      created_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
    })
    if (row.title) {
      await service.from('media_asset_metadata').upsert({
        generation_id: genId,
        media_type: 'video',
        publisher_id: row.reviewed_by,
        display_name: row.title,
        is_favorite: false,
      })
    }
  } catch (err) {
    console.error('[showcase-recreation] failed to mirror to ai_video_generations:', err)
  }
}

async function claimRow(service: SupabaseClient, id: string, status: 'generating' | 'finalizing'): Promise<boolean> {
  const staleBefore = new Date(Date.now() - CLAIM_MS).toISOString()
  const { data, error } = await service
    .from('showcase_intake')
    .update({ generation_claimed_at: new Date().toISOString() })
    .eq('id', id)
    .eq('status', status)
    .is('byteplus_task_id', null)
    .is('settings->submitUnknown', null)
    .or(`generation_claimed_at.is.null,generation_claimed_at.lt."${staleBefore}"`)
    .select('id')
    .maybeSingle()
  if (error) throw new Error('Unable to claim the showcase post')
  return Boolean(data)
}

function add(a: ShowcaseAdvance, b: ShowcaseAdvance): ShowcaseAdvance {
  return { published: a.published + b.published, failed: a.failed + b.failed, preview: a.preview + b.preview, held: a.held + b.held }
}

/**
 * Every active post per run, oldest first, so one post stuck on its vendor never holds up the
 * ones behind it (ENG-1454). Posts already handed to ops go last. The 480p draft stays off Home.
 * A finished 1080p file is held off Home. The logo burn that publishes it runs on its own schedule
 * in `GET /api/internal/showcase-logo` (ENG-1520), never here. A submit BytePlus refused is marked
 * failed and is not sent again; one it never answered is held and looked up (ENG-1385).
 */
export async function advanceShowcaseRecreations(service: SupabaseClient): Promise<ShowcaseAdvance> {
  const started = Date.now()
  const { data, error } = await service
    .from('showcase_intake')
    .select(WORK_COLUMNS)
    .in('status', [...ACTIVE])
    .order('reviewed_at', { ascending: true })
    .limit(BATCH)
  if (error) {
    if (missingTable(error)) return IDLE
    throw new Error('Unable to read showcase recreation')
  }
  const rows = (data ?? []) as WorkRow[]
  const handedOff = (row: WorkRow) => Boolean(currentTaskWait(row)?.alertedAt || row.settings?.submitUnknown?.alertedAt)
  const queue = [...rows.filter((row) => !handedOff(row)), ...rows.filter(handedOff)]
  let total = IDLE
  for (const row of queue) {
    if (Date.now() - started > RUN_BUDGET_MS) return total
    try {
      total = add(total, await advanceRow(service, row))
    } catch (err) {
      console.error(`[showcase-recreation] ${row.id} step failed:`, err)
    }
  }
  return total
}

async function advanceRow(service: SupabaseClient, row: WorkRow): Promise<ShowcaseAdvance> {
  if (row.byteplus_task_id) return tally(await finishJob(service, row))
  const hold = row.settings?.submitUnknown
  if (hold) return tally(await settleUnknownSubmit(service, row, hold))

  const claimed = await claimRow(service, row.id, row.status === 'finalizing' ? 'finalizing' : 'generating')
  if (!claimed) return IDLE
  let portraitTried = rememberedPortrait(row.settings) !== null
  try {
    if (row.status === 'finalizing') {
      await submitFinal(service, row)
    } else {
      const posterUrl = await makeStill(service, row)
      if (posterUrl) row.owned_poster_path = posterUrl
      const uploadUrl = posterUrl ? rememberedPortrait(row.settings) : null
      if (uploadUrl) {
        const assetUrl = await portraitAssetUrl(service, row, uploadUrl)
        if (!assetUrl) {
          await rememberPortrait(service, row, uploadUrl)
          return IDLE
        }
        await submitDraft(service, row, assetUrl)
      } else {
        await submitDraft(service, row, posterUrl)
      }
    }
    return IDLE
  } catch (error) {
    if (row.status === 'generating' && !portraitTried && faceBlocked(error)) {
      try {
        const posterUrl = row.owned_poster_path.startsWith('https://') ? row.owned_poster_path : ''
        if (!posterUrl) throw new Error('Character sheet is not ready')
        const uploadUrl = await ownedSheetUrl(service, row, posterUrl)
        portraitTried = true
        await rememberPortrait(service, row, uploadUrl)
        const assetUrl = await portraitAssetUrl(service, row, uploadUrl)
        if (!assetUrl) return IDLE
        await submitDraft(service, row, assetUrl)
        return IDLE
      } catch (portraitError) {
        await failRow(service, row, clip(portraitError), 'generating')
        return tally('failed')
      }
    }
    await failRow(service, row, clip(error), row.status === 'finalizing' ? 'finalizing' : 'generating')
    return tally('failed')
  }
}
