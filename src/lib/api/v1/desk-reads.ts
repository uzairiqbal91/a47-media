import type { createServiceClient } from '@/lib/supabase/server'
import { isWorkspaceUnlocked } from '@/lib/workspace/workspace-types'
import type { DeskReadResult, MediaJob, PublisherCredits, WorkspaceContent, WorkspaceSummary } from './desk-read-schemas'
import { mediaJobSchema, publisherCreditsSchema, workspaceContentSchema, workspaceSummarySchema } from './desk-read-schemas'

export type { DeskReadResult }

type ServiceClient = Awaited<ReturnType<typeof createServiceClient>>

const WORKSPACE_CONTENT_LIMIT = 50

type Nested<T> = T | T[] | null | undefined

function firstRel<T>(value: Nested<T>): T | null {
  if (!value) return null
  return Array.isArray(value) ? (value[0] ?? null) : value
}

export async function readWorkspaceSummary(
  supabase: ServiceClient,
  workspaceId: string,
): Promise<DeskReadResult<WorkspaceSummary>> {
  const { data, error } = await supabase
    .from('client_workspaces')
    .select('id, name, slug, onboarding_status')
    .eq('id', workspaceId)
    .eq('workspace_kind', 'standard')
    .is('archived_at', null)
    .maybeSingle()

  if (error) {
    console.error('[api/v1] workspace lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }
  if (!data) return { ok: false, reason: 'not_found' }

  const parsed = workspaceSummarySchema.safeParse({
    id: data.id,
    name: data.name,
    slug: data.slug,
    onboarding_status: data.onboarding_status,
    unlocked: isWorkspaceUnlocked(data.onboarding_status),
  })
  if (!parsed.success) {
    console.error('[api/v1] workspace summary failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}

export async function readWorkspaceContent(
  supabase: ServiceClient,
  workspaceId: string,
): Promise<DeskReadResult<WorkspaceContent>> {
  const workspace = await readWorkspaceSummary(supabase, workspaceId)
  if (!workspace.ok) return workspace

  const { data, error } = await supabase
    .from('content_outputs')
    .select('id, review_status, created_at, runs(format_specs(spec_name), news(title))')
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .order('created_at', { ascending: false })
    .limit(WORKSPACE_CONTENT_LIMIT)

  if (error) {
    console.error('[api/v1] workspace content lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }

  const items = (data ?? []).map((row) => {
    const run = firstRel(row.runs as Nested<{ format_specs?: Nested<{ spec_name?: unknown }>; news?: Nested<{ title?: unknown }> }>)
    const formatSpec = firstRel(run?.format_specs)
    const news = firstRel(run?.news)
    const specName = typeof formatSpec?.spec_name === 'string' ? formatSpec.spec_name : 'unknown'
    const title = typeof news?.title === 'string' && news.title.trim() ? news.title : 'Untitled'
    return {
      id: row.id,
      review_status: typeof row.review_status === 'string' ? row.review_status : null,
      spec_name: specName,
      created_at: typeof row.created_at === 'string' ? row.created_at : null,
      title,
    }
  })

  const parsed = workspaceContentSchema.safeParse({ items })
  if (!parsed.success) {
    console.error('[api/v1] workspace content failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}

export async function readPublisherMediaJob(
  supabase: ServiceClient,
  jobId: string,
): Promise<DeskReadResult<MediaJob>> {
  const { data, error } = await supabase
    .from('ai_video_generations')
    .select(
      'id, status, publisher_id, video_url, created_at, completed_at, error_message, model, provider',
    )
    .eq('id', jobId)
    .or('source.is.null,source.neq.story-studio')
    .maybeSingle()

  if (error) {
    console.error('[api/v1] media job lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }
  if (!data) return { ok: false, reason: 'not_found' }

  const parsed = mediaJobSchema.safeParse({
    id: data.id,
    status: data.status,
    publisher_id: data.publisher_id,
    video_url: data.video_url,
    created_at: data.created_at,
    completed_at: data.completed_at,
    error_message: data.error_message,
    model: data.model,
    provider: data.provider,
  })
  if (!parsed.success) {
    console.error('[api/v1] media job failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}

export async function readPublisherCredits(
  supabase: ServiceClient,
  publisherId: string,
): Promise<DeskReadResult<PublisherCredits>> {
  const { data, error } = await supabase
    .from('credits')
    .select('balance')
    .eq('publisher_id', publisherId)
    .maybeSingle()

  if (error) {
    console.error('[api/v1] publisher credits lookup failed', error)
    return { ok: false, reason: 'server_error' }
  }
  if (!data) return { ok: false, reason: 'not_found' }

  const parsed = publisherCreditsSchema.safeParse({ balance: data.balance })
  if (!parsed.success) {
    console.error('[api/v1] publisher credits failed output schema', parsed.error)
    return { ok: false, reason: 'server_error' }
  }
  return { ok: true, data: parsed.data }
}
