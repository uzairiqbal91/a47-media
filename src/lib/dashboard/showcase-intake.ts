import type { VideoInspirationItem } from '@/lib/dashboard/inspiration-catalog'
import { parseShowcaseUseCase } from '@/lib/dashboard/showcase-use-cases'
import { isGenjutsuModel, genjutsuCreditCost, genjutsuBillableSeconds, genjutsuMaxSourceSeconds } from '@/lib/ai/genjutsu-rules'
import { AI_VIDEO_MODELS, calculateVideoCreditCost } from '@/lib/ai/ai-video-models'
import { parseSupabaseVideoUrl, repairSupabaseObjectUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import { projectOrigin } from '@/lib/storage/durable-display-links'
import { plainStoragePath } from '@/lib/storage/owned-storage-path'

/**
 * ENG-811 — up to seven new public videos a day, for staff review.
 *
 * The community feed is mostly pictures (tens of thousands). This module keeps
 * a post only when the file itself is a video, prefers Seedance 2.5, and
 * returns at most seven unseen posts per run.
 */

export const SHOWCASE_INTAKE_LIMIT = 7
/** First run: 10:00 Malaysia time on 25 Sep 2026. */
export const SHOWCASE_INTAKE_START_MS = Date.parse('2026-09-25T02:00:00.000Z')
export const OWNED_SHOWCASE_POSTER = '/inspiration/posters/showcase-recipe.webp'
const SEEDANCE_JOB = 'seedance_2_5'
const SEEDANCE_MODEL = 'seedance-2-5'
/** ENG-1296: Create's own Seedance 2.5 range (4–30s), so a 30s source is remade at 30s. */
const SEEDANCE_DURATION = AI_VIDEO_MODELS[SEEDANCE_MODEL].options.duration
const SEEDANCE_PROMPT_MAX = 5000
export const SEEDANCE_RATIOS = new Set(['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'])
/** Seedance 2.5 accepts at most nine pictures. */
export const SHOWCASE_IMAGE_CAP = 9

export type CommunityPost = {
  id?: unknown
  job_set_type?: unknown
  published_at?: unknown
  created_at?: unknown
  publication?: { likes_count?: unknown } | null
  profile?: { username?: unknown } | null
  params?: {
    prompt?: unknown
    duration?: unknown
    width?: unknown
    height?: unknown
    aspect_ratio?: unknown
    resolution?: unknown
    generate_audio?: unknown
    medias?: { role?: unknown; data?: { url?: unknown } | null }[] | null
    reference_elements?: { id?: unknown; name?: unknown }[] | null
  } | null
  results?: { raw?: { type?: unknown; url?: unknown } | null } | null
}

export type ShowcaseDraft = {
  sourceId: string
  runnable: boolean
  jobType: string
  modelKey: string | null
  title: string
  prompt: string
  customerPrompt: string
  settings: {
    duration: number | null
    prefillDuration: number | null
    width: number | null
    height: number | null
    aspectRatio: string | null
    resolution: string | null
    generateAudio: boolean | null
    referenceImageUrls?: string[]
    /** Higgsfield named elements (`<<<uuid>>>` in the prompt), id → name. */
    referenceElementNames?: Record<string, string>
    sourceVideoUrl?: string | null
    videoUrl?: string | null
    attachedVideoUrl?: string | null
    /** BytePlus keeps a Seedance draft on the account that made it. Set when the draft came from a library video. */
    draftAccount?: { taskId: string; index: number }
    /** First poll of the current vendor task, and when ops was told it is stuck. Stale once the task id changes. */
    taskWait?: { taskId: string; since: string; alertedAt?: string }
    /**
     * A Seedance submit BytePlus never answered (ENG-1385), stamped when it was sent. The post is
     * never claimed again; the video cron looks the task up. Run Again clears it.
     */
    submitUnknown?: { at: string; phase: 'generating' | 'finalizing'; reason: string; alertedAt?: string; provider?: 'byteplus' | 'higgsfield' }
    /** Seconds actually sent for the Seedance draft. Absent on rows made before ENG-1296. */
    madeDuration?: number
    /** Run Again paid for a new draft and the 1080p finish of that draft. */
    rerunFinal?: boolean
    /** Failed scheduled logo burns of the held 1080p file, and when the last one failed (ENG-1520). */
    logoBurnFailures?: number
    logoBurnFailedAt?: string
  }
  reviewVideoUrl: string | null
  referenceImageUrl: string | null
  likes: number | null
  sourcePublishedAt: string | null
}

export function intakeHasStarted(nowMs: number): boolean {
  return nowMs >= SHOWCASE_INTAKE_START_MS
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

export function isCommunityVideo(post: CommunityPost): boolean {
  return post.results?.raw?.type === 'video' && Boolean(text(post.results.raw.url))
}

function publishedSeconds(post: CommunityPost): number {
  return number(post.published_at) ?? number(post.created_at) ?? 0
}

function defaultModelShowcaseTitle(modelKey?: string | null, fallback?: string | null): string {
  if (modelKey) {
    const lower = modelKey.toLowerCase()
    if (lower.includes('motion-transfer') || lower.includes('motion')) return 'Motion Transfer'
    if (lower.includes('object-swap')) return 'Object Swap'
    if (lower.includes('restyle')) return 'Restyle Transfer'
    if (lower.includes('genjutsu')) return 'Genjutsu Showcase'
    if (lower.includes('seedance')) return 'Seedance Showcase'
    if (lower.includes('kling')) return 'Kling Showcase'
  }
  return fallback?.trim() || 'A47 Showcase'
}

function extractTitleWords(input: string, modelKey?: string | null): string | null {
  // "30-second", "35mm", "8K": a word with a digit is a setting, not a title word.
  const sanitized = input
    .replace(/\([^)]*\)/g, '')
    .replace(/\S*\d\S*/g, ' ')
    .replace(/[^a-zA-Z\s-]/g, ' ')
    .trim()

  const stopWords = new Set([
    'a', 'an', 'the', 'and', 'or', 'of', 'in', 'on', 'at', 'to', 'for', 'with', 'from', 'by',
    'cinematic', 'shot', 'shots', 'single', 'continuous', 'fictional', 'young', 'original', 'style', 'mode',
    'setting', 'look', 'scene', 'take', 'view', 'video', 'early', 'resembling', 'person', 'model',
    'character', 'entirely', 'existing', 'film', 'cuts', 'handheld', 'second', 'seconds', 'camera', 'settings',
    'keep', 'everything', 'same', 'follow', 'doing', 'just', 'replace', 'face', 'faces', 'main', 'people',
    'image', 'images', 'picture', 'pictures', 'provided', 'make', 'put', 'change', 'use', 'using', 'prompt',
    'prompts', 'create', 'generate', 'given', 'attached', 'reference', 'references', 'instead', 'please',
    'like', 'also', 'want', 'need', 'this', 'that', 'these', 'those', 'there', 'here', 'get', 'shows',
    'showing', 'based', 'exact', 'exactly', 'clip', 'clips', 'as', 'well', 'all', 'any', 'into',
  ])

  const words = sanitized
    .split(/\s+/)
    .map((w) => w.trim().replace(/^-+|-+$/g, ''))
    .filter((w) => w.length > 1 && !stopWords.has(w.toLowerCase()))

  if (words.length === 0) return null
  const chosen = words.slice(0, Math.min(words.length, 3)).map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())

  if (chosen.length === 1 && modelKey) {
    const lower = modelKey.toLowerCase()
    if (lower.includes('motion-transfer') || lower.includes('motion')) return `${chosen[0]} Motion Transfer`
    if (lower.includes('object-swap')) return `${chosen[0]} Object Swap`
    if (lower.includes('restyle')) return `${chosen[0]} Restyle`
  }

  return chosen.join(' ')
}

