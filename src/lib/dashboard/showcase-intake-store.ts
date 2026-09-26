import { createClient } from '@supabase/supabase-js'
import { createServiceClient } from '@/lib/supabase/server'
import {
  COMMUNITY_VIDEO_PATHS,
  OWNED_SHOWCASE_POSTER,
  intakeHasStarted,
  pickDailyIntake,
  stagingDatabaseAllowsWrites,
  stagingWriteTarget,
  type CommunityPost,
  type ShowcaseDraft,
} from '@/lib/dashboard/showcase-intake'
import type { ImageInspirationItem } from '@/lib/dashboard/inspiration-catalog'

const COMMUNITY_BASE = 'https://fnf-api-gw.higgsfield.ai/fnf/publications/community'

export type PublishedShowcaseCard = ImageInspirationItem & {
  videoPrefill: { model: 'seedance-2-5'; duration: number; ratio: string | null; generateAudio: boolean | null }
}

type IntakeRow = {
  id: string
  source_id: string
  status: string
  runnable: boolean
  job_type: string
  model_key: string | null
  title: string
  prompt: string
  settings: ShowcaseDraft['settings']
  review_video_url: string | null
  reference_image_url: string | null
  likes: number | null
  source_published_at: string | null
  owned_poster_path: string
}

const STAFF_COLUMNS = 'id, source_id, status, runnable, job_type, model_key, title, prompt, settings, review_video_url, reference_image_url, likes, source_published_at, owned_poster_path'
const CUSTOMER_COLUMNS = 'id, title, prompt, model_key, settings, owned_poster_path, source_published_at'

function missingTable(error: { code?: string; message?: string } | null): boolean {
  return error?.code === '42P01' || error?.code === 'PGRST205' || /showcase_intake/.test(error?.message ?? '')
}

export async function loadPublishedShowcaseCards(): Promise<PublishedShowcaseCard[]> {
  const service = await createServiceClient()
  const { data, error } = await service
    .from('showcase_intake')
    .select(CUSTOMER_COLUMNS)
    .eq('status', 'published')
    .eq('runnable', true)
    .order('reviewed_at', { ascending: false })
  if (error) {
    if (missingTable(error)) return []
    throw new Error('Unable to load published showcase cards')
  }
  return ((data ?? []) as Pick<IntakeRow, 'id' | 'title' | 'prompt' | 'model_key' | 'settings' | 'owned_poster_path' | 'source_published_at'>[])
    .filter((row) => row.model_key === 'seedance-2-5' && row.settings?.prefillDuration)
    .map((row, index) => ({
      id: `showcase-${row.id}`,
      title: row.title,
      alt: row.title,
      prompt: row.prompt.slice(0, 5000),
      type: 'image' as const,
      previewSrc: row.owned_poster_path || OWNED_SHOWCASE_POSTER,
      width: row.settings.width ?? 1280,
      height: row.settings.height ?? 720,
      publishedAt: row.source_published_at ?? new Date(0).toISOString(),
      rank: index,
      videoPrefill: {
        model: 'seedance-2-5' as const,
        duration: row.settings.prefillDuration as number,
        ratio: row.settings.aspectRatio,
        generateAudio: row.settings.generateAudio,
      },
    }))
}

export async function loadStaffShowcaseQueue(): Promise<IntakeRow[]> {
  const service = await createServiceClient()
  const { data, error } = await service
    .from('showcase_intake')
    .select(STAFF_COLUMNS)
    .eq('status', 'pending')
    .order('created_at', { ascending: false })
    .limit(20)
  if (error) {
    if (missingTable(error)) return []
    throw new Error('Unable to load the showcase review queue')
  }
  return (data ?? []) as IntakeRow[]
}

async function fetchCommunity(path: string): Promise<CommunityPost[]> {
  const response = await fetch(`${COMMUNITY_BASE}${path}`, {
    headers: { Accept: 'application/json', 'hf-env': 'prod', 'Accept-Language': 'en' },
    cache: 'no-store',
  })
  if (!response.ok) throw new Error(`Higgsfield community read failed (${response.status})`)
  const body = await response.json() as { items?: CommunityPost[] }
  return Array.isArray(body.items) ? body.items : []
}

function stagingIntakeClient() {
  const target = stagingWriteTarget({
    stagingUrl: process.env.SUPABASE_STAGING_URL,
    stagingKey: process.env.SUPABASE_STAGING_SERVICE_ROLE_KEY,
    publicUrl: process.env.NEXT_PUBLIC_SUPABASE_URL,
    serviceKey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  })
  if (!target) return null
  return createClient(target.url, target.key, { auth: { persistSession: false, autoRefreshToken: false } })
}

export async function intakeShowcasePosts(nowMs = Date.now()): Promise<{ inserted: number; sourceIds: string[]; reason: string }> {
  if (!intakeHasStarted(nowMs)) {
    return { inserted: 0, sourceIds: [], reason: 'starts 25 Sep 2026 at 10:00 Malaysia time' }
  }
  const service = stagingIntakeClient()
  if (!service) {
    return { inserted: 0, sourceIds: [], reason: 'refusing write outside staging' }
  }
  const { data: existing, error: existingError } = await service.from('showcase_intake').select('source_id')
  if (existingError) {
    if (missingTable(existingError)) return { inserted: 0, sourceIds: [], reason: 'showcase table is not on this database' }
    throw new Error('Unable to read showcase intake')
  }
  const known = new Set(((existing ?? []) as { source_id: string }[]).map((row) => row.source_id))
  const posts = (await Promise.all(COMMUNITY_VIDEO_PATHS.map((path) => fetchCommunity(path)))).flat()
  const drafts = pickDailyIntake(posts, known)
  if (drafts.length === 0) return { inserted: 0, sourceIds: [], reason: 'no new video' }
  const { error } = await service.from('showcase_intake').insert(drafts.map((draft) => ({
    source_id: draft.sourceId,
    status: 'pending',
    runnable: draft.runnable,
    job_type: draft.jobType,
    model_key: draft.modelKey,
    title: draft.title,
    prompt: draft.prompt,
    settings: draft.settings,
    review_video_url: draft.reviewVideoUrl,
    reference_image_url: draft.referenceImageUrl,
    likes: draft.likes,
    source_published_at: draft.sourcePublishedAt,
    owned_poster_path: OWNED_SHOWCASE_POSTER,
  })))
  if (error) throw new Error('Unable to save the showcase posts')
  return { inserted: drafts.length, sourceIds: drafts.map((draft) => draft.sourceId), reason: 'pending videos' }
}

export async function reviewShowcasePost(id: string, decision: 'published' | 'rejected', actorId: string): Promise<void> {
  if (!stagingDatabaseAllowsWrites(process.env.NEXT_PUBLIC_SUPABASE_URL)) {
    throw new Error('Showcase review writes are limited to the staging database')
  }
  const service = await createServiceClient()
  const { data, error: readError } = await service
    .from('showcase_intake')
    .select('id, status, runnable')
    .eq('id', id)
    .maybeSingle()
  if (readError || !data) throw new Error('Showcase post not found')
  const row = data as { id: string; status: string; runnable: boolean }
  if (row.status !== 'pending') throw new Error('Showcase post is already reviewed')
  if (decision === 'published' && !row.runnable) throw new Error('This model cannot be approved')
  const { error } = await service
    .from('showcase_intake')
    .update({ status: decision, reviewed_at: new Date().toISOString(), reviewed_by: actorId })
    .eq('id', id)
    .eq('status', 'pending')
  if (error) throw new Error('Unable to update the showcase post')
}
