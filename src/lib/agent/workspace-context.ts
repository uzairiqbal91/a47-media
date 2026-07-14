/**
 * Builds the agent system prompt from workspace data.
 *
 * Assembles: House Lens identity (the DEFINITIVE version), brand kit, recent content
 * history, the workspace's tool policy, and operator custom instructions.
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { lensDataToMarkdown } from '@/lib/lens/lens-parser'
import { agentConfigSchema } from '@/lib/workspace/workspace-types'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { resolveEnabledTools } from './tool-policy'
import {
  firstOrSelf,
  type LensWithVersions,
  type BrandKitRow,
} from '@/lib/supabase/utils'
import { PRESET_AVATARS, isAvatarStudioEnabled } from '@/lib/ai/ai-avatar-models'

export async function buildAgentSystemPrompt(
  workspaceId: string,
  userId: string,
  client: SupabaseClient
): Promise<string> {
  // Authorize the actor before reading the workspace's brand data. This used to filter the
  // fetch itself on `created_by = userId`, which is why a colleague's workspace briefed no
  // agent: the row simply didn't come back. `created_by = actor OR is_staff(actor)`.
  const actor = await resolveWorkspaceActor(workspaceId, userId, client)
  if (!actor.ok) {
    throw new Error('Workspace not found')
  }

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

  // Describe only the capabilities this workspace actually grants. `publish_content` is
  // off unless a human enabled it, and a prompt that advertises a tool the agent cannot
  // call produces an agent that promises to publish and then fails — or worse, says it did.
  const enabledTools = resolveEnabledTools(workspace.agent_config)
  const canReview = enabledTools.has('review_content')
  const canPublish = enabledTools.has('publish_content')

  const capabilityLines: string[] = []
  if (isRegulated) {
    capabilityLines.push(
      '- Generate content into the compliance gate for an independent human approval (you CANNOT approve regulated content yourself)'
    )
  } else if (canReview) {
    capabilityLines.push('- Approve or reject content (with reasons for rejection)')
  }
  if (canPublish) {
    capabilityLines.push(
      isRegulated
        ? '- Once a piece is approved by a human compliance approver, publishing is gated and re-validated server-side'
        : '- Publish approved content to social platforms (YouTube, TikTok, Facebook, Instagram, LinkedIn, X)'
    )
  } else {
    capabilityLines.push(
      '- You CANNOT publish. Publishing for this workspace is a human action — hand approved content off to the operator, and never claim you posted anything.'
    )
  }
  const reviewPublishCapabilities = capabilityLines.join('\n')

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
- Generate 9:16 talking-avatar videos from a short script (generate_avatar / get_avatar_status)
- Check production status across the workspace
- Provide recommendations based on the client's brand voice
${complianceRules}

## Important rules:
- Always use the client's brand voice when generating content
- Never make up facts — use verified articles
- When unsure, ask the operator for clarification before proceeding
- Call complete_task when you've finished all requested work`)

  // 1b. Avatar Studio capability — tell the agent which preset avatars + voices it can
  // pick. The `upload` source (real-person photo) is deliberately NOT mentioned because
  // it is consent-gated/human-only; the agent tool only allows preset + generated.
  if (isAvatarStudioEnabled()) {
    const { data: voices } = await client
      .from('video_voices')
      .select('slug, display_name')
      .eq('status', 'active')
      .or(`created_by.is.null,created_by.eq.${userId}`)
      .order('slug', { ascending: true })
      .limit(40)

    const presetLines = PRESET_AVATARS.map((p) => `- ${p.id} (${p.name}, ${p.angle})`).join('\n')
    const voiceList = (voices ?? []) as Array<{ slug: string; display_name?: string }>
    const voiceLines = voiceList.length
      ? voiceList.map((v) => `- ${v.slug}${v.display_name ? ` (${v.display_name})` : ''}`).join('\n')
      : '(no voices available — ask the operator to configure a video voice)'

    sections.push(`## Avatar Studio (talking-avatar videos)
You can produce a 9:16 talking-avatar video from a short script (≤900 chars). Pick a face source and a voice, then call generate_avatar; poll get_avatar_status until it is "completed".

Face source — choose ONE of:
- avatar_source="preset" + preset_id (a curated stock avatar)
- avatar_source="generated" + portrait_url (an AI portrait this user already generated)
(Uploading a real person's photo is NOT available to you — it requires human consent.)

Available preset_id values:
${presetLines}

Available voice_slug values:
${voiceLines}`)
  }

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

  // 4. Brand documents — REMOVED.
  //
  // This was the leak. `fetchBrandContext(workspace.name, userId)` retrieved from an index
  // keyed by the PUBLISHER, so it returned every document that human had ever uploaded — for
  // every client they work on — and dropped them into THIS client's system prompt. It was
  // survivable only while one operator ran one client. Cross-staff workspace access makes it
  // a live cross-client brand leak: the agent for client A, briefed with client B's brand
  // documents, in a system prompt it treats as ground truth.
  //
  // The Editorial Guideline replaces it, per workspace, in the brand kit work.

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
