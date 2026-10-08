import type { SupabaseClient } from '@supabase/supabase-js'
import { AI_VIDEO_MODELS } from '@/lib/ai/ai-video-models'
import { MAX_REFERENCE_IMAGE_SIZE, STORAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { generateGptImage } from '@/lib/ai/gpt-image'
import { isAllowedVideoUrl, pollSeedanceJob, submitSeedance25DraftFinal, submitSeedance2Job } from '@/lib/ai/ai-video-providers'
import { uploadImageToStorage } from '@/lib/ai/image-storage'
import { registerOwnedVirtualPortrait, settlePendingLibraryOptions } from '@/lib/ai/byteplus-library'
import { safeFetch } from '@/lib/net/safe-fetch'
import { isFaceBlockError } from '@/lib/story-studio/model-routing'
import { downloadAndUploadVideo, uploadVideoToStorage } from '@/lib/storage/upload-video'
import {
  SEEDANCE_RATIOS,
  SHOWCASE_VARIATION_PROMPT,
  showcaseReferenceUrls,
  showcaseStillAspect,
  showcaseVideoDuration,
  showcaseVideoPrompt,
  type ShowcaseDraft,
} from '@/lib/dashboard/showcase-intake'
import { burnShowcaseLogo, extractShowcaseFrame, showcaseLogoChoice, showcaseLogoReady } from '@/lib/dashboard/showcase-logo'
import { isGenjutsuModel, genjutsuToolOf, type GenjutsuTool } from '@/lib/ai/genjutsu-rules'
import { submitGeneration, getGenerationStatus, type HiggsfieldStatusResult } from '@/lib/studio/higgsfield-client'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'

const GENJUTSU_ENDPOINTS: Record<GenjutsuTool, string> = {
  'motion-transfer': 'higgsfield/genjutsu/motion-transfer/v1.0',
  'object-swap': 'higgsfield/genjutsu/object-swap/v1.0',
  restyle: 'higgsfield/genjutsu/restyle/v1.0',
}

const CLAIM_MS = 6 * 60 * 1000
const SEEDANCE_MODEL_ID = AI_VIDEO_MODELS['seedance-2-5'].modelId
const ACTIVE = ['generating', 'finalizing'] as const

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

function missingColumn(error: { code?: string; message?: string } | null): boolean {
  return error?.code === '42703' || error?.code === 'PGRST204'
}

function clip(error: unknown): string {
  const message = error instanceof Error ? error.message : 'Showcase recreation failed'
  return message.slice(0, 200)
}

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
  if ((data ?? []).length > 0) return true
  const held = await service
    .from('showcase_intake')
    .select('id, logo_corner, logo_width_ratio, logo_margin_px, final_video_url, owned_video_url')
    .eq('status', 'held')
    .not('logo_corner', 'is', null)
    .limit(5)
  if (held.error) {
    if (missingTable(held.error) || missingColumn(held.error)) return false
    throw new Error('Unable to read showcase recreation')
  }
  return ((held.data ?? []) as Pick<WorkRow, 'logo_corner' | 'logo_width_ratio' | 'logo_margin_px' | 'final_video_url' | 'owned_video_url'>[])
    .some((row) => showcaseLogoReady(row) && row.final_video_url?.startsWith('https://') && !row.owned_video_url?.startsWith('https://'))
}