export function suggestShowcaseTitle(prompt: string, fallback?: string | null, modelKey?: string | null): string {
  const trimmed = (prompt || '').trim()
  if (!trimmed || trimmed === '.') {
    if (fallback?.trim()) return fallback.trim()
    return defaultModelShowcaseTitle(modelKey, 'New Scene')
  }

  const locationMatch = trimmed.match(/\bLOCATION:\s*(?:(?:a|an|the)\s+)?([^,\n—–\.\(\)]+)/i)
  if (locationMatch?.[1]) {
    const title = extractTitleWords(locationMatch[1], modelKey)
    if (title) return title
  }

  const contextMatch = trimmed.match(/\bSCENE CONTEXT\s*(?:(?:a|an|the)\s+)?([^,\n—–\.\(\):]+)/i)
  if (contextMatch?.[1]) {
    const title = extractTitleWords(contextMatch[1], modelKey)
    if (title) return title
  }

  const cleaned = trimmed
    .replace(/^<<<image_\d+>>>\s*[-—:]*\s*/i, '')
    .replace(/\b(?:cinematic|photorealistic|hyperrealistic|ultra-realistic|realistic|4k|8k|35mm)\b/gi, '')
    .replace(/\b(?:\d+[- ](?:second|sec|s)\s+)?(?:single\s+)?continuous\s+(?:handheld\s+)?(?:shot|take)(?:\s*,|\s+no\s+cuts)?\b/gi, '')
    .replace(/\b(?:a|an|the)\s+(?:fictional\s+)?/gi, '')
    .trim()

  const title = extractTitleWords(cleaned, modelKey)
  if (title) return title

  if (fallback?.trim()) return fallback.trim()
  return defaultModelShowcaseTitle(modelKey, 'New Scene')
}

