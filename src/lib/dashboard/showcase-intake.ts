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
export const STAGING_SUPABASE_REF = 'tizwxetsanhgrwuzldim'
const SEEDANCE_JOB = 'seedance_2_5'
const SEEDANCE_MODEL = 'seedance-2-5'
const SEEDANCE_DURATION = { min: 4, max: 15 }
const SEEDANCE_PROMPT_MAX = 5000
const SEEDANCE_RATIOS = new Set(['16:9', '4:3', '1:1', '3:4', '9:16', '21:9', 'adaptive'])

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
  }
  reviewVideoUrl: string | null
  referenceImageUrl: string | null
  likes: number | null
  sourcePublishedAt: string | null
}

export function stagingDatabaseAllowsWrites(supabaseUrl: string | undefined): boolean {
  return typeof supabaseUrl === 'string' && supabaseUrl.includes(STAGING_SUPABASE_REF)
}

export function intakeHasStarted(nowMs: number): boolean {
  return nowMs >= SHOWCASE_INTAKE_START_MS
}

/** The live site keeps its own database. This job still writes to staging. */
export function stagingWriteTarget(env: {
  stagingUrl?: string
  stagingKey?: string
  publicUrl?: string
  serviceKey?: string
}): { url: string; key: string } | null {
  if (stagingDatabaseAllowsWrites(env.stagingUrl) && env.stagingKey) {
    return { url: env.stagingUrl as string, key: env.stagingKey }
  }
  if (stagingDatabaseAllowsWrites(env.publicUrl) && env.serviceKey) {
    return { url: env.publicUrl as string, key: env.serviceKey }
  }
  return null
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

export function toShowcaseDraft(post: CommunityPost): ShowcaseDraft | null {
  const sourceId = text(post.id)
  const prompt = text(post.params?.prompt)
  const jobType = text(post.job_set_type)
  if (!sourceId || !prompt || !jobType || !isCommunityVideo(post)) return null
  const runnable = jobType === SEEDANCE_JOB
  const duration = number(post.params?.duration)
  const ratio = text(post.params?.aspect_ratio)
  const titleSource = text(post.profile?.username) ?? prompt.split('\n')[0]
  const reference = post.params?.medias?.find((media) => media.role === 'image')
  const seconds = publishedSeconds(post)
  return {
    sourceId,
    runnable,
    jobType,
    modelKey: runnable ? SEEDANCE_MODEL : null,
    title: titleSource.slice(0, 80),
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
    },
    reviewVideoUrl: text(post.results?.raw?.url),
    referenceImageUrl: text(reference?.data?.url),
    likes: number(post.publication?.likes_count),
    sourcePublishedAt: seconds > 0 ? new Date(seconds * 1000).toISOString() : null,
  }
}

/** Newest unseen Seedance videos first, then other videos, up to the daily limit. */
export function pickDailyIntake(posts: readonly CommunityPost[], knownSourceIds: ReadonlySet<string>): ShowcaseDraft[] {
  const unseen = posts
    .map(toShowcaseDraft)
    .filter((draft): draft is ShowcaseDraft => draft !== null && !knownSourceIds.has(draft.sourceId))
    .sort((a, b) => (b.sourcePublishedAt ?? '').localeCompare(a.sourcePublishedAt ?? ''))
  const seedance = unseen.filter((draft) => draft.runnable)
  const others = unseen.filter((draft) => !draft.runnable)
  return [...seedance, ...others].slice(0, SHOWCASE_INTAKE_LIMIT)
}

export const COMMUNITY_VIDEO_PATHS = [
  '/trending?size=20&type=video',
  '/approved?size=20&approved=true&model=seedance_2_5',
] as const
