import type { SupabaseClient } from '@supabase/supabase-js'
import {
  carouselQaSummarySchema,
  type CarouselQaSummary,
} from '@/lib/content/carousel-qa-snapshot'
import {
  completeCarouselRenderVariant,
  createCarouselRenderVariant,
  isMissingCarouselRenderVariantsSchema,
  listCarouselRenderVariants,
  selectCarouselRenderVariant,
  type CarouselRenderMethod,
  type CarouselRenderVariant,
} from '@/lib/content/carousel-render-variants'
import {
  renderAiReferenceCarouselForRun,
  type RenderAiReferenceCarouselResult,
} from '@/lib/content/render-ai-reference-carousel'
import {
  renderHtmlCarouselForRun,
  type RenderHtmlCarouselResult,
} from '@/lib/content/render-html-carousel'
import type { CarouselAiImageModel, CarouselAiReferenceMode } from '@/lib/content/carousel-ai-models'
import type { CarouselTypographyMode } from '@/lib/content/carousel-typography-mode'
import { DEFAULT_CAROUSEL_RENDER_METHOD } from '@/lib/content/format-intent'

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
  let result: Awaited<ReturnType<typeof renderHtmlCarouselForRun>>
  try {
    result = await renderHtmlCarouselForRun(params.runId, params.client, params.workspaceId)
  } catch (error) {
    // A renderer CRASH (e.g. Puppeteer's "Could not find Chrome" on 2026-08-13) previously left
    // the variant row frozen at 'rendering' forever — settle it as failed before rethrowing so
    // the panel never shows a permanently in-flight attempt.
    if (pending) {
      await completeCarouselRenderVariant({
        client: params.client,
        variantId: pending.id,
        status: 'failed',
        imageUrls: [],
        renderMetadata: {
          renderer: 'html_css',
          version: 2,
          error: error instanceof Error ? error.message.slice(0, 1_000) : String(error).slice(0, 1_000),
        },
      }).catch((settleError) => {
        console.error('[carousel-variants] failed to settle crashed html variant:', settleError)
      })
    }
    throw error
  }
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
      // U4's export contract: without these on the VARIANT, 'Export for Canva' cannot find the
      // clean backgrounds and fails with 'required editable assets could not be reconstructed'.
      layout_metrics: result.layoutMetrics ?? [],
    },
  })
  return { result, variant }
}

function deriveQaFromSnapshot(
  snap: Record<string, unknown> | null | undefined,
): CarouselQaSummary | undefined {
  if (!snap) return undefined
  const parsed = carouselQaSummarySchema.safeParse({
    status: snap.status,
    renderedCount: snap.renderedCount,
    expectedCount: snap.expectedCount,
    reasonCodes: snap.reasonCodes,
    safeSummary: snap.safeSummary,
  })
  return parsed.success ? parsed.data : undefined
}

function qaEvidenceFromSources(
  sources: Array<{ qa?: CarouselQaSummary; snap?: Record<string, unknown> | null | undefined }>,
): { qa?: CarouselQaSummary; qaSnapshot?: Record<string, unknown> } {
  for (const { qa, snap } of sources) {
    if (qa) {
      return {
        qa,
        ...(snap ? { qaSnapshot: snap } : {}),
      }
    }
    const derived = deriveQaFromSnapshot(snap)
    if (derived) {
      return {
        qa: derived,
        ...(snap ? { qaSnapshot: snap } : {}),
      }
    }
  }
  return {}
}

/**
 * `primary` is whichever renderer's result the chosen method treats as authoritative — the AI one
 * for `ai_reference`, the HTML one otherwise. Only the HTML result carries `qa`/`qaSnapshot`;
 * `RenderAiReferenceCarouselResult` has neither field, and its QA evidence arrives through
 * `ai.variant.qaSnapshot` below. Typing the parameter as `{ qa?; qaSnapshot? }` alone made the
 * AI branch a weak-type error (`RenderAiReferenceCarouselResult` has no property in common with
 * it), which broke `next build` while `vitest` stayed green.
 */