export function toShowcaseDraft(post: CommunityPost): ShowcaseDraft | null {
  const sourceId = text(post.id)
  const prompt = text(post.params?.prompt)
  const jobType = text(post.job_set_type)
  if (!sourceId || !prompt || !jobType || !isCommunityVideo(post)) return null
  const runnable = jobType === SEEDANCE_JOB
  const duration = number(post.params?.duration)
  const ratio = text(post.params?.aspect_ratio)
  const title = suggestShowcaseTitle(prompt, text(post.profile?.username))
  const referenceImageUrls = (post.params?.medias ?? [])
    .filter((media) => media.role === 'image')
    .map((media) => text(media.data?.url))
    .filter((url): url is string => Boolean(url?.startsWith('https://')))
    .slice(0, SHOWCASE_IMAGE_CAP)
  const referenceElementNames: Record<string, string> = {}
  for (const element of post.params?.reference_elements ?? []) {
    const id = text(element?.id)
    const name = text(element?.name)
    if (id && name) referenceElementNames[id] = name
  }
  const seconds = publishedSeconds(post)
  return {
    sourceId,
    runnable,
    jobType,
    modelKey: runnable ? SEEDANCE_MODEL : null,
    title,
    prompt,
    customerPrompt: prompt.slice(0, SEEDANCE_PROMPT_MAX),
    settings: {
      duration,
      prefillDuration: runnable && duration !== null
        ? Math.min(SEEDANCE_DURATION.max, Math.max(SEEDANCE_DURATION.min, Math.round(duration)))
        : null,
      width: number(post.params?.width),
      height: number(post.params?.height),
      aspectRatio: ratio && SEEDANCE_RATIOS.has(ratio) ? ratio : null,
      resolution: text(post.params?.resolution),
      generateAudio: typeof post.params?.generate_audio === 'boolean' ? post.params.generate_audio : null,
      referenceImageUrls,
      ...(Object.keys(referenceElementNames).length > 0 ? { referenceElementNames } : {}),
    },
    reviewVideoUrl: text(post.results?.raw?.url),
    referenceImageUrl: referenceImageUrls[0] ?? null,
    likes: number(post.publication?.likes_count),
    sourcePublishedAt: seconds > 0 ? new Date(seconds * 1000).toISOString() : null,
  }
}

/**
 * Newest unseen Seedance videos first, then other videos, up to the daily limit.
 * The trending feed and the Seedance feed can both return the same video. A repeated
 * id in one save makes Postgres reject the whole batch, so each id is kept once.
 */
