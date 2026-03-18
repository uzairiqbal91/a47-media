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

export type AgentToolName = 'search_articles' | 'generate_full_pipeline' | 'get_workspace_status' | 'complete_task'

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

  return {
    success: true,
    data: {
      runId: prepResult.runId,
      format: contentResult.format,
      reviewStatus,
      confidenceScore: scoring.score,
      article: prepResult.article.title,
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

  // Get recent content
  const { data: recentContent } = await scoped.client
    .from('content_outputs')
    .select('id, review_status, created_at, runs(format_specs(spec_name))')
    .eq('client_workspace_id', scoped.workspaceId)
    .eq('is_current', true)
    .order('created_at', { ascending: false })
    .limit(5)

  return {
    success: true,
    data: {
      stats: stats ?? { draft_count: 0, pending_review_count: 0, approved_count: 0, published_count: 0 },
      recentContent: (recentContent ?? []).map((c) => ({
        id: c.id,
        status: c.review_status,
        createdAt: c.created_at,
      })),
    },
  }
}