function resolveCarouselQaEvidence(params: {
  method: CarouselRenderMethod
  primary: RenderHtmlCarouselResult | RenderAiReferenceCarouselResult | null | undefined
  html: Awaited<ReturnType<typeof renderHtmlVariant>> | null
  ai: Awaited<ReturnType<typeof renderAiReferenceCarouselForRun>> | null
}): { qa?: CarouselQaSummary; qaSnapshot?: Record<string, unknown> } {
  const htmlQa = params.html?.result.qa
  const htmlSnap = params.html?.result.qaSnapshot as Record<string, unknown> | undefined
  // Present only on the HTML result; `undefined` on the AI one, which is the correct answer there.
  const primaryWithQa = params.primary as Partial<RenderHtmlCarouselResult> | null | undefined
  const primaryQa = primaryWithQa?.qa
  const primarySnap = primaryWithQa?.qaSnapshot as Record<string, unknown> | undefined
  const aiSnap = (params.ai?.variant?.qaSnapshot ?? null) as Record<string, unknown> | null

  if (params.method === 'compare') {
    return qaEvidenceFromSources([
      { qa: htmlQa, snap: htmlSnap },
      { snap: aiSnap },
    ])
  }

  return qaEvidenceFromSources([
    { qa: primaryQa, snap: primarySnap },
    { qa: htmlQa, snap: htmlSnap },
    { snap: aiSnap },
  ])
}

export async function renderCarouselVariantsForRun(params: {
  runId: string
  client: SupabaseClient
  method?: CarouselRenderMethod
  expectedWorkspaceId?: string | null
  actorUserId?: string | null
  imageModel?: CarouselAiImageModel
  typographyMode?: CarouselTypographyMode
  referenceMode?: CarouselAiReferenceMode
}): Promise<RenderCarouselVariantsResult> {
  const method = params.method ?? DEFAULT_CAROUSEL_RENDER_METHOD
  const output = await loadOutput(params.client, params.runId)
  if (params.expectedWorkspaceId != null && output.workspaceId !== params.expectedWorkspaceId) {
    throw new Error('Carousel output workspace mismatch')
  }

  let html: Awaited<ReturnType<typeof renderHtmlVariant>> | null = null
  let ai: Awaited<ReturnType<typeof renderAiReferenceCarouselForRun>> | null = null

  /**
   * Auto-selection is a CONVENIENCE, never a precondition for the render succeeding.
   *
   * `select_content_render_variant` deliberately refuses any variant with a gap (a slide whose copy
   * was withheld renders no image). That refusal is correct — you cannot publish a carousel that is
   * missing a slide — but propagating it turned a partial render into a 500 on a route that had
   * already rendered and SAVED the slides it could. The operator saw a server error and no output,
   * with the work sitting in the database.
   *
   * So: only attempt selection when every position rendered, and treat a refusal as "rendered, not
   * selected" — the variant is listed, the operator picks it up in the panel.
   */
  const autoSelect = async (
    variantId: string,
    result: { ok: boolean; rendered: number; total: number },
  ) => {
    if (!result.ok || result.rendered !== result.total) return
    try {
      await selectCarouselRenderVariant({
        client: params.client,
        variantId,
        contentOutputId: output.id,
        actorUserId: params.actorUserId ?? null,
      })
    } catch (error) {
      console.warn('[carousel-variants] auto-select declined; leaving variant unselected', {
        variantId,
        contentOutputId: output.id,
        error: error instanceof Error ? error.message : 'unknown_error',
      })
    }
  }

  if (method === 'html_css' || method === 'compare') {
    html = await renderHtmlVariant({
      runId: params.runId,
      client: params.client,
      contentOutputId: output.id,
      workspaceId: output.workspaceId,
    })
    if (html.variant) await autoSelect(html.variant.id, html.result)
  }

  if (method === 'ai_reference' || method === 'compare') {
    ai = await renderAiReferenceCarouselForRun({
      runId: params.runId,
      serviceClient: params.client,
      expectedWorkspaceId: output.workspaceId,
      imageModel: params.imageModel,
      typographyMode: params.typographyMode,
      referenceMode: params.referenceMode,
    })
    if (method === 'ai_reference' && ai.variant) {
      await autoSelect(ai.variant.id, ai)
    }
  }

  const primary = method === 'ai_reference' ? ai : html?.result
  const variants = await listCarouselRenderVariants(params.client, output.id)
  const ok = method === 'compare' ? Boolean(html?.result.ok && ai?.ok) : Boolean(primary?.ok)
  const failure = method === 'compare'
    ? html?.result.error ?? ai?.error
    : primary?.error
  const qaEvidence = resolveCarouselQaEvidence({ method, primary, html, ai })
  return {
    ok,
    method,
    rendered: primary?.rendered ?? 0,
    total: primary?.total ?? 0,
    imageUrls: primary?.imageUrls ?? [],
    ...(qaEvidence.qa ? { qa: qaEvidence.qa } : {}),
    ...(qaEvidence.qaSnapshot ? { qaSnapshot: qaEvidence.qaSnapshot } : {}),
    variants,
    ...(!ok ? { error: failure ?? 'Carousel render failed' } : {}),
  }
}
