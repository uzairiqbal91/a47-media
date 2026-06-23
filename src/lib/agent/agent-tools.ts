/**
 * Agent tool definitions + executors.
 *
 * Each tool maps to existing pipeline/API functions.
 * Tool executors use createWorkspaceScopedClient (TRIAGE #288).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { createWorkspaceScopedClient } from '@/lib/workspace/workspace-scoped-client'
import { selectArticle } from '@/lib/automation/article-selector'
import { prepareRun, routeByFormat } from '@/lib/automation/orchestrator'
import { scoreContent, determineReviewStatus } from './confidence-scorer'
import { agentConfigSchema } from '@/lib/workspace/workspace-types'
import { bindRunIntoComplianceGate } from '@/lib/compliance/gate-intake'
import { assertPublishAllowed, publishBlockedToHttp } from '@/lib/compliance/publish-guard'
import { submitAvatarGeneration, AvatarSubmitError } from '@/lib/ai/avatar-submit'
import { getPresetById } from '@/lib/ai/ai-avatar-models'
import { refundAvatarCredits } from '@/lib/credits/refund-avatar-credits'

/**
 * Is this a REGULATED client workspace (a configured compliance jurisdiction)? The agent must not
 * shadow-approve or shadow-publish regulated content outside the compliance gate — for regulated
 * workspaces the binding human flow (submit → independent approval → gated publish) is the only
 * legitimate path. Non-regulated workspaces keep the existing agent behavior unchanged.
 */
async function isRegulatedWorkspace(serviceClient: SupabaseClient, workspaceId: string): Promise<boolean> {
  const { data } = await serviceClient
    .from('compliance_workspace_config')
    .select('jurisdiction')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  return Boolean((data as { jurisdiction?: string } | null)?.jurisdiction)
}

// ─── Tool Definitions (OpenAI-compatible for OpenRouter) ───

