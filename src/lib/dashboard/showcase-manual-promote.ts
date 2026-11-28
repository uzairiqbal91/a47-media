import { revalidatePath } from 'next/cache'
import { createServiceClient } from '@/lib/supabase/server'
import { canOpenShowcaseReview } from '@/lib/dashboard/showcase-reviewers'
import { postShowcaseLogoJob } from '@/lib/dashboard/showcase-logo-dispatch'
import { publishHeldShowcaseInline } from '@/lib/dashboard/showcase-logo-publish'
import { showcaseFfmpegPath } from '@/lib/dashboard/showcase-logo'
import {
  showcasePixelSize,
  showcaseStorageObjectPath,
  OWNED_SHOWCASE_POSTER,
} from '@/lib/dashboard/showcase-intake'
import {
  extractGenerationReferences,
  generateShowcaseTitleSummary,
  promoteShowcaseInline,
  type PromoteShowcaseInput,
} from '@/lib/dashboard/showcase-promote-publish'
import { foreignObjectIn, namesForeignObject } from '@/lib/storage/owned-media-url'
import { writeWithUseCase, type ShowcaseUseCase } from '@/lib/dashboard/showcase-use-cases'

export {
  extractGenerationReferences,
  fetchOrDownloadMedia,
  generateShowcaseTitleSummary,
} from '@/lib/dashboard/showcase-promote-publish'
export type { PromoteShowcaseInput } from '@/lib/dashboard/showcase-promote-publish'

export type StaffCompletedGeneration = {
  id: string
  model: string
  prompt: string
  videoUrl: string | null
  rawVideoUrl: string | null
  duration: number
  aspectRatio: string | null
  resolution: string
  generateAudio: boolean
  referenceImageUrl: string | null
  referenceImageUrls: string[]
  createdAt: string
}

export async function loadStaffCompletedGenerations(
  userId: string,
  limit = 20,
): Promise<StaffCompletedGeneration[]> {
  const service = await createServiceClient()
  const { data, error } = await service
    .from('ai_video_generations')
    .select('id, publisher_id, model, prompt, status, video_url, duration_sec, options, created_at')
    .eq('publisher_id', userId)
    .eq('status', 'completed')
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error || !data) return []

  const videoPaths = data
    .map((r) => showcaseStorageObjectPath(r.video_url, 'ai_videos'))
    .filter((p): p is string => Boolean(p))

  const signedMap = new Map<string, string>()
  if (videoPaths.length > 0) {
    const signed = await service.storage.from('ai_videos').createSignedUrls(videoPaths, 3600)
    for (const item of signed.data ?? []) {
      if (item.path && item.signedUrl) signedMap.set(item.path, item.signedUrl)
    }
  }

  const refGenPaths = data
    .map((r) => {
      const refs = extractGenerationReferences(r.options)
      return showcaseStorageObjectPath(refs.referenceImageUrl, 'ai-generated-images')
        || showcaseStorageObjectPath(refs.referenceImageUrl, 'ai_videos')
    })
    .filter((p): p is string => Boolean(p))

  const signedRefs = new Map<string, string>()
  if (refGenPaths.length > 0) {
    const signedImages = await service.storage.from('ai-generated-images').createSignedUrls(refGenPaths, 3600)
    for (const item of signedImages.data ?? []) {
      if (item.path && item.signedUrl) signedRefs.set(item.path, item.signedUrl)
    }
    const signedVideos = await service.storage.from('ai_videos').createSignedUrls(refGenPaths, 3600)
    for (const item of signedVideos.data ?? []) {
      if (item.path && item.signedUrl) signedRefs.set(item.path, item.signedUrl)
    }
  }

  return data.map((row) => {
    const vPath = showcaseStorageObjectPath(row.video_url, 'ai_videos')
    const playbackUrl = (vPath && signedMap.get(vPath)) ?? row.video_url
    const refs = extractGenerationReferences(row.options)
    const rPath = showcaseStorageObjectPath(refs.referenceImageUrl, 'ai-generated-images')
      || showcaseStorageObjectPath(refs.referenceImageUrl, 'ai_videos')
    const signedRef = (rPath && signedRefs.get(rPath)) ?? refs.referenceImageUrl
    const opts = (row.options || {}) as Record<string, unknown>
    const ratio = typeof opts.ratio === 'string'
      ? opts.ratio
      : typeof opts.aspect_ratio === 'string'
        ? opts.aspect_ratio
        : null
    const dur = typeof opts.duration === 'number'
      ? opts.duration
      : typeof row.duration_sec === 'number'
        ? row.duration_sec
        : 5

    return {
      id: row.id,
      model: row.model,
      prompt: row.prompt,
      videoUrl: playbackUrl,
      rawVideoUrl: row.video_url,
      duration: dur,
      aspectRatio: ratio,
      resolution: typeof opts.resolution === 'string' ? opts.resolution : '720p',
      generateAudio: typeof opts.generate_audio === 'boolean'
        ? opts.generate_audio
        : typeof opts.generateAudio === 'boolean'
          ? opts.generateAudio
          : true,
      referenceImageUrl: signedRef,
      referenceImageUrls: refs.referenceImageUrls,
      createdAt: row.created_at,
    }
  })
}