async function failRow(service: SupabaseClient, id: string, message: string, status: WorkStatus): Promise<void> {
  await service
    .from('showcase_intake')
    .update({ status: 'failed', generation_error: message.slice(0, 200), generation_claimed_at: null })
    .eq('id', id)
    .eq('status', status)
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

async function loadReference(url: string): Promise<{ base64: string; mimeType: string }> {
  const response = await safeFetch(url, {
    headers: {
      'user-agent': 'Mozilla/5.0',
      accept: 'image/webp,image/png,image/jpeg,image/*;q=0.8',
    },
    signal: AbortSignal.timeout(20_000),
  })
  if (!response.ok) throw new Error(`Reference image could not be read (${response.status})`)
  const buffer = Buffer.from(await response.arrayBuffer())
  if (buffer.byteLength > MAX_REFERENCE_IMAGE_SIZE) throw new Error('Reference image is too large')
  const mimeType = referencePhotoType(buffer, response.headers.get('content-type'))
  if (!mimeType) throw new Error('Reference image is not a photo')
  return { base64: buffer.toString('base64'), mimeType }
}

async function makeStill(service: SupabaseClient, row: WorkRow): Promise<string> {
  if (row.owned_poster_path.startsWith('https://')) return row.owned_poster_path
  const urls = showcaseReferenceUrls(row.reference_image_url, row.settings ?? {})
  if (urls.length === 0) throw new Error('This post has no reference image')
  const references = []
  for (const url of urls) references.push(await loadReference(url))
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

async function submitDraft(service: SupabaseClient, row: WorkRow, posterUrl: string): Promise<void> {
  const prompt = showcaseVideoPrompt(row.prompt)
  const taskId = await submitSeedance2Job(SEEDANCE_MODEL_ID, prompt, {
    ratio: seedanceRatio(row),
    duration: showcaseVideoDuration(row.settings.prefillDuration),
    resolution: '480p',
    draft: true,
    generate_audio: row.settings.generateAudio !== false,
    watermark: false,
    references: [{ type: 'image', role: 'reference_image', url: posterUrl }],
    safetyIdentifier: row.reviewed_by ?? undefined,
  })
  const { data, error } = await service
    .from('showcase_intake')
    .update({
      byteplus_task_id: taskId,
      draft_task_id: taskId,
      owned_prompt: prompt,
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

async function submitFinal(service: SupabaseClient, row: WorkRow): Promise<void> {
  const modelKey = row.model_key || ''
  if (isGenjutsuModel(modelKey)) {
    const tool = genjutsuToolOf(modelKey) || 'motion-transfer'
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

    const submitted = await submitGeneration(GENJUTSU_ENDPOINTS[tool], body, undefined, { allowMissingPrompt: true })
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
  const taskId = await submitSeedance25DraftFinal(SEEDANCE_MODEL_ID, row.draft_task_id, {
    safetyIdentifier: row.reviewed_by ?? undefined,
  })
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

async function finishJob(service: SupabaseClient, row: WorkRow): Promise<Outcome> {
  if (!row.byteplus_task_id) return 'waiting'
  const modelKey = row.model_key || ''

  if (isGenjutsuModel(modelKey)) {
    let polled: HiggsfieldStatusResult
    try {
      polled = await getGenerationStatus(row.byteplus_task_id)
    } catch {
      return 'waiting'
    }
    if (polled.status === 'failed' || polled.status === 'nsfw' || polled.status === 'canceled') {
      const settings = (row.settings || {}) as Record<string, unknown>
      const creditCost = typeof settings.creditCost === 'number' ? settings.creditCost : 0
      if (creditCost > 0 && row.reviewed_by) {
        try {
          await service.rpc('refund_credits', {
            p_publisher_id: row.reviewed_by,
            p_amount: creditCost,
            p_description: `Showcase generation refund — ${row.id} (${creditCost} credits)`,
          })
        } catch (err) {
          console.error('[showcase-recreation] Failed to refund credits:', err)
        }
      }
      await failRow(service, row.id, polled.error || 'Genjutsu 1080p generation failed', row.status)
      return 'failed'
    }
    const outputUrl = polled.outputUrls[0]
    if (polled.status !== 'completed' || !outputUrl || !isAllowedVideoUrl(outputUrl)) return 'waiting'
    if (!row.reviewed_by) {
      await failRow(service, row.id, 'Showcase video has no staff owner', row.status)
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
    if (!stored.ok) return 'waiting'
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
    polled = await pollSeedanceJob(row.byteplus_task_id)
  } catch {
    return 'waiting'
  }
  if (polled.status === 'failed') {
    const settings = (row.settings || {}) as Record<string, unknown>
    const creditCost = typeof settings.creditCost === 'number' ? settings.creditCost : 0
    if (creditCost > 0 && row.reviewed_by) {
      try {
        await service.rpc('refund_credits', {
          p_publisher_id: row.reviewed_by,
          p_amount: creditCost,
          p_description: `Showcase generation refund — ${row.id} (${creditCost} credits)`,
        })
      } catch (err) {
        console.error('[showcase-recreation] Failed to refund credits:', err)
      }
    }
    await failRow(service, row.id, polled.errorMessage || 'Our video failed', row.status)
    return 'failed'
  }
  if (polled.status !== 'succeeded' || !polled.videoUrl || !isAllowedVideoUrl(polled.videoUrl)) return 'waiting'
  if (!row.reviewed_by) {
    await failRow(service, row.id, 'Showcase video has no staff owner', row.status)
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
  if (!stored.ok) return 'waiting'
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
        ...showcaseLogoChoice(row.settings),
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

async function mirrorShowcaseToLibrary(
  service: SupabaseClient,
  row: WorkRow,
  stored: { videoUrl: string; storagePath: string; storageProvider: string },
): Promise<void> {
  if (!row.reviewed_by || !stored.videoUrl) return
  const settings = (row.settings || {}) as Record<string, unknown>
  const duration = (typeof settings.duration === 'number' ? settings.duration : typeof settings.prefillDuration === 'number' ? settings.prefillDuration : 10)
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
    .or(`generation_claimed_at.is.null,generation_claimed_at.lt."${staleBefore}"`)
    .select('id')
    .maybeSingle()
  if (error) throw new Error('Unable to claim the showcase post')
  return Boolean(data)
}

async function readStoredVideo(service: SupabaseClient, url: string): Promise<Buffer> {
  const marker = '/ai_videos/'
  const index = url.indexOf(marker)
  if (index >= 0) {
    const objectPath = decodeURIComponent(url.slice(index + marker.length).split('?')[0])
    const downloaded = await service.storage.from('ai_videos').download(objectPath)
    if (!downloaded.error && downloaded.data) return Buffer.from(await downloaded.data.arrayBuffer())
  }
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(`Could not read the 1080p file (${response.status})`)
  return Buffer.from(await response.arrayBuffer())
}

async function publishWithLogo(service: SupabaseClient, row: WorkRow): Promise<Outcome> {
  const plan = showcaseLogoReady(row)
  if (!plan || !row.final_video_url?.startsWith('https://') || !row.reviewed_by) return 'waiting'
  const staleBefore = new Date(Date.now() - CLAIM_MS).toISOString()
  const claimed = await service
    .from('showcase_intake')
    .update({ generation_claimed_at: new Date().toISOString() })
    .eq('id', row.id)
    .eq('status', 'held')
    .or(`generation_claimed_at.is.null,generation_claimed_at.lt."${staleBefore}"`)
    .select('id')
    .maybeSingle()
  if (claimed.error) throw new Error('Unable to claim the showcase logo')
  if (!claimed.data) return 'waiting'
  try {
    const video = await readStoredVideo(service, row.final_video_url)
    const burned = await burnShowcaseLogo({
      video,
      corner: plan.corner,
      widthRatio: plan.widthRatio,
      marginPx: plan.marginPx,
      modelKey: row.model_key,
    })
    const stored = await uploadVideoToStorage(burned, row.reviewed_by, `${row.id}-logo`, service, true)
    let posterUrl: string | undefined
    try {
      const frame = await extractShowcaseFrame(burned, 0.5)
      const framePath = `showcase/${row.id}-frame.jpg`
      const uploaded = await service.storage.from('ai-generated-images').upload(framePath, frame, { contentType: 'image/jpeg', upsert: true })
      if (!uploaded.error) {
        posterUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai-generated-images/${framePath}`
      }
    } catch {
      // frame fallback preserves existing poster path
    }
    const { data, error } = await service
      .from('showcase_intake')
      .update({
        status: 'published',
        owned_video_url: stored.videoUrl,
        ...(posterUrl ? { owned_poster_path: posterUrl } : {}),
        generation_error: null,
        generation_claimed_at: null,
      })
      .eq('id', row.id)
      .eq('status', 'held')
      .select('id')
      .maybeSingle()
    if (error || !data) return 'waiting'
    return 'published'
  } catch (error) {
    await service
      .from('showcase_intake')
      .update({ generation_error: clip(error), generation_claimed_at: null })
      .eq('id', row.id)
      .eq('status', 'held')
    return 'waiting'
  }
}

/**
 * One post per run. The 480p draft stays off Home. 1080p stays off Home until the logo
 * corner, width, and margin are all stored. A thrown submit is marked failed and is not sent again.
 */
export async function advanceShowcaseRecreations(service: SupabaseClient): Promise<ShowcaseAdvance> {
  const { data, error } = await service
    .from('showcase_intake')
    .select(WORK_COLUMNS)
    .in('status', [...ACTIVE])
    .order('reviewed_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) {
    if (missingTable(error)) return IDLE
    throw new Error('Unable to read showcase recreation')
  }
  const row = data as WorkRow | null
  if (!row) {
    const held = await service
      .from('showcase_intake')
      .select(WORK_COLUMNS)
      .eq('status', 'held')
      .not('logo_corner', 'is', null)
      .order('reviewed_at', { ascending: true })
      .limit(5)
    if (held.error) {
      if (missingTable(held.error) || missingColumn(held.error)) return IDLE
      throw new Error('Unable to read showcase recreation')
    }
    const ready = ((held.data ?? []) as WorkRow[]).find((candidate) =>
      showcaseLogoReady(candidate) && candidate.final_video_url?.startsWith('https://') && !candidate.owned_video_url?.startsWith('https://'))
    return ready ? tally(await publishWithLogo(service, ready)) : IDLE
  }

  if (row.byteplus_task_id) return tally(await finishJob(service, row))

  const claimed = await claimRow(service, row.id, row.status === 'finalizing' ? 'finalizing' : 'generating')
  if (!claimed) return IDLE
  let portraitTried = rememberedPortrait(row.settings) !== null
  try {
    if (row.status === 'finalizing') {
      await submitFinal(service, row)
    } else {
      const posterUrl = await makeStill(service, row)
      row.owned_poster_path = posterUrl
      const uploadUrl = rememberedPortrait(row.settings)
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
        await failRow(service, row.id, clip(portraitError), 'generating')
        return tally('failed')
      }
    }
    await failRow(service, row.id, clip(error), row.status === 'finalizing' ? 'finalizing' : 'generating')
    return tally('failed')
  }
}