export function pickDailyIntake(posts: readonly CommunityPost[], knownSourceIds: ReadonlySet<string>): ShowcaseDraft[] {
  const unseen = posts
    .map(toShowcaseDraft)
    .filter((draft): draft is ShowcaseDraft => draft !== null && !knownSourceIds.has(draft.sourceId))
    .sort((a, b) => (b.sourcePublishedAt ?? '').localeCompare(a.sourcePublishedAt ?? ''))
  const seedance = unseen.filter((draft) => draft.runnable)
  const others = unseen.filter((draft) => !draft.runnable)
  const picked: ShowcaseDraft[] = []
  const seen = new Set<string>()
  for (const draft of [...seedance, ...others]) {
    if (seen.has(draft.sourceId)) continue
    seen.add(draft.sourceId)
    picked.push(draft)
    if (picked.length === SHOWCASE_INTAKE_LIMIT) break
  }
  return picked
}

export const COMMUNITY_VIDEO_PATHS = [
  '/trending?size=20&type=video',
  '/approved?size=20&approved=true&model=seedance_2_5',
] as const

/** GPT Image still: same scene, different person. Their clip is never the customer video. */
export const SHOWCASE_VARIATION_PROMPT = 'Make a new still of this scene. Keep the place, the action, and the framing. Change the person: a different face, different hair, and different clothes. Do not copy the original person. No logos, no watermarks, and no text.'

const SHOWCASE_VIDEO_LEAD = 'The person on screen must match the attached reference image, which is our character sheet, including their face, hair, and clothes. Do not copy a name, face, or outfit written in the scene below. Keep the place, the action, and the camera. No logos and no watermarks.\n\n'

export function showcaseStillAspect(ratio: string | null): '1:1' | '9:16' | '16:9' {
  if (ratio === '9:16' || ratio === '3:4') return '9:16'
  if (ratio === '1:1') return '1:1'
  return '16:9'
}

const IMAGE_TOKEN = /<<<\s*image[_ ]?\d+\s*>>>|@image[_ ]?\d+\b/gi
const MEDIA_TOKEN = /<<<\s*(?:video|audio)[_ ]?\d+\s*>>>|@(?:video|audio)[_ ]?\d+\b/gi
const ELEMENT_TOKEN = /<<<\s*([0-9a-f-]{36})\s*>>>/gi

/**
 * ENG-1299: Higgsfield reference tokens only point at something when we send that asset.
 * We send one picture at most (our character sheet), so every image token becomes `@Image1`
 * (BytePlus syntax) when it is sent and is dropped when it is not. Videos and audio are never
 * sent. A named element becomes its name.
 */
export function rewriteShowcaseReferences(
  prompt: string,
  hasSheet: boolean,
  elementNames: Record<string, string> = {},
): string {
  return prompt
    .replace(ELEMENT_TOKEN, (_, id: string) => elementNames[id.toLowerCase()] ?? elementNames[id] ?? '')
    .replace(IMAGE_TOKEN, hasSheet ? '@Image1' : '')
    .replace(MEDIA_TOKEN, '')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/ +([,.;:])/g, '$1')
    .trim()
}

/**
 * Fit a long prompt by cutting the middle, so the opening scene and the closing constraints
 * ("no subtitles, no logo") both survive. BytePlus recommends at most 1,000 English words.
 */
export function fitShowcasePrompt(prompt: string, max: number): string {
  if (prompt.length <= max) return prompt
  const gap = '\n…\n'
  const room = max - gap.length
  const headLimit = Math.ceil(room * 0.6)
  const tailLimit = room - headLimit
  let head = prompt.slice(0, headLimit)
  const headCut = Math.max(head.lastIndexOf('. '), head.lastIndexOf('\n'))
  if (headCut > headLimit * 0.8) head = head.slice(0, headCut + 1)
  let tail = prompt.slice(prompt.length - tailLimit)
  const tailCut = tail.search(/(?<=[.!?]\s)|\n/)
  if (tailCut > 0 && tailCut < tailLimit * 0.2) tail = tail.slice(tailCut)
  return `${head.trimEnd()}${gap}${tail.trimStart()}`
}

/** Text-only posts have no character sheet, so the sheet lead is left off. */
export function showcaseVideoPrompt(
  sourcePrompt: string,
  hasSheet = true,
  elementNames: Record<string, string> = {},
): string {
  const lead = hasSheet ? SHOWCASE_VIDEO_LEAD : ''
  const scene = rewriteShowcaseReferences(sourcePrompt, hasSheet, elementNames)
  return lead + fitShowcasePrompt(scene, SEEDANCE_PROMPT_MAX - lead.length)
}