export const AGENT_TOOL_DEFINITIONS = [
  {
    type: 'function' as const,
    function: {
      name: 'search_articles',
      description: 'Search for trending articles relevant to this client. Returns a list of articles matching the criteria.',
      parameters: {
        type: 'object',
        properties: {
          keywords: { type: 'string', description: 'Search keywords or topic' },
          recency_days: { type: 'number', description: 'How recent (in days) articles should be. Default 7.', default: 7 },
        },
        required: ['keywords'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'generate_full_pipeline',
      description: 'Generate content from an article through the full pipeline: select angle, generate storyboard, generate content. Returns the generated content output.',
      parameters: {
        type: 'object',
        properties: {
          article_id: { type: 'string', description: 'The news_id of the article to use' },
          format: {
            type: 'string',
            enum: ['carousel', 'video', 'text', 'audio', 'infographic'],
            description: 'Content format to generate',
          },
        },
        required: ['article_id', 'format'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_workspace_status',
      description: 'Get current production status for this client workspace — counts of content by status, recent activity.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'review_content',
      description: 'Approve or reject a content output. Use after reviewing content in the feed.',
      parameters: {
        type: 'object',
        properties: {
          content_output_id: { type: 'string', description: 'The content output ID to review' },
          action: { type: 'string', enum: ['approve', 'reject'], description: 'Whether to approve or reject' },
          reason: { type: 'string', description: 'Reason for rejection (required when rejecting)' },
        },
        required: ['content_output_id', 'action'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'list_content_feed',
      description: 'List content items in this workspace with optional filters. Shows titles, formats, scores, and review status.',
      parameters: {
        type: 'object',
        properties: {
          status: { type: 'string', enum: ['all', 'draft', 'pending_review', 'approved', 'rejected', 'published'], description: 'Filter by review status. Default: all.' },
          format: { type: 'string', enum: ['all', 'carousel', 'video', 'text', 'audio', 'infographic'], description: 'Filter by content format. Default: all.' },
          limit: { type: 'number', description: 'Max items to return (1-10). Default: 10.' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'publish_content',
      description: 'Publish approved content to social media platforms.',
      parameters: {
        type: 'object',
        properties: {
          content_output_id: { type: 'string', description: 'The content output ID to publish' },
          platforms: {
            type: 'array',
            items: { type: 'string', enum: ['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x'] },
            description: 'Platforms to publish to',
          },
        },
        required: ['content_output_id', 'platforms'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_video_assembly',
      description: 'Get the scene breakdown for a video content output. Shows scenes with titles, durations, captions, and confidence scores.',
      parameters: {
        type: 'object',
        properties: {
          content_output_id: { type: 'string', description: 'The video content output ID' },
        },
        required: ['content_output_id'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'reorder_video_scenes',
      description: 'Reorder scenes in a video. Provide the new order as an array of scene indices.',
      parameters: {
        type: 'object',
        properties: {
          content_output_id: { type: 'string', description: 'The video content output ID' },
          order: {
            type: 'array',
            items: { type: 'number' },
            description: 'New scene order as array of scene indices (e.g., [2, 0, 1, 3] to move scene 2 first)',
          },
        },
        required: ['content_output_id', 'order'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'render_video',
      description: 'Trigger a re-render of a video with the current scene order. Returns immediately — rendering happens in the background.',
      parameters: {
        type: 'object',
        properties: {
          content_output_id: { type: 'string', description: 'The video content output ID to re-render' },
        },
        required: ['content_output_id'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'generate_avatar',
      description: 'Generate a 9:16 talking-avatar video from a short script, voiced by a chosen video voice. Use a curated preset avatar (avatarSource="preset", pass preset_id) or a previously AI-generated portrait owned by this user (avatarSource="generated", pass portrait_url). Returns immediately with {id, status:"processing"} — poll with get_avatar_status. NOTE: uploading a real person\'s photo is NOT available to the agent (it requires human consent attestation).',
      parameters: {
        type: 'object',
        properties: {
          avatar_source: { type: 'string', enum: ['preset', 'generated'], description: 'Avatar face source. "preset" = a curated stock avatar (pass preset_id). "generated" = an AI portrait this user already generated (pass portrait_url). "upload" is NOT allowed.' },
          preset_id: { type: 'string', description: 'Required when avatar_source="preset" — the id of a curated preset avatar.' },
          portrait_url: { type: 'string', description: 'Required when avatar_source="generated" — the public URL of a portrait this user generated.' },
          script: { type: 'string', description: 'The spoken script (≤900 characters). Avatar length follows the narration length.' },
          voice_slug: { type: 'string', description: 'The slug of an active video voice to narrate the script.' },
        },
        required: ['avatar_source', 'script', 'voice_slug'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'get_avatar_status',
      description: 'Poll the status of an avatar generation by id. Returns the current state (pending/processing/downloading/completed/failed/cancelled), the video URL when completed, and any error.',
      parameters: {
        type: 'object',
        properties: {
          avatar_id: { type: 'string', description: 'The avatar generation id returned by generate_avatar' },
        },
        required: ['avatar_id'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'list_avatars',
      description: 'List recent avatar generations for this client, newest first.',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: 'Max items to return (1-20). Default 10.' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'delete_avatar',
      description: 'Delete (or cancel, if still in progress) an avatar generation by id. Cancelling an in-progress render refunds its credits.',
      parameters: {
        type: 'object',
        properties: {
          avatar_id: { type: 'string', description: 'The avatar generation id to delete or cancel' },
        },
        required: ['avatar_id'],
      },
    },
  },
  {
    type: 'function' as const,
    function: {
      name: 'complete_task',
      description: 'Signal that the current task is complete. Call this when you have finished all requested work and provided a summary.',
      parameters: {
        type: 'object',
        properties: {
          summary: { type: 'string', description: 'Brief summary of what was accomplished' },
        },
        required: ['summary'],
      },
    },
  },
]

export type AgentToolName =
  | 'search_articles'
  | 'generate_full_pipeline'
  | 'get_workspace_status'
  | 'review_content'
  | 'list_content_feed'
  | 'publish_content'
  | 'get_video_assembly'
  | 'reorder_video_scenes'
  | 'render_video'
  | 'generate_avatar'
  | 'get_avatar_status'
  | 'list_avatars'
  | 'delete_avatar'
  | 'complete_task'

// ─── Tool Executor ───

export interface ToolExecutionResult {
  success: boolean
  data?: unknown
  error?: string
  completed?: boolean
}

export async function executeAgentTool(
  toolName: AgentToolName,
  args: Record<string, unknown>,
  workspaceId: string,
  userId: string,
  serviceClient: SupabaseClient
): Promise<ToolExecutionResult> {
  try {
    // Re-verify workspace ownership per tool call (Security Sentinel requirement)
    const scoped = await createWorkspaceScopedClient(workspaceId, userId)

    switch (toolName) {
      case 'search_articles':
        return await executeSearchArticles(args, userId, serviceClient)

      case 'generate_full_pipeline':
        return await executeGenerateFullPipeline(args, workspaceId, userId, scoped, serviceClient)

      case 'get_workspace_status':
        return await executeGetWorkspaceStatus(scoped)

      case 'review_content':
        return await executeReviewContent(args, userId, scoped, serviceClient)

      case 'list_content_feed':
        return await executeListContentFeed(args, scoped)

      case 'publish_content':
        return await executePublishContent(args, userId, scoped, serviceClient)

      case 'get_video_assembly':
        return await executeGetVideoAssembly(args, scoped)

      case 'reorder_video_scenes':
        return await executeReorderVideoScenes(args, scoped)

      case 'render_video':
        return await executeRenderVideo(args, scoped, serviceClient)

      case 'generate_avatar':
        return await executeGenerateAvatar(args, userId, serviceClient)

      case 'get_avatar_status':
        return await executeGetAvatarStatus(args, userId, serviceClient)

      case 'list_avatars':
        return await executeListAvatars(args, userId, serviceClient)

      case 'delete_avatar':
        return await executeDeleteAvatar(args, userId, serviceClient)

      case 'complete_task':
        return { success: true, completed: true, data: { summary: args.summary } }

      default:
        return { success: false, error: `Unknown tool: ${toolName}` }
    }
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Tool execution failed',
    }
  }
}

// ─── Individual Tool Executors ───

async function executeSearchArticles(
  args: Record<string, unknown>,
  userId: string,
  client: SupabaseClient
): Promise<ToolExecutionResult> {
  const keywords = String(args.keywords || '')
    .replace(/%/g, '\\%')
    .replace(/_/g, '\\_')
  const recencyDays = Math.min(Math.max(Number(args.recency_days) || 7, 1), 90)

  const since = new Date(Date.now() - recencyDays * 24 * 60 * 60 * 1000).toISOString()

  const { data: articles, error } = await client
    .from('news')
    .select('news_id, title, summary, date, source_type')
    .or(`source_type.eq.editorial,publisher_id.eq.${userId}`)
    .gte('date', since)
    .ilike('title', `%${keywords}%`)
    .order('date', { ascending: false })
    .limit(10)

  if (error) {
    return { success: false, error: error.message }
  }

  return {
    success: true,
    data: {
      articles: (articles ?? []).map((a) => ({
        id: a.news_id,
        title: a.title,
        summary: a.summary?.slice(0, 200),
        date: a.date,
      })),
      count: articles?.length ?? 0,
    },
  }
}

async function executeGenerateFullPipeline(
  args: Record<string, unknown>,
  workspaceId: string,
  userId: string,
  scoped: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  serviceClient: SupabaseClient
): Promise<ToolExecutionResult> {
  const articleId = String(args.article_id)
  const format = String(args.format).toLowerCase()

  // Validate format against known enum (don't trust LLM adherence to schema)
  const VALID_FORMATS = ['carousel', 'video', 'text', 'audio', 'infographic'] as const
  if (!VALID_FORMATS.includes(format as typeof VALID_FORMATS[number])) {
    return { success: false, error: `Invalid format "${format}". Must be one of: ${VALID_FORMATS.join(', ')}` }
  }

  // Look up format_spec_id from validated format name
  const { data: formatSpec } = await serviceClient
    .from('format_specs')
    .select('id, name')
    .ilike('spec_name', `%${format}%`)
    .limit(1)
    .single()

  if (!formatSpec) {
    return { success: false, error: `Format "${format}" not found in database` }
  }

  // Get workspace lens
  const { data: workspace } = await serviceClient
    .from('client_workspaces')
    .select('lens_id, agent_config')
    .eq('id', workspaceId)
    .single()

  if (!workspace?.lens_id) {
    return { success: false, error: 'No House Lens configured for this workspace' }
  }

  // Run full pipeline via orchestrator
  const prepResult = await prepareRun(
    {
      publisherId: userId,
      lensId: workspace.lens_id,
      formatSpecId: formatSpec.id,
      articleNewsId: articleId,
      clientWorkspaceId: workspaceId,
    },
    serviceClient
  )

  if (prepResult.skipped) {
    return { success: false, error: prepResult.reason }
  }

  let contentResult: Awaited<ReturnType<typeof routeByFormat>>
  try {
    contentResult = await routeByFormat(
      prepResult.runId,
      prepResult.lensMarkdown,
      prepResult.lensVersion,
      userId,
      serviceClient
    )
  } catch (pipelineError) {
    // Mark run as failed to prevent orphaned 'generating' rows
    await serviceClient.from('runs').update({ status: 'failed' }).eq('id', prepResult.runId)
    throw pipelineError
  }

  // Score and set review status
  const scoring = scoreContent({
    content: contentResult.contentData,
    formatSpecName: contentResult.format,
  })

  const agentConfig = agentConfigSchema.safeParse(workspace.agent_config)
  const config = agentConfig.success ? agentConfig.data : { autoApproveEnabled: false, autoApproveThreshold: 90 }
  const reviewStatus = determineReviewStatus(
    scoring.score,
    config.autoApproveEnabled,
    config.autoApproveThreshold
  )

  // Update content output with review status
  await serviceClient
    .from('content_outputs')
    .update({
      review_status: reviewStatus,
      confidence_score: scoring.score,
    })
    .eq('run_id', prepResult.runId)
    .eq('is_current', true)

  // Enter the compliance gate — the SAME intake the HTTP content route runs (R1/KTD7). Without this
  // an agent-generated regulated piece would never get a compliance_pieces row, so it would be
  // invisible to the approval queue and unpublishable. Strict no-op for non-regulated workspaces.
  // Best-effort: an intake failure must not fail the (already successful) generation.
  let gatedForApproval = false
  try {
    const intake = await bindRunIntoComplianceGate(serviceClient, prepResult.runId, userId)
    gatedForApproval = intake.created
  } catch (e) {
    console.error(`[agent] compliance intake failed for run ${prepResult.runId}:`, (e as Error).message)
  }

  return {
    success: true,
    data: {
      runId: prepResult.runId,
      format: contentResult.format,
      reviewStatus,
      confidenceScore: scoring.score,
      article: prepResult.article.title,
      // Surface gating to the agent so it knows regulated content awaits a human approval.
      gatedForApproval,
    },
  }
}

async function executeGetWorkspaceStatus(
  scoped: Awaited<ReturnType<typeof createWorkspaceScopedClient>>
): Promise<ToolExecutionResult> {
  const { data: stats } = await scoped.client
    .from('workspace_content_stats')
    .select('*')
    .eq('workspace_id', scoped.workspaceId)
    .single()

  // Get recent content with titles and formats
  const { data: recentContent } = await scoped.client
    .from('content_outputs')
    .select('id, review_status, confidence_score, created_at, runs(format_specs(spec_name), news(title))')
    .eq('client_workspace_id', scoped.workspaceId)
    .eq('is_current', true)
    .order('created_at', { ascending: false })
    .limit(5)

  return {
    success: true,
    data: {
      stats: stats ?? { draft_count: 0, pending_review_count: 0, approved_count: 0, published_count: 0 },
      recentContent: (recentContent ?? []).map((c) => {
        const run = Array.isArray(c.runs) ? c.runs[0] : c.runs
        const formatSpec = run ? (Array.isArray(run.format_specs) ? run.format_specs[0] : run.format_specs) : null
        const news = run ? (Array.isArray(run.news) ? run.news[0] : run.news) : null
        return {
          id: c.id,
          title: (news as Record<string, unknown> | null)?.title ?? 'Untitled',
          format: (formatSpec as Record<string, unknown> | null)?.spec_name ?? 'unknown',
          status: c.review_status,
          confidenceScore: c.confidence_score,
          createdAt: c.created_at,
        }
      }),
    },
  }
}

// ─── New Tool Executors (Phase 1: review loop) ───

async function executeReviewContent(
  args: Record<string, unknown>,
  userId: string,
  scoped: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  serviceClient: SupabaseClient
): Promise<ToolExecutionResult> {
  const contentOutputId = String(args.content_output_id)
  const action = String(args.action)
  const reason = args.reason ? String(args.reason) : undefined

  if (!['approve', 'reject'].includes(action)) {
    return { success: false, error: 'action must be "approve" or "reject"' }
  }

  // Regulated content must NOT be approved/rejected via this legacy review_status path — that would
  // be a shadow approval with no separation-of-duties, no audit chain, and on a different column
  // than the gate reads. The binding decision is a human approver through the compliance gate.
  if (await isRegulatedWorkspace(serviceClient, scoped.workspaceId)) {
    return {
      success: false,
      error: 'This is a regulated workspace — content must be approved or rejected by an independent human approver through the compliance gate (the agent cannot record a binding approval). Submit it for approval instead.',
    }
  }

  if (action === 'reject' && !reason) {
    return { success: false, error: 'reason is required when rejecting' }
  }

  // Verify content belongs to this workspace
  const { data: contentOutput } = await scoped.client
    .from('content_outputs')
    .select('id, review_status, client_workspace_id')
    .eq('id', contentOutputId)
    .eq('client_workspace_id', scoped.workspaceId)
    .single()

  if (!contentOutput) {
    return { success: false, error: 'Content output not found in this workspace' }
  }

  const updates: Record<string, unknown> = {
    review_status: action === 'approve' ? 'approved' : 'rejected',
    reviewed_by: userId,
    reviewed_at: new Date().toISOString(),
  }

  if (action === 'reject' && reason) {
    updates.rejection_reason = reason
  }

  const { error } = await scoped.client
    .from('content_outputs')
    .update(updates)
    .eq('id', contentOutputId)

  if (error) {
    return { success: false, error: 'Failed to update review status' }
  }

  return {
    success: true,
    data: {
      contentOutputId,
      action,
      newStatus: updates.review_status,
      reason: reason ?? null,
    },
  }
}

async function executeListContentFeed(
  args: Record<string, unknown>,
  scoped: Awaited<ReturnType<typeof createWorkspaceScopedClient>>
): Promise<ToolExecutionResult> {
  const statusFilter = String(args.status || 'all')
  const formatFilter = String(args.format || 'all')
  const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 10)

  let query = scoped.client
    .from('content_outputs')
    .select('id, review_status, confidence_score, created_at, runs(format_specs(spec_name), news(title, summary))')
    .eq('client_workspace_id', scoped.workspaceId)
    .eq('is_current', true)
    .order('created_at', { ascending: false })

  if (statusFilter && statusFilter !== 'all') {
    query = query.eq('review_status', statusFilter)
  }

  const { data: items, error } = await query.limit(limit)

  if (error) {
    return { success: false, error: 'Failed to fetch content feed' }
  }

  const formatted = (items ?? []).map((item) => {
    const run = Array.isArray(item.runs) ? item.runs[0] : item.runs
    const formatSpec = run ? (Array.isArray(run.format_specs) ? run.format_specs[0] : run.format_specs) : null
    const news = run ? (Array.isArray(run.news) ? run.news[0] : run.news) : null
    const specName = (formatSpec as Record<string, unknown> | null)?.spec_name as string | undefined
    const newsObj = news as Record<string, unknown> | null

    // Apply format filter client-side (PostgREST can't filter on joined table easily)
    if (formatFilter !== 'all' && specName && !specName.toLowerCase().includes(formatFilter)) {
      return null
    }

    return {
      id: item.id,
      title: newsObj?.title ?? 'Untitled',
      summary: ((newsObj?.summary as string) ?? '').slice(0, 100),
      format: specName ?? 'unknown',
      status: item.review_status,
      confidenceScore: item.confidence_score,
      createdAt: item.created_at,
    }
  }).filter(Boolean)

  return {
    success: true,
    data: { items: formatted, count: formatted.length },
  }
}

async function executePublishContent(
  args: Record<string, unknown>,
  userId: string,
  scoped: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  serviceClient: SupabaseClient
): Promise<ToolExecutionResult> {
  const contentOutputId = String(args.content_output_id)
  const platforms = args.platforms as string[] | undefined

  if (!Array.isArray(platforms) || platforms.length === 0) {
    return { success: false, error: 'platforms array is required' }
  }

  const validPlatforms = ['youtube', 'tiktok', 'facebook', 'instagram', 'linkedin', 'x']
  const invalid = platforms.filter((p) => !validPlatforms.includes(p))
  if (invalid.length > 0) {
    return { success: false, error: `Invalid platforms: ${invalid.join(', ')}` }
  }

  // Verify content belongs to workspace and is approved
  const { data: contentOutput } = await scoped.client
    .from('content_outputs')
    .select('id, review_status, client_workspace_id')
    .eq('id', contentOutputId)
    .eq('client_workspace_id', scoped.workspaceId)
    .single()

  if (!contentOutput) {
    return { success: false, error: 'Content output not found in this workspace' }
  }

  // Route regulated content through the SAME publish chokepoint as the HTTP routes (U6/KTD7): a
  // valid independent approval, an unchanged approved artifact, and a fresh ruleset are required.
  // This stops the agent flipping review_status='published' on regulated content that never passed
  // the gate (the legacy review_status check below is NOT sufficient for regulated workspaces).
  if (await isRegulatedWorkspace(serviceClient, scoped.workspaceId)) {
    try {
      await assertPublishAllowed(serviceClient, contentOutputId, userId)
    } catch (e) {
      const mapped = publishBlockedToHttp(e)
      return { success: false, error: mapped ? `Compliance gate blocked publish: ${mapped.body.error}` : (e as Error).message }
    }
  }

  if (contentOutput.review_status !== 'approved' && contentOutput.review_status !== 'published') {
    return { success: false, error: 'Content must be approved before publishing' }
  }

  // Create content_output_posts entries
  const posts = platforms.map((platform) => ({
    content_output_id: contentOutputId,
    platform,
    status: 'pending',
    payload: {},
  }))

  const { error: insertError } = await scoped.client
    .from('content_output_posts')
    .upsert(posts, { onConflict: 'content_output_id,platform' })

  if (insertError) {
    return { success: false, error: 'Failed to create publish entries' }
  }

  // Update review status to published
  await scoped.client
    .from('content_outputs')
    .update({ review_status: 'published' })
    .eq('id', contentOutputId)

  return {
    success: true,
    data: {
      contentOutputId,
      platforms,
      status: 'published',
    },
  }
}

// ─── Video Assembly Tool Executors (Phase 2) ───

async function executeGetVideoAssembly(
  args: Record<string, unknown>,
  scoped: Awaited<ReturnType<typeof createWorkspaceScopedClient>>
): Promise<ToolExecutionResult> {
  const contentOutputId = String(args.content_output_id)

  const { data: contentOutput } = await scoped.client
    .from('content_outputs')
    .select(`
      id, video_url, video_status,
      runs!inner (
        id, storyboard,
        news (title),
        format_specs (spec_name)
      )
    `)
    .eq('id', contentOutputId)
    .eq('client_workspace_id', scoped.workspaceId)
    .eq('is_current', true)
    .single()

  if (!contentOutput) {
    return { success: false, error: 'Video content output not found in this workspace' }
  }

  const run = Array.isArray(contentOutput.runs) ? contentOutput.runs[0] : contentOutput.runs
  const news = run ? (Array.isArray(run.news) ? run.news[0] : run.news) : null
  const formatSpec = run ? (Array.isArray(run.format_specs) ? run.format_specs[0] : run.format_specs) : null
  const storyboard = run?.storyboard as Record<string, unknown> | null

  // Extract scenes from storyboard
  const sections = (storyboard?.sections || (storyboard?.graphic_structure as Record<string, unknown>)?.sections || []) as Array<Record<string, unknown>>

  let currentTime = 0
  const scenes = sections.map((section, i) => {
    const duration = (section.duration || section.estimated_duration || 12) as number
    const scene = {
      index: i,
      title: section.title || section.heading || `Scene ${i + 1}`,
      duration,
      startTime: currentTime,
      caption: ((section.script || section.narration || section.caption || '') as string).slice(0, 150),
      confidence: (section.confidence as number) ?? null,
    }
    currentTime += duration
    return scene
  })

  return {
    success: true,
    data: {
      id: contentOutput.id,
      title: (news as Record<string, unknown> | null)?.title ?? 'Untitled Video',
      format: (formatSpec as Record<string, unknown> | null)?.spec_name ?? 'video',
      videoUrl: contentOutput.video_url,
      videoStatus: contentOutput.video_status,
      totalDuration: currentTime,
      sceneCount: scenes.length,
      scenes,
    },
  }
}

async function executeReorderVideoScenes(
  args: Record<string, unknown>,
  scoped: Awaited<ReturnType<typeof createWorkspaceScopedClient>>
): Promise<ToolExecutionResult> {
  const contentOutputId = String(args.content_output_id)
  const order = args.order as number[] | undefined

  if (!Array.isArray(order)) {
    return { success: false, error: 'order must be an array of scene indices' }
  }

  const { data: contentOutput } = await scoped.client
    .from('content_outputs')
    .select('id, runs!inner(id, storyboard)')
    .eq('id', contentOutputId)
    .eq('client_workspace_id', scoped.workspaceId)
    .eq('is_current', true)
    .single()

  if (!contentOutput) {
    return { success: false, error: 'Video content output not found in this workspace' }
  }

  const run = Array.isArray(contentOutput.runs) ? contentOutput.runs[0] : contentOutput.runs
  const storyboard = run?.storyboard as Record<string, unknown> | null
  if (!storyboard) {
    return { success: false, error: 'No storyboard data found' }
  }

  const sections = (storyboard.sections || (storyboard.graphic_structure as Record<string, unknown>)?.sections || []) as unknown[]
  const reordered = order.map((idx) => sections[idx]).filter(Boolean)

  const updatedStoryboard = {
    ...storyboard,
    sections: reordered,
    ...(storyboard.graphic_structure ? {
      graphic_structure: { ...(storyboard.graphic_structure as Record<string, unknown>), sections: reordered }
    } : {}),
  }

  const { error } = await scoped.client
    .from('runs')
    .update({ storyboard: updatedStoryboard })
    .eq('id', run.id)

  if (error) {
    return { success: false, error: 'Failed to save scene order' }
  }

  return {
    success: true,
    data: { contentOutputId, sceneCount: reordered.length, newOrder: order },
  }
}

async function executeRenderVideo(
  args: Record<string, unknown>,
  scoped: Awaited<ReturnType<typeof createWorkspaceScopedClient>>,
  serviceClient: SupabaseClient
): Promise<ToolExecutionResult> {
  const contentOutputId = String(args.content_output_id)

  const { data: contentOutput } = await scoped.client
    .from('content_outputs')
    .select('id, run_id, video_status')
    .eq('id', contentOutputId)
    .eq('client_workspace_id', scoped.workspaceId)
    .eq('is_current', true)
    .single()

  if (!contentOutput) {
    return { success: false, error: 'Video content output not found in this workspace' }
  }

  if (contentOutput.video_status === 'rendering') {
    return { success: false, error: 'Video is already rendering' }
  }

  // Update status to rendering
  await serviceClient
    .from('content_outputs')
    .update({ video_status: 'rendering', video_progress: 0 })
    .eq('id', contentOutputId)

  // Trigger VPS worker
  const workerUrl = process.env.VIDEO_WORKER_URL
  const workerSecret = process.env.VIDEO_WORKER_SECRET

  if (workerUrl) {
    try {
      await fetch(`${workerUrl}/api/render`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(workerSecret ? { Authorization: `Bearer ${workerSecret}` } : {}),
        },
        body: JSON.stringify({
          runId: contentOutput.run_id,
          contentOutputId,
          rerender: true,
        }),
      })
    } catch (error) {
      console.error('[AgentRenderVideo] Worker request failed:', error)
    }
  }

  return {
    success: true,
    data: { contentOutputId, status: 'rendering' },
  }
}

// ─── AI Avatar Tool Executors (talking-avatar video) ───
//
// Avatars are user-scoped (publisher_id), NOT workspace-scoped: they live in
// ai_avatar_generations keyed on publisher_id and have SELECT-only RLS for
// clients (all writes go through the service-role client). So these executors
// pass the service client + the resolved userId and always filter by
// publisher_id = userId — the same isolation the avatar REST routes enforce.

async function executeGenerateAvatar(
  args: Record<string, unknown>,
  userId: string,
  serviceClient: SupabaseClient
): Promise<ToolExecutionResult> {
  // Restrict to preset/generated. `upload` is consent-gated (real faces) and human-only
  // per CLAUDE.md — the agent must never be able to reach the upload path, so reject any
  // value that isn't an allowlisted source before it touches the submit pipeline.
  const rawSource = String(args.avatar_source || '')
  if (rawSource !== 'preset' && rawSource !== 'generated') {
    return {
      success: false,
      error: 'avatar_source must be "preset" or "generated". Uploading a real person\'s photo is not available to the agent (it requires human consent).',
    }
  }
  const avatarSource = rawSource as 'preset' | 'generated'

  const script = args.script != null ? String(args.script) : ''
  const voiceSlug = args.voice_slug != null ? String(args.voice_slug).trim() : ''
  const presetId = args.preset_id != null ? String(args.preset_id).trim() : undefined
  const portraitUrl = args.portrait_url != null ? String(args.portrait_url).trim() : undefined

  // Validate preset id against the closed allowlist BEFORE any paid work (clearer error
  // for the agent than the generic "Unknown avatar" the submit pipeline would throw).
  if (avatarSource === 'preset') {
    if (!presetId || !getPresetById(presetId)) {
      return { success: false, error: `Unknown preset id "${presetId ?? ''}". Use one of the available preset ids.` }
    }
  } else {
    if (!portraitUrl) {
      return { success: false, error: 'portrait_url is required when avatar_source="generated".' }
    }
  }

  // Validate voice slug against active video_voices the user may use (system or own).
  if (!voiceSlug) {
    return { success: false, error: 'voice_slug is required.' }
  }
  const { data: voiceRow } = await serviceClient
    .from('video_voices')
    .select('slug')
    .eq('slug', voiceSlug)
    .eq('status', 'active')
    .or(`created_by.is.null,created_by.eq.${userId}`)
    .maybeSingle()
  if (!voiceRow) {
    return { success: false, error: `Voice "${voiceSlug}" is not an active, available voice.` }
  }

  try {
    const result = await submitAvatarGeneration(serviceClient, userId, {
      avatarSource,
      presetId,
      portraitUrl,
      script,
      voiceSlug,
      // consent intentionally omitted — upload is unreachable from this surface.
    })
    return { success: true, data: { id: result.id, status: result.status } }
  } catch (err) {
    if (err instanceof AvatarSubmitError) {
      return { success: false, error: err.message }
    }
    return { success: false, error: err instanceof Error ? err.message : 'Avatar generation failed' }
  }
}

async function executeGetAvatarStatus(
  args: Record<string, unknown>,
  userId: string,
  serviceClient: SupabaseClient
): Promise<ToolExecutionResult> {
  const avatarId = String(args.avatar_id || '')
  if (!avatarId) return { success: false, error: 'avatar_id is required' }

  const { data: row, error } = await serviceClient
    .from('ai_avatar_generations')
    .select('id, status, avatar_source, preset_id, voice_slug, video_url, thumbnail_url, final_duration_sec, error_code, error_message, created_at, completed_at')
    .eq('id', avatarId)
    .eq('publisher_id', userId)
    .maybeSingle()

  if (error || !row) {
    return { success: false, error: 'Avatar generation not found' }
  }

  return {
    success: true,
    data: {
      id: row.id,
      status: row.status,
      avatarSource: row.avatar_source,
      presetId: row.preset_id,
      voiceSlug: row.voice_slug,
      videoUrl: row.video_url,
      thumbnailUrl: row.thumbnail_url,
      durationSec: row.final_duration_sec,
      errorCode: row.error_code,
      errorMessage: row.error_message,
      createdAt: row.created_at,
      completedAt: row.completed_at,
    },
  }
}

async function executeListAvatars(
  args: Record<string, unknown>,
  userId: string,
  serviceClient: SupabaseClient
): Promise<ToolExecutionResult> {
  const limit = Math.min(Math.max(Number(args.limit) || 10, 1), 20)

  const { data, error } = await serviceClient
    .from('ai_avatar_generations')
    .select('id, status, avatar_source, preset_id, voice_slug, video_url, thumbnail_url, created_at')
    .eq('publisher_id', userId)
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) {
    return { success: false, error: 'Failed to list avatars' }
  }

  return {
    success: true,
    data: {
      avatars: (data ?? []).map((r) => ({
        id: r.id,
        status: r.status,
        avatarSource: r.avatar_source,
        presetId: r.preset_id,
        voiceSlug: r.voice_slug,
        videoUrl: r.video_url,
        thumbnailUrl: r.thumbnail_url,
        createdAt: r.created_at,
      })),
      count: data?.length ?? 0,
    },
  }
}

async function executeDeleteAvatar(
  args: Record<string, unknown>,
  userId: string,
  serviceClient: SupabaseClient
): Promise<ToolExecutionResult> {
  const avatarId = String(args.avatar_id || '')
  if (!avatarId) return { success: false, error: 'avatar_id is required' }

  const { data: row } = await serviceClient
    .from('ai_avatar_generations')
    .select('id, status, credits_charged')
    .eq('id', avatarId)
    .eq('publisher_id', userId)
    .maybeSingle()

  if (!row) return { success: false, error: 'Avatar generation not found' }

  // In-progress → CAS-cancel + refund (mirrors DELETE /api/ai-avatars/[id]); terminal → delete row.
  if (['pending', 'processing', 'downloading'].includes(row.status)) {
    const { data: cancelled } = await serviceClient
      .from('ai_avatar_generations')
      .update({ status: 'cancelled' })
      .eq('id', row.id)
      .eq('status', row.status)
      .select('id')
      .maybeSingle()
    if (cancelled) {
      await refundAvatarCredits(serviceClient, row.id, userId, row.credits_charged, 'cancelled by agent')
      return { success: true, data: { id: row.id, status: 'cancelled' } }
    }
    // Lost the race — report the freshest status.
    const { data: fresh } = await serviceClient
      .from('ai_avatar_generations')
      .select('status')
      .eq('id', row.id)
      .maybeSingle()
    return { success: true, data: { id: row.id, status: fresh?.status ?? row.status } }
  }

  const { error: delErr } = await serviceClient
    .from('ai_avatar_generations')
    .delete()
    .eq('id', row.id)
    .eq('publisher_id', userId)

  if (delErr) return { success: false, error: 'Failed to delete avatar' }
  return { success: true, data: { id: row.id, deleted: true } }
}
