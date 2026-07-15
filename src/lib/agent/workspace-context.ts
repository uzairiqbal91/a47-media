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
import type { VisualIdentity } from '@/lib/ingest/visual-identity'

interface RecentContentRow {
  review_status: string | null
  content: unknown
  rejection_reason: string | null
  regeneration_feedback: string | null
}

/**
 * A short, single-line preview of a `content_outputs.content` jsonb, for the agent's history.
 *
 * `content` is our OWN generated output (not attacker input), shaped like
 * `{ content: <text|object>, quality_checks, generation_meta }`. We only need a glance — a title
 * or opening line — so the agent can recognise what it already made, not the whole body.
 */
function contentSnippet(content: unknown): string {
  if (!content) return ''
  let text = ''
  if (typeof content === 'object' && content !== null && 'content' in content) {
    const inner = (content as { content: unknown }).content
    text = typeof inner === 'string' ? inner : JSON.stringify(inner)
  } else if (typeof content === 'string') {
    text = content
  } else {
    text = JSON.stringify(content)
  }
  return text.replace(/\s+/g, ' ').trim().slice(0, 120)
}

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
        id, colors, guidelines, avatar_url, visual_identity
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
- Research any topic with live web search (research_topic) — your PRIMARY way to source current, real information for a piece
- Search the pre-indexed article library (search_articles) — a global editorial feed, often missing local or very recent stories
- Generate content (carousels, videos, text, audio, infographic) from a researched or library article
- List content feed items with filters (status, format)
${reviewPublishCapabilities}
- View video scene breakdowns, reorder scenes, and trigger re-renders
- Generate 9:16 talking-avatar videos from a short script (generate_avatar / get_avatar_status)
- Check production status across the workspace
- Provide recommendations based on the client's brand voice
${complianceRules}

## How to produce content:
- To write about a topic the operator names, FIRST call research_topic(topic) to pull current information from the live web — this is your primary source. Then call generate_full_pipeline with the returned article_id. Prefer research_topic over search_articles: the library is a limited global feed and often has nothing local or recent for this client.

## Important rules:
- Always use the client's brand voice when generating content
- Never make up facts — ground every piece in the researched sources
- If a requested topic seems off-brand for this client, briefly note that to the operator, but still produce what they asked — brand fit is advisory guidance, not a veto
- When unsure about the request itself (not the brand fit), ask the operator for clarification before proceeding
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

  // 3. Brand kit — the legacy colors/guidelines fields, PLUS the visual identity the ingest
  //    pipeline extracted from the client's own channels (Stage 2b). The visual identity is the
  //    agent's most concrete picture of how this client's content actually LOOKS — palette,
  //    photography, composition — so on-brand generation has something to match. It is
  //    AI-derived from the client's own scraped imagery (not operator free-text), so every field
  //    is length-capped before it enters the prompt.
  const kit = firstOrSelf(workspace.brand_kits as BrandKitRow | BrandKitRow[] | null) as
    | (BrandKitRow & { visual_identity?: VisualIdentity | null })
    | null
  if (kit) {
    sections.push(`## Brand Kit
- Colors: ${kit.colors ? JSON.stringify(kit.colors) : 'Not set'}
- Guidelines: ${kit.guidelines || 'Not set'}`)

    const vi = kit.visual_identity
    const cap = (s: string, n = 300) => s.trim().slice(0, n)
    if (vi) {
      const viLines: string[] = []
      if (vi.palette?.length) viLines.push(`- Palette: ${vi.palette.filter(Boolean).slice(0, 8).join(', ')}`)
      if (vi.mood?.trim()) viLines.push(`- Mood: ${cap(vi.mood)}`)
      if (vi.photography_style?.trim()) viLines.push(`- Photography: ${cap(vi.photography_style)}`)
      if (vi.composition?.trim()) viLines.push(`- Composition: ${cap(vi.composition)}`)
      if (vi.typography?.trim()) viLines.push(`- Typography: ${cap(vi.typography)}`)
      if (vi.subjects?.length)
        viLines.push(`- Recurring subjects: ${vi.subjects.filter(Boolean).slice(0, 10).map((s) => cap(s, 60)).join(', ')}`)
      if (viLines.length > 0) {
        sections.push(`## Visual Identity (learned from ${workspace.name}'s own channels — match this look)
${viLines.join('\n')}`)
      }
    }
  }

  // 4. Editorial Guideline — the client's rulebook, per workspace.
  //
  // This is where the Brand RAG leak used to live: `fetchBrandContext(workspace.name, userId)`
  // retrieved from an index keyed by the PUBLISHER, so it dropped every document that human had
  // ever uploaded — across every client they work on — into THIS client's prompt. Deleted in the
  // Brand RAG teardown.
  //
  // The Editorial Guideline is the per-client, staff-authored replacement: no cross-client
  // surface, no retrieval, just this workspace's own rulebook. Feed only the CURRENT, APPROVED
  // version — briefing the agent with an unapproved draft is the same mistake as briefing it with
  // a draft House Lens (never a draft). Trusted content (staff-authored), so no delimiters; the
  // guideline is the agent's single richest source of what "on-brand" means for this client.
  const { data: egRow } = await client
    .from('editorial_guidelines')
    .select('id')
    .eq('client_workspace_id', workspaceId)
    .is('archived_at', null)
    .maybeSingle()

  if (egRow && (egRow as { id?: string }).id) {
    const { data: egVersion } = await client
      .from('editorial_guideline_versions')
      .select('rendered_markdown')
      .eq('editorial_guideline_id', (egRow as { id: string }).id)
      .eq('is_current', true)
      .eq('is_approved', true)
      .is('archived_at', null)
      .maybeSingle()
    const md = (egVersion as { rendered_markdown?: string | null } | null)?.rendered_markdown?.trim()
    if (md) {
      sections.push(`## Editorial Guideline (this client's rulebook — follow it)

${md}`)
    }
  }

  // 5. Recent production AND the feedback on it — so the agent learns from corrections.
  //
  // The old version pushed only status COUNTS ("approved: 2, rejected: 1"), which told the agent
  // nothing about WHY a piece was rejected. The value is in the correction: an operator who
  // rejected a draft for "too formal, and it buried the number" is teaching the agent something,
  // and it should see that before it writes the next piece. `content` is our own generated output
  // and `rejection_reason` / `regeneration_feedback` are operator-authored on the agent's own
  // workspace — no cross-tenant surface — so a short, bounded preview is safe to include.
  const { data: recentContent } = await client
    .from('content_outputs')
    .select('id, review_status, created_at, content, rejection_reason, regeneration_feedback')
    .eq('client_workspace_id', workspaceId)
    .eq('is_current', true)
    .order('created_at', { ascending: false })
    .limit(8)

  if (recentContent && recentContent.length > 0) {
    const lines = (recentContent as RecentContentRow[]).map((c) => {
      const status = c.review_status || 'draft'
      const snippet = contentSnippet(c.content)
      let line = `- [${status}]${snippet ? ` "${snippet}"` : ''}`
      const feedback = (c.rejection_reason || c.regeneration_feedback || '').trim()
      if (feedback) {
        const verb = c.rejection_reason ? 'rejected' : 'change requested'
        line += `\n    ↳ ${verb}: ${feedback.slice(0, 240)}`
      }
      return line
    })

    sections.push(`## Recent production, and the feedback on it (last ${recentContent.length})

Learn from the corrections below — do not repeat a mistake a human already flagged.

${lines.join('\n')}`)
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
