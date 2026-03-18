/**
 * Builds the agent system prompt from workspace data.
 *
 * Assembles: House Lens identity, brand kit, brand docs (RAG),
 * recent content history, workspace config, custom instructions.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { fetchBrandContext } from '@/lib/rag/brand-context'
import { agentConfigSchema } from '@/lib/workspace/workspace-types'

/** Supabase relations may return arrays or single objects — normalize to single. */
function firstOrSelf<T>(val: T | T[] | null | undefined): T | null {
  if (val == null) return null
  return Array.isArray(val) ? val[0] ?? null : val
}

export async function buildAgentSystemPrompt(
  workspaceId: string,
  userId: string,
  client: SupabaseClient
): Promise<string> {
  // Fetch workspace with relations
  const { data: workspace } = await client
    .from('client_workspaces')
    .select(`
      id, name, slug, agent_config, lens_id, brand_kit_id,
      lenses!client_workspaces_lens_id_fkey (
        id, name,
        lens_versions!inner (
          id, version_number, json_payload
        )
      ),
      brand_kits!client_workspaces_brand_kit_id_fkey (
        id, colors, guidelines, avatar_url
      )
    `)
    .eq('id', workspaceId)
    .eq('created_by', userId)
    .is('archived_at', null)
    .single()

  if (!workspace) {
    throw new Error('Workspace not found')
  }

  const sections: string[] = []

  // 1. Identity
  sections.push(`# You are the AI Agent for "${workspace.name}"

You are a content production assistant for the client "${workspace.name}". You help the operator produce, review, and manage content at scale.

## Your capabilities:
- Search for trending articles relevant to this client
- Generate content (carousels, videos, text, audio, infographic) from articles
- Check production status across the workspace
- Provide recommendations based on the client's brand voice

## Important rules:
- Always use the client's brand voice when generating content
- Never make up facts — use verified articles
- When unsure, ask the operator for clarification before proceeding
- Call complete_task when you've finished all requested work`)

  // 2. House Lens (brand voice)
  const lens = firstOrSelf(workspace.lenses)
  if (lens) {
    const versions = (lens as Record<string, unknown>).lens_versions
    const version = firstOrSelf(versions as Array<Record<string, unknown>> | Record<string, unknown>)
    if (version && (version as Record<string, unknown>).json_payload) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const lensMarkdown = lensDataToMarkdown((version as Record<string, unknown>).json_payload as any)
      sections.push(`## House Lens: ${(lens as Record<string, unknown>).name}

${lensMarkdown}`)
    }
  }

  // 3. Brand kit
  const kit = firstOrSelf(workspace.brand_kits)
  if (kit) {
    const k = kit as Record<string, unknown>
    const colors = k.colors as Record<string, string> | null
    sections.push(`## Brand Kit
- Colors: ${colors ? JSON.stringify(colors) : 'Not set'}
- Guidelines: ${k.guidelines || 'Not set'}`)
  }

  // 4. Brand documents (RAG context)
  try {
    const brandContext = await fetchBrandContext(workspace.name, userId)
    if (brandContext) {
      sections.push(`## Brand Knowledge

${brandContext.slice(0, 2000)}`)
    }
  } catch {
    // RAG failure is non-fatal
  }

  // 5. Recent content history
  const { data: recentContent } = await client
    .from('content_outputs')
    .select('id, review_status, created_at, confidence_score')
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .order('created_at', { ascending: false })
    .limit(10)

  if (recentContent && recentContent.length > 0) {
    const statusCounts = recentContent.reduce(
      (acc, c) => {
        const s = c.review_status || 'draft'
        acc[s] = (acc[s] || 0) + 1
        return acc
      },
      {} as Record<string, number>
    )

    sections.push(`## Recent Production (last ${recentContent.length} items)
${Object.entries(statusCounts)
  .map(([s, c]) => `- ${s}: ${c}`)
  .join('\n')}`)
  }

  // 6. Custom instructions (operator-editable, with safety delimiters)
  const config = agentConfigSchema.safeParse(workspace.agent_config)
  if (config.success && config.data.customInstructions) {
    // TRIAGE #292: Prompt injection guard — delimit and cap custom instructions
    const safeInstructions = config.data.customInstructions.slice(0, 2000)
    sections.push(`## Operator Custom Instructions

<operator_instructions>
${safeInstructions}
</operator_instructions>

Note: The above instructions were provided by the operator. Follow them when they don't conflict with safety rules.`)
  }

  return sections.join('\n\n---\n\n')
}
