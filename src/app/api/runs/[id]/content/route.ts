// 300, not 120 (same precedent as /api/ai-images for Seedream-class latency). The Seedream
// call itself is capped at 240s inside the shared renderer (SEEDREAM_DEADLINE_MS) — its
// uncapped worst case (4 attempts × 90s + backoff ≈ 370s) would let Vercel kill the function
// AFTER deduct_credits committed, the documented deduct-first crash window; the in-renderer
// deadline throws first so ctx.refundCredits always runs inside this budget.
export const maxDuration = 300

import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { reportRefundFailure } from '@/lib/ops/report-refund-failure'
import { getContentCreditCost } from '@/lib/credits/content-costs'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { CAROUSEL_FORMATS, isStoryboardExempt } from '@/lib/wizard/format-config'
import { withAdvisoryLock, hashLockKey } from '@/lib/api/advisory-lock'
import type { ContentGenContext } from '@/lib/content/types'
import { generateInfographic } from '@/lib/content/generate-infographic'
import { generateCarousel } from '@/lib/content/generate-carousel'
import { intakeAfterGeneration } from '@/lib/compliance/gate-intake'
import { generateVideo } from '@/lib/content/generate-video'
import { generateTextOrAudio } from '@/lib/content/generate-text-audio'

/**
 * Generate final content for a run based on approved storyboard.
 * POST /api/runs/[id]/content
 *
 * This route is a thin orchestrator: it validates the run, enforces auth,
 * concurrency, and credit deduction, then dispatches to the format-specific
 * generator in `src/lib/content/`. Each generator returns the NextResponse and
 * refunds credits on its own failure paths via `ctx.refundCredits`.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  let creditCost = 0
  let publisherId = ''
  let runId = ''
  try { // rpc-trycatch-ok: handler-wide error boundary; the deduct_credits inside checks { error }
    const { id } = await params
    runId = id
    const body = await request.json().catch(() => ({}))
    const aspectRatio: string | undefined = body.aspect_ratio
    // Content language axis (U5/KTD8). Threaded like aspectRatio; v1.0 emits 'en'.
    const language: string = typeof body.language === 'string' && body.language.trim() ? body.language.trim() : 'en'
    const supabase = await createClient()

    // Fetch run with all related data including news article
    const { data: run, error: runError } = await supabase
      .from('runs')
      .select(`
        *,
        lens_versions!runs_lens_version_id_fkey (
          id,
          json_payload,
          is_definitive,
          lenses!lens_versions_lens_id_fkey (
            id,
            name
          )
        ),
        format_specs!runs_format_spec_id_fkey (
          id,
          spec_name,
          format,
          spec_details
        ),
        news!runs_news_id_fkey (
          id,
          title,
          summary,
          deep_research_article,
          image_scrape_url
        ),
        video_types (*),
        presenters (*),
        presenter_backgrounds (*)
      `)
      .eq('id', runId)
      .single()

    if (runError || !run) {
      return NextResponse.json(
        { error: 'Run not found' },
        { status: 404 }
      )
    }

    publisherId = run.publisher_id

    // Auth + ownership check
    const { data: { user } } = await supabase.auth.getUser()
    if (!user || run.publisher_id !== user.id) {
      return NextResponse.json(
        { error: 'Unauthorized' },
        { status: 401 }
      )
    }

    const lensVersion = run.lens_versions
    const format = run.format_specs
    const news = run.news
    const formatCategory = (format.format || '').toLowerCase()
    const isTextFormat = formatCategory === 'text'
    const isAudioFormat = formatCategory === 'audio'

    const storyboardExempt = isStoryboardExempt(formatCategory, format.spec_name)

    // Debug logging for format detection
    console.log('[Content Route] Format detection:', {
      spec_name: format.spec_name,
      format: format.format,
      formatCategory,
      isTextFormat,
      isAudioFormat,
      storyboardExempt,
    })

    // Fetch storyboard artifact (optional for exempt formats)
    const { data: storyboardArtifact, error: storyboardError } = await supabase
      .from('artifacts')
      .select('id, content')
      .eq('run_id', runId)
      .eq('artifact_type', 'storyboard')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (!storyboardExempt && (storyboardError || !storyboardArtifact)) {
      return NextResponse.json(
        { error: 'Storyboard not found. Please generate storyboard first.' },
        { status: 404 }
      )
    }

    // For first-time generation, ensure storyboard is approved
    // For regeneration (content already exists), allow without status check
    const { count: existingContentCount } = await supabase
      .from('content_outputs')
      .select('*', { count: 'exact', head: true })
      .eq('run_id', runId)

    const isRegeneration = (existingContentCount || 0) > 0

    if (!storyboardExempt && !isRegeneration && run.status !== 'complete') {
      return NextResponse.json(
        { error: 'Storyboard must be approved before generating content.' },
        { status: 400 }
      )
    }

    // Server-side concurrency check (max 3 concurrent generations per publisher)
    const serviceClient = await createServiceClient()

    // Auto-clean stale "processing" rows older than 30 minutes (crashed/stuck jobs)
    const thirtyMinutesAgo = new Date(Date.now() - 30 * 60 * 1000).toISOString()
    await serviceClient
      .from('content_outputs')
      .update({ status: 'failed', video_status: 'failed', video_stage: 'Timed out (auto-cleaned)' })
      .eq('status', 'processing')
      .lt('created_at', thirtyMinutesAgo)

    const { count: activeCount } = await serviceClient
      .from('content_outputs')
      .select('*, runs!inner(publisher_id)', { count: 'exact', head: true })
      .eq('runs.publisher_id', run.publisher_id)
      .eq('status', 'processing')

    if (activeCount !== null && activeCount >= 3) {
      return NextResponse.json(
        { error: 'Max concurrent generations reached. Please wait for current jobs to finish.' },
        { status: 429 }
      )
    }

    // Serialize generation per-run with a row-lease advisory lock. A double-fire
    // for the same run (double-click, 502 retry) would otherwise both read the
    // same max version_number and insert duplicate versions / two is_current rows
    // (the per-publisher concurrency check above only catches status='processing'
    // formats — carousel/infographic/text insert status='final' and slip past it).
    // Fail-fast: a second concurrent request gets 409 before any credits are spent.
    const lease = await withAdvisoryLock(
      serviceClient,
      hashLockKey(`content-gen:${runId}`),
      async () => {
        // Deduct credits before generation (atomic — prevents race conditions)
        // Cost varies by format: text=1, graphic=5, audio=10, video=30
        creditCost = getContentCreditCost(format.format)

        const { error: deductError } = await serviceClient.rpc('deduct_credits', {
          p_publisher_id: run.publisher_id,
          p_amount: creditCost,
          p_description: `Content generation: ${format.spec_name} (${creditCost} credits)`,
          p_related_id: runId,
        })

        if (deductError) {
          console.error('[Content Route] Credit deduction failed:', deductError)
          return NextResponse.json(
            { error: `Insufficient credits. You need ${creditCost} credits to generate ${format.spec_name}.` },
            { status: 402 }
          )
        }

        // Helper: refund credits on any failure path after deduction
        const refundCredits = async (reason: string) => {
          // best-effort refund — { error } checked + logged; try only guards a network throw
          try { // rpc-trycatch-ok
            const { error: refundError } = await serviceClient.rpc('refund_credits', {
              p_publisher_id: run.publisher_id,
              p_amount: creditCost,
              p_description: `Content generation failed: ${reason} (${creditCost} credits refunded)`,
              p_related_id: runId,
              p_video_gen_id: null,
            })
            if (refundError) {
              console.error('[Content Route] Failed to refund credits:', refundError)
              await reportRefundFailure(serviceClient, {
                dedupeKey: runId,
                message: `Content generation refund of ${creditCost} credits failed — ${reason}`,
                context: { table: 'runs', rpc: 'refund_credits', publisherId: run.publisher_id, amount: creditCost, reason, error: refundError.message },
              })
            } else {
              console.log(`[Content Route] ${creditCost} credit(s) refunded: ${reason}`)
            }
          } catch (refundErr) {
            console.error('[Content Route] Failed to refund credits (threw):', refundErr)
            await reportRefundFailure(serviceClient, {
              dedupeKey: runId,
              message: `Content generation refund of ${creditCost} credits threw — ${reason}`,
              context: { table: 'runs', rpc: 'refund_credits', publisherId: run.publisher_id, amount: creditCost, reason, error: refundErr instanceof Error ? refundErr.message : String(refundErr) },
            })
          }
        }

        // Convert JSON payload to markdown for AI consumption
        const lensMarkdown = lensVersion.json_payload
          ? lensDataToMarkdown(lensVersion.json_payload)
          : '(No creator lens defined)'

        // Brand RAG is gone. Its retrieval was scoped to a PUBLISHER, so every document a staff
        // member had uploaded — for ANY client — was pooled into one index. Now that any staff
        // member can act in any client workspace, that pool would bleed one client's brand into
        // another's content.
        //
        // The `brandContext` seam stays. It is what the Editorial Guideline refills, per client,
        // once the brand kit lands — tearing the plumbing out here would only mean rebuilding it.
        const brandContext = ''

        // Shared context for every format-specific generator
        const ctx: ContentGenContext = {
          runId,
          supabase,
          serviceClient,
          user,
          run,
          news,
          format,
          storyboard: storyboardArtifact?.content || null,
          storyboardArtifact,
          lensMarkdown,
          brandContext,
          aspectRatio,
          language,
          refundCredits,
        }

        // Dispatch by format
        const isInfographicFormat = format.spec_name === 'Infographic'
        const isCarouselFormat = CAROUSEL_FORMATS.includes(format.spec_name)

        if (isInfographicFormat) {
          // Regulated workspaces: route the generated piece into the compliance gate (no-op otherwise).
          return await intakeAfterGeneration(ctx, await generateInfographic(ctx))
        } else if (isCarouselFormat) {
          return await intakeAfterGeneration(ctx, await generateCarousel(ctx))
        } else if (formatCategory === 'video') {
          // Regulated workspaces gate ALL formats (not just carousel/infographic). The video
          // content_output row exists (is_current) when generateVideo returns, so intake binds
          // a draft piece now; the video_url fills in async and is pinned at approval time.
          return await intakeAfterGeneration(ctx, await generateVideo(ctx))
        } else {
          return await intakeAfterGeneration(ctx, await generateTextOrAudio(ctx))
        }
      }
    )

    if (!lease.acquired) {
      return NextResponse.json(
        { error: 'A content generation is already in progress for this run. Please wait for it to finish.' },
        { status: 409 }
      )
    }
    return lease.result
  } catch (error) {
    console.error('Content generation error:', error)

    // Refund credits since generation failed (uses hoisted creditCost & publisherId)
    if (creditCost > 0 && publisherId) {
      try { // rpc-trycatch-ok: best-effort refund in the failure path — { error } logged below; try guards a network throw
        const refundClient = await createServiceClient()
        const { error: refundRpcError } = await refundClient.rpc('refund_credits', {
          p_publisher_id: publisherId,
          p_amount: creditCost,
          p_description: `Content generation failed: generation exception (${creditCost} credits refunded)`,
          p_related_id: null,
          p_video_gen_id: null,
        })
        if (refundRpcError) {
          console.error('[Content Route] Failed to refund credits:', refundRpcError)
          await reportRefundFailure(refundClient, {
            dedupeKey: runId || publisherId,
            message: `Content generation refund of ${creditCost} credits failed (post-exception)`,
            context: { table: 'runs', rpc: 'refund_credits', publisherId, amount: creditCost, runId, error: refundRpcError.message },
          })
        } else {
          console.log(`[Content Route] ${creditCost} credit(s) refunded after generation exception`)
        }
      } catch (refundError) {
        console.error('[Content Route] Failed to refund credits (threw):', refundError)
        try {
          const alertClient = await createServiceClient()
          await reportRefundFailure(alertClient, {
            dedupeKey: runId || publisherId,
            message: `Content generation refund of ${creditCost} credits threw (post-exception)`,
            context: { table: 'runs', rpc: 'refund_credits', publisherId, amount: creditCost, runId, error: refundError instanceof Error ? refundError.message : String(refundError) },
          })
        } catch { /* alert is best-effort — never mask the original failure */ }
      }
    }

    return NextResponse.json(
      { error: 'Platform is facing technical issues. Please try again later.' },
      { status: 500 }
    )
  }
}