export function showcaseVideoDuration(duration: number | null): number {
  if (duration === null || !Number.isFinite(duration)) return 5
  return Math.min(SEEDANCE_DURATION.max, Math.max(SEEDANCE_DURATION.min, Math.round(duration)))
}

/**
 * The length a showcase row is made at. Source length wins over the stored prefill, so rows
 * imported under the old 15s cap still get their full length. Genjutsu follows its clip
 * (whole seconds, at most 30), not the Seedance range.
 */
export function showcaseCreateDuration(
  settings: { duration?: unknown; prefillDuration?: unknown } | null | undefined,
  modelKey?: string | null,
): number {
  const source = number(settings?.duration) ?? number(settings?.prefillDuration)
  if (modelKey && isGenjutsuModel(modelKey)) {
    if (source === null) return 10
    const billed = genjutsuBillableSeconds(modelKey, source)
    if (billed !== null) return billed
    return Math.min(genjutsuMaxSourceSeconds(modelKey), Math.max(1, Math.ceil(source)))
  }
  return showcaseVideoDuration(source)
}

/**
 * What Run Again charges and which job it starts.
 * Seedance promotes an existing draft only when that draft was made at this length.
 * A shorter draft (the old 15s cap) is started over, because promoting it would
 * charge the new length and deliver the old file. Seedance's finish is always 1080p.
 * Genjutsu sends the source clip again, so 720p is a real choice.
 */
export function showcaseRerunPlan(input: {
  modelKey: string | null | undefined
  settings: { duration?: unknown; prefillDuration?: unknown; madeDuration?: unknown } | null | undefined
  draftTaskId: string | null | undefined
  requestedResolution: string | null | undefined
}): { duration: number; resolution: '720p' | '1080p'; restartDraft: boolean } {
  const duration = showcaseCreateDuration(input.settings, input.modelKey)
  const genjutsu = Boolean(input.modelKey && isGenjutsuModel(input.modelKey))
  if (genjutsu) {
    return {
      duration,
      resolution: input.requestedResolution === '720p' ? '720p' : '1080p',
      restartDraft: false,
    }
  }
  const made = number(input.settings?.madeDuration) ?? number(input.settings?.prefillDuration)
  const canPromote = Boolean(input.draftTaskId) && made === duration
  return { duration, resolution: '1080p', restartDraft: !canPromote }
}

/** Source stills for the character sheet. Older rows only stored the first url. */
export function showcaseReferenceUrls(
  referenceImageUrl: string | null,
  settings: { referenceImageUrls?: unknown },
): string[] {
  const listed = Array.isArray(settings.referenceImageUrls)
    ? settings.referenceImageUrls.filter((url): url is string => typeof url === 'string' && url.startsWith('https://'))
    : []
  const urls = listed.length > 0
    ? listed
    : referenceImageUrl?.startsWith('https://')
      ? [referenceImageUrl]
      : []
  return urls.slice(0, SHOWCASE_IMAGE_CAP).map(repairSupabaseObjectUrl)
}

/** Short side of a named resolution, fitted to the aspect. 1080p 16:9 is 1920×1080. 1080p 9:16 is 1080×1920. */
export function showcasePixelSize(
  aspectRatio: string | null | undefined,
  resolution: string | null | undefined,
): { width: number; height: number } | null {
  const match = /^(\d+)p$/i.exec((resolution ?? '').trim())
  if (!match) return null
  const shortSide = Number(match[1])
  if (!Number.isFinite(shortSide) || shortSide <= 0) return null
  const [widthPart, heightPart] = (aspectRatio && aspectRatio.includes(':') ? aspectRatio : '16:9').split(':')
  const w = Number(widthPart)
  const h = Number(heightPart)
  if (!w || !h || !Number.isFinite(w) || !Number.isFinite(h)) return null
  if (w >= h) return { width: Math.round((shortSide * w) / h / 2) * 2, height: shortSide }
  return { width: shortSide, height: Math.round((shortSide * h) / w / 2) * 2 }
}

