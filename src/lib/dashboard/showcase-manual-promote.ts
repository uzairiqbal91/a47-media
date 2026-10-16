import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { revalidatePath } from 'next/cache'
import { createServiceClient } from '@/lib/supabase/server'
import { canOpenShowcaseReview } from '@/lib/dashboard/showcase-reviewers'
import { probeMedia } from '@/lib/clip-reel/compose-seventy-thirty'
import { postShowcaseLogoJob } from '@/lib/dashboard/showcase-logo-dispatch'
import { publishHeldShowcaseInline } from '@/lib/dashboard/showcase-logo-publish'
import {
  burnShowcaseLogo,
  extractShowcaseFrame,
  showcaseFfmpegPath,
  showcaseLogoChoice,
} from '@/lib/dashboard/showcase-logo'
import {
  suggestShowcaseTitle,
  showcasePixelSize,
  showcaseStorageObjectPath,
  OWNED_SHOWCASE_POSTER,
} from '@/lib/dashboard/showcase-intake'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { PROMPT_ENHANCER_MODEL } from '@/lib/ai/text-models'

export async function generateShowcaseTitleSummary(
  prompt: string,
  fallback = 'A47 Showcase',
): Promise<string> {
  const trimmed = prompt.trim()
  if (!trimmed) return fallback
  try {
    const res = await callOpenRouter(
      'You are a creative director. Given a video description or prompt, generate an evocative, punchy 2 to 3 word title summarizing the scene (e.g. "Urban Dance Transfer", "Neon Night Ride", "Pink Drift", "Sushi Bistro"). Return ONLY the 2-3 word title with no quotation marks, no punctuation, and nothing else.',
      trimmed,
      {
        temperature: 0.4,
        maxTokens: 20,
        timeout: 8_000,
        tag: 'utility.showcase-title',
        model: PROMPT_ENHANCER_MODEL,
      },
    )
    const cleaned = res.trim().replace(/^["']|["']$/g, '').replace(/[.!?]+$/, '').trim()
    const words = cleaned.split(/\s+/).filter(Boolean)
    if (words.length >= 1 && words.length <= 4) {
      return words
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
        .join(' ')
    }
  } catch {
    // fallback below
  }
  return suggestShowcaseTitle(trimmed, fallback)
}

export function extractGenerationReferences(options: unknown): {
  referenceImageUrl: string | null
  referenceImageUrls: string[]
  sourceVideoUrl: string | null
} {
  const urls: string[] = []
  let sourceVideoUrl: string | null = null
  if (options && typeof options === 'object') {
    const opts = options as Record<string, unknown>
    const vCandidate = opts.videoUrl ?? opts.sourceVideoUrl ?? opts.inputVideoUrl ?? opts.source_video_url ?? opts.input_video_url
    if (typeof vCandidate === 'string' && vCandidate.startsWith('http')) {
      sourceVideoUrl = vCandidate
    }
    if (Array.isArray(opts.references)) {
      for (const ref of opts.references) {
        if (typeof ref === 'string' && ref.startsWith('http')) {
          urls.push(ref)
        } else if (ref && typeof ref === 'object') {
          const r = ref as Record<string, unknown>
          if (typeof r.url === 'string' && r.url.startsWith('http')) {
            if (r.type === 'video' && !sourceVideoUrl) {
              sourceVideoUrl = r.url
            } else if (r.type === 'image' || r.role === 'reference_image' || r.role === 'first_frame' || !r.role) {
              urls.push(r.url)
            }
          }
        }
      }
    }
    if (Array.isArray(opts.imageUrls)) {
      for (const u of opts.imageUrls) {
        if (typeof u === 'string' && u.startsWith('http')) urls.push(u)
      }
    }
    if (typeof opts.referenceImageUrl === 'string' && opts.referenceImageUrl.startsWith('http')) {
      urls.push(opts.referenceImageUrl)
    }
    if (typeof opts.imageUrl === 'string' && opts.imageUrl.startsWith('http')) {
      urls.push(opts.imageUrl)
    }
    if (typeof opts.imgUrl === 'string' && opts.imgUrl.startsWith('http')) {
      urls.push(opts.imgUrl)
    }
    if (typeof opts.firstFrameUrl === 'string' && opts.firstFrameUrl.startsWith('http')) {
      urls.push(opts.firstFrameUrl)
    }
    if (typeof opts.motionImageUrl === 'string' && opts.motionImageUrl.startsWith('http')) {
      urls.push(opts.motionImageUrl)
    }
    if (typeof opts.inputImageUrl === 'string' && opts.inputImageUrl.startsWith('http')) {
      urls.push(opts.inputImageUrl)
    }
  }
  const unique = [...new Set(urls)]
  return {
    referenceImageUrl: unique[0] ?? null,
    referenceImageUrls: unique,
    sourceVideoUrl,
  }
}

export async function fetchOrDownloadMedia(
  url: string,
  servicePromise?: ReturnType<typeof createServiceClient>,
): Promise<Buffer> {
  const serviceClient = await (servicePromise ?? createServiceClient())
  const aiVideosPath = showcaseStorageObjectPath(url, 'ai_videos')
  if (aiVideosPath) {
    const dl = await serviceClient.storage.from('ai_videos').download(aiVideosPath)
    if (!dl.error && dl.data) {
      return Buffer.from(await dl.data.arrayBuffer())
    }
  }
  const aiImagesPath = showcaseStorageObjectPath(url, 'ai-generated-images')
  if (aiImagesPath) {
    const dl = await serviceClient.storage.from('ai-generated-images').download(aiImagesPath)
    if (!dl.error && dl.data) {
      return Buffer.from(await dl.data.arrayBuffer())
    }
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(60_000) })
  if (!res.ok) throw new Error(`Failed to download media (${res.status}): ${url}`)
  return Buffer.from(await res.arrayBuffer())
}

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

export type PromoteShowcaseInput = {
  actorId: string
  actorEmail: string
  actorIsStaff?: boolean
  generationId?: string | null
  videoBuffer?: Buffer
  videoUrl?: string
  modelKey?: string
  title?: string
  prompt?: string
  durationSec?: number | null
  aspectRatio?: string | null
  resolution?: string | null
  generateAudio?: boolean | null
  referenceImageUrl?: string | null
  referenceImageUrls?: string[]
  referenceImageBuffer?: Buffer
  sourceVideoUrl?: string | null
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
      },
    })
    return payload as { success: true; id: string; title: string; modelKey: string }
  }

  const service = await createServiceClient()
  let modelKey = input.modelKey || 'seedance-2-5'
  let prompt = (input.prompt || '').trim()
  let durationSec = input.durationSec ?? 5
  let aspectRatio = input.aspectRatio ?? '16:9'
  let resolution = input.resolution ?? '720p'
  let generateAudio = input.generateAudio ?? true
  let referenceImageUrl = input.referenceImageUrl ?? null
  let referenceImageUrls = input.referenceImageUrls ?? (referenceImageUrl ? [referenceImageUrl] : [])
  let attachedSourceVideoUrl: string | null = input.sourceVideoUrl ?? null
  let rawSourceVideoUrl = input.videoUrl ?? null
  let sourceVideoBuffer = input.videoBuffer

  if (input.generationId) {
    const { data: gen, error: genError } = await service
      .from('ai_video_generations')
      .select('id, publisher_id, model, prompt, status, video_url, duration_sec, options')
      .eq('id', input.generationId)
      .maybeSingle()

    if (genError || !gen) throw new Error('Video generation not found')
    if (gen.status !== 'completed' || !gen.video_url) throw new Error('Video generation is not completed')

    modelKey = input.modelKey || gen.model || 'seedance-2-5'
    prompt = (input.prompt?.trim() || gen.prompt || '').trim()
    const opts = (gen.options || {}) as Record<string, unknown>
    durationSec = input.durationSec ?? (typeof opts.duration === 'number' ? opts.duration : typeof opts.sourceDurationSec === 'number' ? opts.sourceDurationSec : gen.duration_sec) ?? 5
    aspectRatio = input.aspectRatio ?? (typeof opts.ratio === 'string' ? opts.ratio : typeof opts.aspect_ratio === 'string' ? opts.aspect_ratio : '16:9')
    resolution = input.resolution ?? (typeof opts.resolution === 'string' ? opts.resolution : '720p')
    generateAudio = input.generateAudio ?? Boolean(opts.generate_audio ?? opts.generateAudio ?? true)
    const refs = extractGenerationReferences(opts)
    if (!referenceImageUrl) {
      referenceImageUrl = refs.referenceImageUrl
      referenceImageUrls = refs.referenceImageUrls
    }
    if (!attachedSourceVideoUrl) {
      attachedSourceVideoUrl = refs.sourceVideoUrl
    }
    rawSourceVideoUrl = gen.video_url
    if (!sourceVideoBuffer) {
      sourceVideoBuffer = await fetchOrDownloadMedia(gen.video_url, Promise.resolve(service))
    }
  } else if (!sourceVideoBuffer && input.videoUrl) {
    sourceVideoBuffer = await fetchOrDownloadMedia(input.videoUrl, Promise.resolve(service))
  }

  if (!sourceVideoBuffer) {
    throw new Error('Video file or valid video URL is required')
  }

  const customTitleProvided = Boolean(
    input.title &&
    input.title.trim().length > 0 &&
    input.title.trim() !== prompt &&
    !prompt.startsWith(input.title.trim()) &&
    input.title.trim().split(/\s+/).length <= 4
  )
  const finalTitle = customTitleProvided
    ? input.title!.trim()
    : await generateShowcaseTitleSummary(prompt, 'A47 Showcase')

  // Probe media dimensions and duration
  const dir = await mkdtemp(join(tmpdir(), 'showcase-probe-'))
  let probedWidth = 1280
  let probedHeight = 720
  try {
    const probePath = join(dir, 'in.mp4')
    await writeFile(probePath, sourceVideoBuffer)
    const probed = await probeMedia(probePath, options?.ffmpegPath)
    if (probed.width && probed.height) {
      probedWidth = probed.width
      probedHeight = probed.height
    }
    if (probed.durationSeconds && Number.isFinite(probed.durationSeconds)) {
      durationSec = input.durationSec ?? Math.round(probed.durationSeconds)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }

  const logoPlan = showcaseLogoChoice({
    width: probedWidth,
    height: probedHeight,
    aspectRatio,
  })

  // Burn logo
  const burnedVideo = await burnShowcaseLogo({
    video: sourceVideoBuffer,
    corner: logoPlan.logo_corner,
    widthRatio: logoPlan.logo_width_ratio,
    marginPx: logoPlan.logo_margin_px,
    modelKey,
    ffmpegPath: options?.ffmpegPath,
  })

  // Extract poster frame at 0.5s
  const posterFrame = await extractShowcaseFrame(burnedVideo, 0.5, options?.ffmpegPath)

  const showcaseId = crypto.randomUUID()
  const videoStoragePath = `showcase/${showcaseId}.mp4`
  const posterStoragePath = `showcase/${showcaseId}-poster.jpg`

  const uploadVideo = await service.storage.from('ai_videos').upload(videoStoragePath, burnedVideo, {
    contentType: 'video/mp4',
    upsert: true,
  })
  if (uploadVideo.error) throw new Error(`Failed to upload burned video: ${uploadVideo.error.message}`)

  const uploadPoster = await service.storage.from('ai_videos').upload(posterStoragePath, posterFrame, {
    contentType: 'image/jpeg',
    upsert: true,
  })
  if (uploadPoster.error) throw new Error(`Failed to upload poster frame: ${uploadPoster.error.message}`)

  const ownedVideoUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/${videoStoragePath}`
  const ownedPosterPath = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/${posterStoragePath}`

  // Reference image durability
  let finalRefUrl = referenceImageUrl
  let finalRefUrls = [...referenceImageUrls]

  if (input.referenceImageBuffer) {
    const refPath = `showcase/${showcaseId}-reference.png`
    const up = await service.storage.from('ai_videos').upload(refPath, input.referenceImageBuffer, {
      contentType: 'image/png',
      upsert: true,
    })
    if (!up.error) {
      finalRefUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/${refPath}`
      finalRefUrls = [finalRefUrl]
    }
  } else if (referenceImageUrl) {
    try {
      const refBuf = await fetchOrDownloadMedia(referenceImageUrl, Promise.resolve(service))
      const refPath = `showcase/${showcaseId}-reference.png`
      const up = await service.storage.from('ai_videos').upload(refPath, refBuf, {
        contentType: 'image/png',
        upsert: true,
      })
      if (!up.error) {
        finalRefUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/${refPath}`
        finalRefUrls = [finalRefUrl, ...referenceImageUrls.slice(1)]
      }
    } catch {
      // keep original referenceImageUrl
    }
  }

  // Attached source video durability (e.g. for motion transfer)
  let finalAttachedVideoUrl: string | null = null
  if (attachedSourceVideoUrl) {
    try {
      const srcBuf = await fetchOrDownloadMedia(attachedSourceVideoUrl, Promise.resolve(service))
      const srcPath = `showcase/${showcaseId}-source.mp4`
      const up = await service.storage.from('ai_videos').upload(srcPath, srcBuf, {
        contentType: 'video/mp4',
        upsert: true,
      })
      if (!up.error) {
        finalAttachedVideoUrl = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/ai_videos/${srcPath}`
      } else {
        finalAttachedVideoUrl = attachedSourceVideoUrl
      }
    } catch {
      finalAttachedVideoUrl = attachedSourceVideoUrl
    }
  }

  const nowIso = new Date().toISOString()
  const sourceId = `promoted-${input.generationId ? `${input.generationId}-${Date.now()}` : showcaseId}`

  const { error: insertError } = await service
    .from('showcase_intake')
    .insert({
      id: showcaseId,
      source_id: sourceId,
      status: 'published',
      runnable: true,
      job_type: 'manual',
      model_key: modelKey,
      title: finalTitle,
      prompt,
      settings: {
        duration: durationSec,
        prefillDuration: durationSec,
        width: probedWidth,
        height: probedHeight,
        aspectRatio,
        resolution,
        generateAudio,
        sourceVideoUrl: finalAttachedVideoUrl,
        attachedVideoUrl: finalAttachedVideoUrl,
        referenceImageUrls: finalRefUrls,
      },
      review_video_url: finalAttachedVideoUrl || rawSourceVideoUrl,
      owned_video_url: ownedVideoUrl,
      owned_poster_path: ownedPosterPath,
      reference_image_url: finalRefUrl,
      reviewed_at: nowIso,
      reviewed_by: input.actorId,
      source_published_at: nowIso,
      logo_corner: logoPlan.logo_corner,
      logo_width_ratio: logoPlan.logo_width_ratio,
      logo_margin_px: logoPlan.logo_margin_px,
    })

  if (insertError) {
    throw new Error(`Failed to publish showcase item: ${insertError.message}`)
  }

  revalidatePath('/dashboard')
  revalidatePath('/dashboard/showcase-review')
  revalidatePath('/dashboard/showcase-review/approved')

  return {
    success: true,
    id: showcaseId,
    title: finalTitle,
    modelKey,
  }
}

export type QueueGenerationForShowcaseReviewInput = {
  actorId: string
  actorEmail: string
  actorIsStaff?: boolean
  generationId: string
  title?: string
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

  const { error: insertError } = await service
    .from('showcase_intake')
    .insert({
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
    })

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
