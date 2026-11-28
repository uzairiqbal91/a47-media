import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { revalidatePath } from 'next/cache'
import { createServiceClient } from '@/lib/supabase/server'
import { canOpenShowcaseReview } from '@/lib/dashboard/showcase-reviewers'
import {
  burnShowcaseLogo,
  extractShowcaseFrame,
  showcaseLogoChoice,
  showcaseVideoSize,
} from '@/lib/dashboard/showcase-logo-exec'
import { suggestShowcaseTitle, showcaseStorageObjectPath } from '@/lib/dashboard/showcase-intake'
import { callOpenRouter } from '@/lib/ai/openrouter'
import { PROMPT_ENHANCER_MODEL } from '@/lib/ai/text-models'
import { foreignObjectIn, namesForeignObject } from '@/lib/storage/owned-media-url'
import { parseShowcaseUseCase, writeWithUseCase, type ShowcaseUseCase } from '@/lib/dashboard/showcase-use-cases'
import { revalidateShowcaseHome } from '@/lib/dashboard/showcase-card-cache'
import { storeShowcaseCardMedia } from '@/lib/dashboard/showcase-card-media'

/**
 * The burn-and-publish half of "Put into Showcase" (ENG-1350).
 *
 * Runs inside `/api/internal/showcase-logo`, the one function that ships ffmpeg. Keep this module
 * free of `ffmpeg-static` and `compose-seventy-thirty`: importing that package traces the repo
 * into the worker and pushes it past the 250MB function limit.
 */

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

/** Longest title a card shows in full. */
export const SHOWCASE_TITLE_MAX = 80

/**
 * The reviewer's typed title, or null when there is none to keep (empty, or just the prompt or
 * its first words, which the form sends when nothing was typed). ENG-1316: a typed title over four
 * words used to be replaced by an AI title without a word; any length is kept now, cut at 80.
 */
export function showcaseTypedTitle(title: string | undefined, prompt: string): string | null {
  const typed = (title ?? '').trim().replace(/\s+/g, ' ')
  if (!typed || typed === prompt || prompt.startsWith(typed)) return null
  return typed.length > SHOWCASE_TITLE_MAX ? `${typed.slice(0, SHOWCASE_TITLE_MAX - 1).trimEnd()}…` : typed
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
  /** ENG-1316: the Home section. Null = "More from A47". */
  useCase?: ShowcaseUseCase | null
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined
}

function nullableString(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null
}

/** Rebuilds the promote input the server action sent as JSON. Files were uploaded before dispatch. */
export function promoteInputFromJob(raw: Record<string, unknown>): PromoteShowcaseInput {
  return {
    actorId: typeof raw.actorId === 'string' ? raw.actorId : '',
    actorEmail: typeof raw.actorEmail === 'string' ? raw.actorEmail : '',
    actorIsStaff: raw.actorIsStaff === true,
    generationId: nullableString(raw.generationId),
    videoUrl: optionalString(raw.videoUrl),
    modelKey: optionalString(raw.modelKey),
    title: optionalString(raw.title),
    prompt: optionalString(raw.prompt),
    durationSec: typeof raw.durationSec === 'number' && Number.isFinite(raw.durationSec) ? raw.durationSec : null,
    aspectRatio: nullableString(raw.aspectRatio),
    resolution: nullableString(raw.resolution),
    generateAudio: typeof raw.generateAudio === 'boolean' ? raw.generateAudio : null,
    referenceImageUrl: nullableString(raw.referenceImageUrl),
    referenceImageUrls: Array.isArray(raw.referenceImageUrls)
      ? raw.referenceImageUrls.filter((url): url is string => typeof url === 'string' && Boolean(url))
      : undefined,
    sourceVideoUrl: nullableString(raw.sourceVideoUrl),
    useCase: parseShowcaseUseCase(raw.useCase),
  }
}

export async function promoteShowcaseInline(
  input: PromoteShowcaseInput,
  ffmpegPath: string,
): Promise<{ success: true; id: string; title: string; modelKey: string }> {
  if (!canOpenShowcaseReview({ email: input.actorEmail, isStaff: input.actorIsStaff === true })) {
    throw new Error('Showcase reviewer authorization required')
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
    // ENG-2367: `video_url` and `options` are their maker's to edit; publishing must never put out somebody else's private file.
    if (namesForeignObject(gen.video_url, gen.publisher_id) || foreignObjectIn(gen.options, gen.publisher_id)) throw new Error('A file of this video is not in its maker\'s folder')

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

  const finalTitle = showcaseTypedTitle(input.title, prompt)
    ?? await generateShowcaseTitleSummary(prompt, 'A47 Showcase')

  // Probe media dimensions and duration
  const dir = await mkdtemp(join(tmpdir(), 'showcase-probe-'))
  let probedWidth = 1280
  let probedHeight = 720
  try {
    const probePath = join(dir, 'in.mp4')
    await writeFile(probePath, sourceVideoBuffer)
    const probed = await showcaseVideoSize(probePath, ffmpegPath).catch(() => null)
    if (probed?.width && probed.height) {
      probedWidth = probed.width
      probedHeight = probed.height
    }
    if (probed?.durationSeconds && Number.isFinite(probed.durationSeconds)) {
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
    ffmpegPath: ffmpegPath,
  })

  // Extract poster frame at 0.5s
  const posterFrame = await extractShowcaseFrame(burnedVideo, 0.5, ffmpegPath)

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
  // ENG-1316 Part B: the light preview and still Home plays. Missing files only mean the full video plays.
  const card = await storeShowcaseCardMedia(service, showcaseId, burnedVideo, ffmpegPath)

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

  const { error: insertError } = await writeWithUseCase({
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
        ...(card ? { card } : {}),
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
      use_case: input.useCase ?? null,
    }, (row) => service.from('showcase_intake').insert(row))

  if (insertError) {
    throw new Error(`Failed to publish showcase item: ${insertError.message}`)
  }

  revalidateShowcaseHome()
  revalidatePath('/dashboard/showcase-review')
  revalidatePath('/dashboard/showcase-review/approved')

  return {
    success: true,
    id: showcaseId,
    title: finalTitle,
    modelKey,
  }
}