/** The review card pill. A finished 1080p file stays 1080p even when settings still say 480p. */
export function showcaseCardResolution(row: {
  status: string
  final_video_url?: string | null
  settings?: { resolution?: unknown; height?: unknown } | null
}): string {
  if (row.final_video_url?.startsWith('https://') || row.status === 'held' || row.status === 'published') return '1080p'
  if (typeof row.settings?.resolution === 'string' && row.settings.resolution.trim()) return row.settings.resolution
  if (typeof row.settings?.height === 'number' && row.settings.height > 0) return `${row.settings.height}p`
  return '480p'
}

/** Settings written when a 1080p file is held. Fills pixel size only when the row has none. */
/** A new 1080p file also starts a new count of failed logo burns. */
export function heldShowcaseSettings(settings: ShowcaseDraft['settings']): ShowcaseDraft['settings'] {
  const next: ShowcaseDraft['settings'] = { ...settings, resolution: '1080p' }
  delete next.logoBurnFailures
  delete next.logoBurnFailedAt
  if (typeof next.width !== 'number' || typeof next.height !== 'number') {
    const pixels = showcasePixelSize(next.aspectRatio, '1080p')
    if (pixels) {
      next.width = pixels.width
      next.height = pixels.height
    }
  }
  return next
}

/** Power Studio sheet node uses the generated still. Source references are extra pictures. */
export function showcaseCanvasPictures(row: {
  owned_poster_path: string
  reference_image_url: string | null
  settings?: { referenceImageUrls?: unknown } | null
}): { sheetUrl: string; extraUrls: string[] } {
  const allRefs = showcaseReferenceUrls(row.reference_image_url, row.settings ?? {})
  const sheetUrl = row.owned_poster_path.startsWith('https://')
    ? row.owned_poster_path
    : (row.reference_image_url?.startsWith('https://') ? row.reference_image_url : null) || allRefs[0] || row.owned_poster_path
  return { sheetUrl, extraUrls: allRefs.filter((url) => url !== sheetUrl) }
}

export type ShowcaseReviewDecision = 'approve' | 'approve-final' | 'rejected' | 'publish'

/** First approve starts the 480p preview. Second approve starts 1080p. Publish commits the held 1080p video with the logo. */
export function showcaseReviewPatch(
  row: {
    status: string
    runnable?: boolean
    draft_task_id?: string | null
    owned_poster_path?: string | null
    model_key?: string | null
    preview_video_url?: string | null
    final_video_url?: string | null
  },
  decision: ShowcaseReviewDecision,
): { status: string; byteplus_task_id?: null; generation_error: null } | null {
  if (decision === 'rejected') {
    // A 1080p that never finishes can be closed (ENG-1521). Rejecting never refunds: it may be paid for.
    if (!['pending', 'generating', 'finalizing', 'failed', 'preview', 'held'].includes(row.status)) return null
    return { status: 'rejected', generation_error: null }
  }
  if (decision === 'approve') {
    if (row.status !== 'pending' || row.runnable === false) return null
    return { status: 'generating', generation_error: null }
  }
  if (decision === 'approve-final') {
    if (row.status !== 'preview') return null
    const hasSeedanceDraft = Boolean(row.draft_task_id && row.owned_poster_path?.startsWith('https://'))
    const hasStaffOrGenjutsuPreview = Boolean(row.preview_video_url?.startsWith('https://') || row.draft_task_id)
    if (!hasSeedanceDraft && !hasStaffOrGenjutsuPreview) return null
    return { status: 'finalizing', byteplus_task_id: null, generation_error: null }
  }
  if (decision === 'publish') {
    if (row.status !== 'held') return null
    return { status: 'published', generation_error: null }
  }
  return null
}

export type PublishedShowcaseSource = {
  id: string
  title: string
  prompt: string
  settings: ShowcaseDraft['settings']
  owned_poster_path: string
  owned_video_url: string | null
  source_published_at: string | null
  reference_image_url?: string | null
  model_key?: string | null
  /** ENG-1316: missing until the `use_case` migration is applied. */
  use_case?: string | null
}

/**
 * Object path inside one of this project's storage URLs. Null when the URL is not that bucket's object, is on
 * another host, or its path does not stay in the bucket (ENG-2367).
 */