export async function promoteToPublishedShowcase(
  input: PromoteShowcaseInput,
  options?: { inline?: boolean; ffmpegPath?: string | null },
): Promise<{ success: true; id: string; title: string; modelKey: string }> {
  if (!canOpenShowcaseReview({ email: input.actorEmail, isStaff: input.actorIsStaff === true })) {
    throw new Error('Showcase reviewer authorization required')
  }
  if (!options?.inline && !showcaseFfmpegPath()) {
    const service = await createServiceClient()
    const stamp = crypto.randomUUID()
    let videoUrl = input.videoUrl
    let referenceImageUrl = input.referenceImageUrl ?? null
    if (input.videoBuffer) {
      const storagePath = `showcase/incoming/${stamp}.mp4`
      const uploaded = await service.storage.from('ai_videos').upload(storagePath, input.videoBuffer, { contentType: 'video/mp4', upsert: true })
      if (uploaded.error) throw new Error(`Failed to store the showcase video: ${uploaded.error.message}`)
      videoUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/${storagePath}`
    }
    if (input.referenceImageBuffer) {
      const storagePath = `showcase/incoming/${stamp}-ref.png`
      const uploaded = await service.storage.from('ai_videos').upload(storagePath, input.referenceImageBuffer, { contentType: 'image/png', upsert: true })
      if (uploaded.error) throw new Error(`Failed to store the showcase reference: ${uploaded.error.message}`)
      referenceImageUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/${storagePath}`
    }
    const payload = await postShowcaseLogoJob({
      op: 'promote',
      input: {
        actorId: input.actorId,
        actorEmail: input.actorEmail,
        actorIsStaff: input.actorIsStaff === true,
        generationId: input.generationId ?? null,
        videoUrl,
        modelKey: input.modelKey,
        title: input.title,
        prompt: input.prompt,
        durationSec: input.durationSec ?? null,
        aspectRatio: input.aspectRatio ?? null,
        resolution: input.resolution ?? null,
        generateAudio: input.generateAudio ?? null,
        referenceImageUrl,
        referenceImageUrls: input.referenceImageUrls,
        sourceVideoUrl: input.sourceVideoUrl ?? null,
        useCase: input.useCase ?? null,
      },
    })
    return payload as { success: true; id: string; title: string; modelKey: string }
  }

  const binary = options?.ffmpegPath ?? showcaseFfmpegPath()
  if (!binary) throw new Error('ffmpeg is not available for the showcase logo')
  return promoteShowcaseInline(input, binary)
}

export type QueueGenerationForShowcaseReviewInput = {
  actorId: string
  actorEmail: string
  actorIsStaff?: boolean
  generationId: string
  title?: string
  useCase?: ShowcaseUseCase | null
}

