import type { SupabaseClient } from '@supabase/supabase-js'
import {
  readCarouselQaSummary,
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
import { CAROUSEL_RENDER_HEIGHT, CAROUSEL_RENDER_WIDTH } from '@/lib/content/carousel-render-contract'
import type { CarouselTypographyMode } from '@/lib/content/carousel-typography-mode'
import { DEFAULT_CAROUSEL_RENDER_METHOD, GRAPHIC_SPEC_NAME } from '@/lib/content/format-intent'
import { renderGraphicForRun } from '@/lib/content/render-graphic'
import { refreshLessonCheckAfterRender } from '@/lib/learning/lesson-check'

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
    .select('id, client_workspace_id, runs!inner ( format_specs!runs_format_spec_id_fkey ( spec_name ) )')
    .eq('run_id', runId)
    .eq('is_current', true)
    .single()
  if (error || !data?.id || !data.client_workspace_id) throw new Error('Workspace carousel output not found')
  return { id: String(data.id), workspaceId: String(data.client_workspace_id), specName: specNameOf(data.runs) }
}

/** The joined `runs.format_specs.spec_name`, whatever shape PostgREST returns the embed in. */
function specNameOf(runs: unknown): string | null {
  const run = Array.isArray(runs) ? runs[0] : runs
  const spec = (run as { format_specs?: unknown } | null)?.format_specs
  const one = Array.isArray(spec) ? spec[0] : spec
  const name = (one as { spec_name?: unknown } | null)?.spec_name
  return typeof name === 'string' ? name : null
}

async function renderHtmlVariant(params: {
  runId: string
  client: SupabaseClient
  contentOutputId: string
  workspaceId: string
  /** ENG-890 — the caller's deadline; the layered render starts no copy rewrite too close to it. */
  deadlineAt?: number
  /** ENG-917 — no operator in chat (see `renderCarouselVariantsForRun`). */
  unattended?: boolean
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
    result = await renderHtmlCarouselForRun(params.runId, params.client, params.workspaceId, { deadlineAt: params.deadlineAt, ...(params.unattended ? { unattended: true } : {}) })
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
      // The canvas, so readers tell a new 4:5 deck from a stored 3:4 one (`readVariantCanvas`).
      width: CAROUSEL_RENDER_WIDTH,
      height: CAROUSEL_RENDER_HEIGHT,
      expected_count: result.total,
      decisions: result.decisions ?? [],
      // U4's export contract: without these on the VARIANT, 'Export for Canva' cannot find the
      // clean backgrounds and fails with 'required editable assets could not be reconstructed'.
      layout_metrics: result.layoutMetrics ?? [],
      // ENG-981 — and its exports replay the photo-only rule the render followed.
      ...(result.noIllustrationsLessonIds?.length ? { no_illustrations_lessons: result.noIllustrationsLessonIds } : {}),
    },
  })
  return { result, variant }
}

function deriveQaFromSnapshot(
  snap: Record<string, unknown> | null | undefined,
): CarouselQaSummary | undefined {
  // One spelling, shared with the gate reader — a second copy of this projection is how the two
  // drift apart on the next schema change (and how a version guard gets added to only one).
  return readCarouselQaSummary(snap) ?? undefined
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
  /** ENG-616 — the caller's route deadline (epoch ms), when it knows it; sizes the AI slide plan. */
  deadlineAt?: number
  /**
   * ENG-917 — the run has no operator in chat (automation, the morning editorial): a "no
   * illustrations" slide no real photo passed for is painted as artwork, with a review note naming
   * it, since nobody can be asked. Absent (chat, the Render button): text-only, and the chat asks.
   */
  unattended?: boolean
  /**
   * ENG-1547 — a style switch: paint this queued row (never open another version) with the switch's
   * own stored choice, not the run's `style_choice`, which still names the set on screen. Painted
   * decks only: the layered renderer writes the piece's pictures directly, and a Graphic has no deck.
   */
  styleSwitch?: { variantId: string; styleChoice: unknown }
  /** ENG-2229 — 'deck': the painted method's deck layout (every word set by the compositor). Absent: painted. */
  layout?: 'painted' | 'deck'
}): Promise<RenderCarouselVariantsResult> {
  const output = await loadOutput(params.client, params.runId)
  if (params.expectedWorkspaceId != null && output.workspaceId !== params.expectedWorkspaceId) {
    throw new Error('Carousel output workspace mismatch')
  }
  // ENG-708 — a Graphic is always the AI-painted picture from its brief: the layered method and the
  // typography modes describe carousel copy it does not have, so the operator's pickers are not
  // honoured into a shape the format cannot take. Dispatched on the SPEC, not on a field sniff.
  const isGraphic = output.specName === GRAPHIC_SPEC_NAME
  const method = isGraphic ? 'ai_reference' : params.method ?? DEFAULT_CAROUSEL_RENDER_METHOD
  if (params.styleSwitch && (isGraphic || method !== 'ai_reference')) {
    throw new Error('A style switch paints an ai_reference carousel only')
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

  if (method === 'html_css') {
    html = await renderHtmlVariant({
      runId: params.runId,
      client: params.client,
      contentOutputId: output.id,
      workspaceId: output.workspaceId,
      deadlineAt: params.deadlineAt,
      ...(params.unattended ? { unattended: true } : {}),
    })
    if (html.variant) await autoSelect(html.variant.id, html.result)
  }

  if (method === 'ai_reference') {
    ai = isGraphic
      ? await renderGraphicForRun({
          runId: params.runId,
          serviceClient: params.client,
          expectedWorkspaceId: output.workspaceId,
          imageModel: params.imageModel,
          deadlineAt: params.deadlineAt,
        })
      : await renderAiReferenceCarouselForRun({
          runId: params.runId,
          serviceClient: params.client,
          expectedWorkspaceId: output.workspaceId,
          imageModel: params.imageModel,
          typographyMode: params.typographyMode,
          referenceMode: params.referenceMode,
          deadlineAt: params.deadlineAt,
          ...(params.unattended ? { unattended: true } : {}),
          ...(params.styleSwitch ? { styleSwitch: params.styleSwitch } : {}),
          ...(params.layout ? { layout: params.layout } : {}),
        })
    if (ai.variant) await autoSelect(ai.variant.id, ai)
  }

  // ENG-892 — re-check the client's current lesson bans on the copy the render stored, and re-pin the
  // lesson record to it (a copy-fit edit is not "edited after this check"). ENG-1010 — and read the
  // client's lessons about the pictures on the slides just rendered. Never throws.
  await refreshLessonCheckAfterRender(params.client, {
    contentOutputId: output.id,
    workspaceId: output.workspaceId,
    ...(params.deadlineAt !== undefined ? { deadlineAt: params.deadlineAt } : {}),
  })

  const primary = method === 'ai_reference' ? ai : html?.result
  const variants = await listCarouselRenderVariants(params.client, output.id)
  const ok = Boolean(primary?.ok)
  const failure = primary?.error
  const qaEvidence = resolveCarouselQaEvidence({ primary, html, ai })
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