export function showcaseStorageObjectPath(url: string | null | undefined, bucket: string): string | null {
  if (!url) return null
  let host: string
  try {
    const parsedUrl = new URL(url)
    if (parsedUrl.protocol !== 'https:') return null
    host = parsedUrl.origin
  } catch {
    return null
  }
  const own = projectOrigin()
  if (own ? host !== own : !/\.supabase\.(co|in)$/.test(new URL(host).hostname)) return null
  const object = parseSupabaseVideoUrl(url)
  return object.bucket === bucket && object.path !== url ? plainStoragePath(object.path) : null
}

/** The one reference picture a published card shows. */
export function publishedShowcaseReference(row: {
  reference_image_url?: string | null
  settings?: { referenceImageUrls?: unknown } | null
}): string | null {
  if (row.reference_image_url?.startsWith('https://')) return row.reference_image_url
  const listed = row.settings?.referenceImageUrls
  const first: unknown = Array.isArray(listed) ? listed[0] : null
  return typeof first === 'string' && first.startsWith('https://') ? first : null
}

/** Home card for a finished recreation. Their source video is not a field on this object. */
export function publishedShowcaseCard(row: PublishedShowcaseSource, rank: number): VideoInspirationItem | null {
  if (!row.owned_video_url?.startsWith('https://')) return null
  const poster = !row.owned_poster_path
    ? ''
    : row.owned_poster_path.startsWith('https://') || row.owned_poster_path.startsWith('/')
      ? row.owned_poster_path
      : OWNED_SHOWCASE_POSTER
  const refImage = publishedShowcaseReference(row)
  const sourceVideo = (row.settings.sourceVideoUrl?.startsWith('https://') ? row.settings.sourceVideoUrl : null)
    || (row.settings.attachedVideoUrl?.startsWith('https://') ? row.settings.attachedVideoUrl : null)

  const assets: NonNullable<VideoInspirationItem['assets']> = []
  if (sourceVideo) {
    assets.push({ type: 'video', url: sourceVideo, label: 'Attached video' })
  }
  if (refImage) {
    assets.push({ type: 'image', url: refImage, label: 'Character reference' })
  }

  const prefillOptions: Record<string, unknown> = {
    duration: showcaseCreateDuration(row.settings, row.model_key),
    ratio: row.settings.aspectRatio,
    generateAudio: row.settings.generateAudio,
  }
  if (sourceVideo) {
    prefillOptions.videoUrl = sourceVideo
    prefillOptions.motionVideoUrl = sourceVideo
  }
  if (refImage) {
    prefillOptions.imageUrl = refImage
    prefillOptions.motionImageUrl = refImage
    prefillOptions.referenceImageUrl = refImage
  }

  return {
    id: `showcase-${row.id}`,
    title: row.title,
    alt: row.title,
    prompt: fitShowcasePrompt(
      rewriteShowcaseReferences(row.prompt, Boolean(refImage), row.settings.referenceElementNames),
      SEEDANCE_PROMPT_MAX,
    ),
    type: 'video',
    previewSrc: row.owned_video_url,
    posterSrc: poster,
    width: row.settings.width ?? 1280,
    height: row.settings.height ?? 720,
    publishedAt: row.source_published_at ?? new Date(0).toISOString(),
    rank,
    useCase: parseShowcaseUseCase(row.use_case),
    referenceUrl: refImage ?? undefined,
    assets: assets.length > 0 ? assets : undefined,
    videoPrefill: {
      model: row.model_key || 'seedance-2-5',
      duration: showcaseCreateDuration(row.settings, row.model_key),
      ratio: row.settings.aspectRatio,
      generateAudio: row.settings.generateAudio,
      options: prefillOptions,
    },
  }
}

export function calculateShowcaseCreditCost(
  modelKey: string | null | undefined,
  durationSec: number | null | undefined,
  resolution: string = '1080p',
): number {
  const duration = durationSec && Number.isFinite(durationSec) ? durationSec : 10
  if (modelKey && isGenjutsuModel(modelKey)) {
    const billedSeconds = genjutsuBillableSeconds(modelKey, duration) ?? duration
    return genjutsuCreditCost(modelKey, resolution, billedSeconds)
  }
  return calculateVideoCreditCost(modelKey || 'seedance-2-5', duration, resolution)
}
