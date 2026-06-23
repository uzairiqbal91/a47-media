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
import {
  firstOrSelf,
  type LensWithVersions,
  type BrandKitRow,
} from '@/lib/supabase/utils'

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

  // Is this a regulated workspace? If so the agent's approve/publish claims must be qualified —
  // approval is a human-only gated action and publishing is blocked until a piece is gate-approved.
  const { data: complianceCfg } = await client
    .from('compliance_workspace_config')
    .select('jurisdiction')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  const jurisdiction = (complianceCfg as { jurisdiction?: string } | null)?.jurisdiction ?? null
  const isRegulated = Boolean(jurisdiction)

  const reviewPublishCapabilities = isRegulated
    ? `- Generate content into the compliance gate for an independent human approval (you CANNOT approve regulated content yourself)
- Once a piece is approved by a human compliance approver, publishing is gated and re-validated server-side`
    : `- Approve or reject content (with reasons for rejection)
- Publish approved content to social platforms (YouTube, TikTok, Facebook, Instagram, LinkedIn, X)`

  const complianceRules = isRegulated
    ? `
## Compliance rules (THIS IS A REGULATED ${jurisdiction} WORKSPACE):
- You may NOT approve content. Approval requires an independent human compliance approver who is not the creator/editor (separation of duties), enforced in the database.
- Generated regulated content enters a compliance approval queue automatically; tell the operator a human must approve it before it can publish.
- Publishing is blocked until a piece is gate-approved, its approved artifact is unchanged, and the ruleset is current. Do not claim you have published regulated content unless the gate allowed it.`
    : ''

  // 1. Identity
  sections.push(`# You are the AI Agent for "${workspace.name}"

You are a content production assistant for the client "${workspace.name}". You help the operator produce, review, and manage content at scale.

## Your capabilities:
- Search for trending articles relevant to this client
- Generate content (carousels, videos, text, audio, infographic) from articles
- List content feed items with filters (status, format)
${reviewPublishCapabilities}
- View video scene breakdowns, reorder scenes, and trigger re-renders
- Check production status across the workspace
- Provide recommendations based on the client's brand voice
${complianceRules}

## Important rules:
- Always use the client's brand voice when generating content
- Never make up facts — use verified articles
- When unsure, ask the operator for clarification before proceeding
- Call complete_task when you've finished all requested work`)

  // 2. House Lens (brand voice)
  const lens = firstOrSelf(workspace.lenses as LensWithVersions | LensWithVersions[] | null)
  if (lens) {
    const version = firstOrSelf(lens.lens_versions)
    if (version?.json_payload) {
      const lensMarkdown = lensDataToMarkdown(version.json_payload as unknown as Parameters<typeof lensDataToMarkdown>[0])
      sections.push(`## House Lens: ${lens.name}

${lensMarkdown}`)
    }
  }

  // 3. Brand kit
  const kit = firstOrSelf(workspace.brand_kits as BrandKitRow | BrandKitRow[] | null)
  if (kit) {
    sections.push(`## Brand Kit
- Colors: ${kit.colors ? JSON.stringify(kit.colors) : 'Not set'}
- Guidelines: ${kit.guidelines || 'Not set'}`)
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