export async function queueGenerationForShowcaseReview(
  input: QueueGenerationForShowcaseReviewInput,
): Promise<{ success: true; id: string; status: 'held' | 'preview'; title: string }> {
  if (!canOpenShowcaseReview({ email: input.actorEmail, isStaff: input.actorIsStaff === true })) {
    throw new Error('Showcase reviewer authorization required')
  }

  const service = await createServiceClient()
  const { data: gen, error: genError } = await service
    .from('ai_video_generations')
    .select('id, publisher_id, model, prompt, status, video_url, duration_sec, options, external_task_id, seedance_draft_role, account_index')
    .eq('id', input.generationId)
    .maybeSingle()

  if (genError || !gen) throw new Error('Video generation not found')
  if (gen.status !== 'completed' || !gen.video_url) throw new Error('Video generation is not completed')
  // ENG-2367: `video_url` and `options` are their maker's to edit.
  if (namesForeignObject(gen.video_url, gen.publisher_id) || foreignObjectIn(gen.options, gen.publisher_id)) throw new Error('A file of this video is not in its maker\'s folder')

  const modelKey = gen.model || 'seedance-2-5'
  const prompt = (gen.prompt || '').trim()
  const opts = (gen.options || {}) as Record<string, unknown>
  const durationSec = (typeof opts.duration === 'number' ? opts.duration : typeof opts.sourceDurationSec === 'number' ? opts.sourceDurationSec : gen.duration_sec) ?? 5
  const aspectRatio = typeof opts.ratio === 'string' ? opts.ratio : typeof opts.aspect_ratio === 'string' ? opts.aspect_ratio : '16:9'
  const rawResolution = typeof opts.resolution === 'string' ? opts.resolution : '720p'
  const isAlready1080p = rawResolution.toLowerCase() === '1080p'
  const resolution = isAlready1080p ? '1080p' : rawResolution.toLowerCase()
  // A Seedance 2.5 preview is a BytePlus draft. Its 1080p must finish that draft on the same account.
  const draftTaskId = !isAlready1080p && gen.model === 'seedance-2-5' && gen.seedance_draft_role === 'preview' && typeof gen.external_task_id === 'string' && gen.external_task_id
    ? gen.external_task_id
    : null
  const draftAccount = draftTaskId
    ? { taskId: draftTaskId, index: typeof gen.account_index === 'number' ? gen.account_index : 0 }
    : null
  const pixels = showcasePixelSize(aspectRatio, resolution)
  const generateAudio = Boolean(opts.generate_audio ?? opts.generateAudio ?? true)
  const refs = extractGenerationReferences(opts)

  const finalTitle = input.title?.trim() || await generateShowcaseTitleSummary(prompt, 'A47 Showcase')
  const showcaseId = crypto.randomUUID()
  const sourceId = `staff-review-${gen.id}-${Date.now()}`
  const nowIso = new Date().toISOString()
  const initialStatus: 'held' | 'preview' = isAlready1080p ? 'held' : 'preview'

  const { error: insertError } = await writeWithUseCase({
      id: showcaseId,
      source_id: sourceId,
      status: initialStatus,
      runnable: true,
      job_type: 'staff_review',
      model_key: modelKey,
      title: finalTitle,
      prompt,
      settings: {
        duration: durationSec,
        prefillDuration: durationSec,
        ...(pixels ? { width: pixels.width, height: pixels.height } : {}),
        aspectRatio,
        resolution,
        generateAudio,
        sourceVideoUrl: refs.sourceVideoUrl,
        attachedVideoUrl: refs.sourceVideoUrl,
        referenceImageUrls: refs.referenceImageUrls,
        ...(opts.presetId ? { presetId: opts.presetId } : {}),
        videoUrl: refs.sourceVideoUrl || gen.video_url,
        imageUrls: refs.referenceImageUrls,
        ...(draftAccount ? { draftAccount } : {}),
      },
      draft_task_id: draftTaskId,
      review_video_url: refs.sourceVideoUrl || gen.video_url,
      preview_video_url: gen.video_url,
      final_video_url: isAlready1080p ? gen.video_url : null,
      reference_image_url: refs.referenceImageUrl,
      owned_poster_path: refs.referenceImageUrl || OWNED_SHOWCASE_POSTER,
      reviewed_by: input.actorId,
      reviewed_at: nowIso,
      source_published_at: nowIso,
      use_case: input.useCase ?? null,
    }, (row) => service.from('showcase_intake').insert(row))

  if (insertError) {
    throw new Error(`Failed to queue generation for showcase review: ${insertError.message}`)
  }

  revalidatePath('/dashboard/showcase-review')

  return {
    success: true,
    id: showcaseId,
    status: initialStatus,
    title: finalTitle,
  }
}

export async function publishHeldShowcasePost(
  id: string,
  actorId: string,
  title?: string,
  servicePromise?: ReturnType<typeof createServiceClient>,
  options?: { inline?: boolean; ffmpegPath?: string | null },
): Promise<{ success: true; id: string; ownedVideoUrl: string }> {
  if (!options?.inline && !showcaseFfmpegPath()) {
    const payload = await postShowcaseLogoJob({
      op: 'publish-held',
      id,
      actorId,
      ...(title ? { title } : {}),
    })
    return payload as { success: true; id: string; ownedVideoUrl: string }
  }
  const binary = options?.ffmpegPath ?? showcaseFfmpegPath()
  if (!binary) throw new Error('ffmpeg is not available for the showcase logo')
  const service = await (servicePromise ?? createServiceClient())
  return publishHeldShowcaseInline(service, id, actorId, binary, title)
}
