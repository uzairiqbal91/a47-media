import type { SupabaseClient } from '@supabase/supabase-js'
import type { CarouselQaSummary } from '@/lib/content/carousel-qa-snapshot'
import {
  completeCarouselRenderVariant,
  createCarouselRenderVariant,
  isMissingCarouselRenderVariantsSchema,
  listCarouselRenderVariants,
  selectCarouselRenderVariant,
  type CarouselRenderMethod,
  type CarouselRenderVariant,
} from '@/lib/content/carousel-render-variants'
import { renderAiReferenceCarouselForRun } from '@/lib/content/render-ai-reference-carousel'
import { renderHtmlCarouselForRun } from '@/lib/content/render-html-carousel'
import type { CarouselAiImageModel } from '@/lib/content/carousel-ai-models'
import type { CarouselTypographyMode } from '@/lib/content/carousel-typography-mode'

export interface RenderCarouselVariantsResult {
  ok: boolean
  method: CarouselRenderMethod
  rendered: number
  total: number
  imageUrls: string[]
  qa?: CarouselQaSummary
  qaSnapshot?: Record<string, unknown>
  variants: CarouselRenderVariant[]
  error?: string
}

async function loadOutput(client: SupabaseClient, runId: string) {
  const { data, error } = await client
    .from('content_outputs')
    .select('id, client_workspace_id')
    .eq('run_id', runId)
    .eq('is_current', true)
    .single()
  if (error || !data?.id || !data.client_workspace_id) throw new Error('Workspace carousel output not found')
  return { id: String(data.id), workspaceId: String(data.client_workspace_id) }
}

async function renderHtmlVariant(params: {
  runId: string
  client: SupabaseClient
  contentOutputId: string
  workspaceId: string
}): Promise<{ result: Awaited<ReturnType<typeof renderHtmlCarouselForRun>>; variant: CarouselRenderVariant | null }> {
  let pending: CarouselRenderVariant | null = null
  try {
    pending = await createCarouselRenderVariant({
      client: params.client,
      contentOutputId: params.contentOutputId,
      runId: params.runId,
      clientWorkspaceId: params.workspaceId,
      method: 'html_css',
    })
  } catch (error) {
    if (!isMissingCarouselRenderVariantsSchema(error)) throw error
  }
  const result = await renderHtmlCarouselForRun(params.runId, params.client, params.workspaceId)
  if (!pending) return { result, variant: null }
  const variant = await completeCarouselRenderVariant({
    client: params.client,
    variantId: pending.id,
    status: result.ok ? (result.qa?.status === 'pass' ? 'pass' : 'needs_review') : 'failed',
    imageUrls: result.imageUrls,
    qaSnapshot: result.qaSnapshot,
    renderMetadata: {
      renderer: 'html_css',
      version: 2,
      expected_count: result.total,
      decisions: result.decisions ?? [],
    },
  })
  return { result, variant }
}

export async function renderCarouselVariantsForRun(params: {
  runId: string
  client: SupabaseClient
  method?: CarouselRenderMethod
  expectedWorkspaceId?: string | null
  actorUserId?: string | null
  imageModel?: CarouselAiImageModel
  typographyMode?: CarouselTypographyMode
}): Promise<RenderCarouselVariantsResult> {
  const method = params.method ?? 'html_css'
  const output = await loadOutput(params.client, params.runId)
  if (params.expectedWorkspaceId != null && output.workspaceId !== params.expectedWorkspaceId) {
    throw new Error('Carousel output workspace mismatch')
  }

  let html: Awaited<ReturnType<typeof renderHtmlVariant>> | null = null
  let ai: Awaited<ReturnType<typeof renderAiReferenceCarouselForRun>> | null = null

  if (method === 'html_css' || method === 'compare') {
    html = await renderHtmlVariant({
      runId: params.runId,
      client: params.client,
      contentOutputId: output.id,
      workspaceId: output.workspaceId,
    })
    if (html.result.ok && html.variant) {
      await selectCarouselRenderVariant({
        client: params.client,
        variantId: html.variant.id,
        contentOutputId: output.id,
        actorUserId: params.actorUserId ?? null,
      })
    }
  }

  if (method === 'ai_reference' || method === 'compare') {
    ai = await renderAiReferenceCarouselForRun({
      runId: params.runId,
      serviceClient: params.client,
      expectedWorkspaceId: output.workspaceId,
      imageModel: params.imageModel,
      typographyMode: params.typographyMode,
    })
    if (method === 'ai_reference' && ai.ok && ai.variant) {
      await selectCarouselRenderVariant({
        client: params.client,
        variantId: ai.variant.id,
        contentOutputId: output.id,
        actorUserId: params.actorUserId ?? null,
      })
    }
  }

  const primary = method === 'ai_reference' ? ai : html?.result
  const variants = await listCarouselRenderVariants(params.client, output.id)
  const ok = method === 'compare' ? Boolean(html?.result.ok && ai?.ok) : Boolean(primary?.ok)
  const failure = method === 'compare'
    ? html?.result.error ?? ai?.error
    : primary?.error
  return {
    ok,
    method,
    rendered: primary?.rendered ?? 0,
    total: primary?.total ?? 0,
    imageUrls: primary?.imageUrls ?? [],
    ...(html?.result.qa ? { qa: html.result.qa } : {}),
    ...(html?.result.qaSnapshot ? { qaSnapshot: html.result.qaSnapshot as unknown as Record<string, unknown> } : {}),
    variants,
    ...(!ok ? { error: failure ?? 'Carousel render failed' } : {}),
  }
}
