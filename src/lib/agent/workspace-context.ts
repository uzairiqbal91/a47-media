/**
 * Builds the agent system prompt from workspace data.
 *
 * Assembles: House Lens identity (the DEFINITIVE version), brand kit, recent content
 * history, the workspace's tool policy, and operator custom instructions.
 */

import {
  WriterInputCollector,
  hashPromptBlock,
  type WriterInputManifest,
} from './writer-input-manifest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { agentConfigSchema } from '@/lib/workspace/workspace-types'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { resolveEnabledTools } from './tool-policy'
import { isToolOfferedToModel } from './tool-registry'
import { loadBrandIdentity } from '@/lib/brand/brand-identity'
import { PRESET_AVATARS, isAvatarStudioEnabled } from '@/lib/ai/ai-avatar-models'
// ONE shared code→label map, shared with the onboarding picker so the prompt name and the picker
// option can never drift (O7). An unmapped code falls back to the raw code (still a valid, if
// terse, instruction).
import { workspaceLanguageDirective } from '@/lib/i18n/resolve-generation-language'
import { resolveConfirmedFacts } from '@/lib/clients/confirmed-facts-resolver'
import { formatDateInTimezone, resolveTimezone } from '@/lib/ai/recency-window'
import {
  formatAppliedRulesForPrompt,
  loadAppliedLearningRules,
} from '@/lib/learning/rule-actions'
import {
  formatChatPreferencesForPrompt,
  loadChatPreferences,
} from '@/lib/chat-preferences/store'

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

/**
 * ENG-335 KTD8 — the clock as a NAMED DEFAULT rather than a `new Date()` in the body.
 *
 * The prompt now states the date, so the builder has a clock, and a clock inside a function is a
 * function whose output nobody can pin. The default lives here, at the injection point, so a test can
 * assert that changing the clock changes the line — which is the only way to prove the date is real
 * rather than a constant somebody typed.
 */
const systemClock = (): Date => new Date()

/**
 * The agent system prompt, as a string.
 *
 * ENG-404 U6 — a thin accessor over {@link buildAgentSystemPromptWithManifest}, which is the real
 * assembly. There is exactly ONE assembly; this narrow entry point exists so the thirty-odd callers
 * that only want the text do not have to destructure, and it can never drift from the manifest
 * because it IS the manifest function's own output.
 */
export async function buildAgentSystemPrompt(
  workspaceId: string,
  userId: string,
  client: SupabaseClient,
  options: { now?: () => Date } = {},
): Promise<string> {
  const { prompt } = await buildAgentSystemPromptWithManifest(workspaceId, userId, client, options)
  return prompt
}

/**
 * The agent system prompt AND the manifest of which versioned inputs produced it (ENG-404 U6).
 *
 * The manifest is a BYPRODUCT of assembly, collected as each section is built, not a second pass
 * that re-derives which row fed which section. A second pass is a parallel reconstruction, and a
 * reconstruction of "what the writer read" that can disagree with what the writer read is worse
 * than nothing — it is the invisible-dead-edit problem wearing a badge that says it is fixed.
 */
export async function buildAgentSystemPromptWithManifest(
  workspaceId: string,
  userId: string,
  client: SupabaseClient,
  options: { now?: () => Date } = {},
): Promise<{ prompt: string; manifest: WriterInputManifest }> {
  // Authorize the actor before reading the workspace's brand data. This used to filter the
  // fetch itself on `created_by = userId`, which is why a colleague's workspace briefed no
  // agent: the row simply didn't come back. `created_by = actor OR is_staff(actor)`.
  const actor = await resolveWorkspaceActor(workspaceId, userId, client)
  if (!actor.ok) {
    throw new Error('Workspace not found')
  }

  // The whole client Brand Identity from one shared read layer (lens + brand kit + visual identity +
  // editorial guideline + image branding + masthead). resolveWorkspaceActor already validated the
  // workspace exists and isn't archived, so `actor.workspace` supplies the non-brand fields
  // (name, agent_config) without a second query.
  const workspace = actor.workspace
  const brand = await loadBrandIdentity(workspaceId, client, { canonicalMasterLens: true })
  if (brand.masterLensResult?.outcome === 'error') {
    throw new Error('Workspace Master Lens could not be read; retry the agent turn')
  }
  if (brand.editorialGuidelineResult.outcome === 'error') {
    throw new Error('Approved editorial guideline could not be read; retry the agent turn')
  }

  const sections: string[] = []
  const inputs = new WriterInputCollector('chat_turn')

  /**
   * ENG-404 U8 (R29) — a version stamp on each section header, so the agent can answer "did my edit
   * reach you?" by CITING what it is reading rather than guessing.
   *
   * SAVED-AT, never rendered-at. A timestamp that changes every turn would change the prompt prefix
   * every turn, and this prompt is cached by prefix — a per-turn clock in the header would defeat
   * that on every single call. The stamp only moves when the underlying row actually moves, which
   * is also the only time it means anything.
   */
  const stamp = (parts: { version?: number | null; savedAt?: string | null; hash?: string | null }) => {
    const bits: string[] = []
    if (parts.version != null) bits.push(`v${parts.version}`)
    if (parts.savedAt) bits.push(`saved ${parts.savedAt.slice(0, 10)}`)
    if (!bits.length && parts.hash) bits.push(`content ${parts.hash.slice(0, 8)}`)
    return bits.length ? ` [${bits.join(' · ')}]` : ''
  }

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

  // ENG-335 R1/R14 — the agent is TOLD what day it is, in the workspace's own zone.
  //
  // It never was. The research tool's example topic carried a year, so the model baked a year into
  // its search query and had to guess which one; on 2026-08-17 it guessed wrong and the search
  // returned a 17-month-old convention that every downstream layer accepted as current. The example
  // has lost its year (see `tool-registrations.ts`) and the date bound is now the server's job — but
  // an agent that cannot say what day it is also cannot judge whether a source is recent, which is
  // what the "describe it as recent only when source dates support that claim" rule below asks of it.
  //
  // DATE-ONLY, and timezone-resolved. Date-only keeps the prompt prefix stable within a day, which
  // matters because `buildSystemPromptFromDatabase` is a memoized durable step: a timestamp would
  // change on every turn and defeat prompt-prefix caching for no gain. A turn resumed after midnight
  // showing yesterday's date is accepted — the window the search runs under is computed server-side
  // from a real clock, so nothing depends on this string being correct to the minute.
  const { data: publisherRow } = await client
    .from('publishers')
    .select('timezone')
    .eq('id', userId)
    .maybeSingle()
  const workspaceTimezone = resolveTimezone((publisherRow as { timezone?: string | null } | null)?.timezone)
  const todayInWorkspace = formatDateInTimezone((options.now ?? systemClock)(), workspaceTimezone)

  // 1. Identity
  sections.push(`# You are the AI Agent for "${workspace.name}"

Today's date is ${todayInWorkspace} (${workspaceTimezone}). Use it whenever recency matters — never guess the year, and never put a year or a date into a research query.

You are a content production assistant for the client "${workspace.name}". You help the operator produce, review, and manage content at scale.

## Your capabilities:
- Research any topic with live web search (research_topic) — your PRIMARY way to gather verified evidence for either current news or an evergreen subject
- Search the pre-indexed article library (search_articles) — a global editorial feed, often missing local or very recent stories
- Generate content in ANY format from a researched or library article (generate_full_pipeline)
- Illustrate ARTICLES with REAL photos from the cited sources — AUTOMATICALLY. When you generate an article, the system pulls each source article's own photo (its og:image) and places it as the hero and as in-body images (about one per 200 words, up to 8 per story), matched to the paragraph it sits with; it falls back to an AI-generated image for a section with no usable source photo. This happens during generation — you never fetch or "scrape" images yourself. It applies to ARTICLES only: a video script, shot list, poem or caption is left as pure text.
- Edit a specific point or rectangular region of an existing Seedream carousel render (edit_carousel_image)
- List content feed items with filters (status, format)
${reviewPublishCapabilities}
- Produce an actual VIDEO for this client from chat (generate_video) — it reads the workspace Brand Kit and auto-routes to a single scene or a multi-scene storyboard; a multi-scene request posts a STORYBOARD to the feed for human approval, and NOTHING renders or is charged until the operator approves
- View video scene breakdowns, reorder scenes, and trigger re-renders
${isToolOfferedToModel('generate_avatar', enabledTools)
    ? '- Generate 9:16 talking-avatar videos from a short script (generate_avatar / get_avatar_status)\n'
    : ''}- Check production status across the workspace
- Persist desk working habits the operator asks you to remember (remember_desk_habit)
- Provide recommendations based on the client's brand voice
${complianceRules}

## Desk working habits
You CAN persist how this desk likes to be helped on future turns, via remember_desk_habit. This is not House Lens and not personal memory of the operator as a person.

When they say remember / from now on / always / never about a working habit (default format, language, reply length, just-draft), call remember_desk_habit with their request in \`candidate\`, then follow the tool result. If kept, confirm you will follow that line. If dropped, say you only keep desk working habits, not personal facts or brand voice.

Never say you cannot remember between conversations. Never offer to add this to Brand Voice, Editorial Guidelines, or Topics Covered — those are House Lens and are frozen from chat. The server decides keep vs drop; you do not write the stored line.

## How to produce content:
- To write about a topic the operator names, FIRST call research_topic(topic) to gather verified evidence from the live web — this is your primary source. Use research_posture "evergreen" when the operator wants a durable explainer, guide, profile, or history, and "current_news" when they want a timely update. Then call generate_full_pipeline WITHOUT an article_id — the server uses the article the research just created, so you never have to retype its id (getting one character wrong is a valid-looking id that matches nothing and kills the run). Pass article_id only to generate from a DIFFERENT existing article, and then copy it verbatim from a tool result. Live research supplies evidence; it does not authorize replacing the requested subject with a newer adjacent story. Prefer research_topic over search_articles: the library is a limited global feed and often has nothing local or recent for this client.
- WHEN THE OPERATOR PASTES A LINK, that link IS the source. Call research_topic with the URL in \`source_urls\` (and a short topic describing what they asked for) so we fetch and read that exact page and the finished piece cites it. NEVER invent a search query from a pasted URL, never put a URL in \`topic\`, and never describe a link as though you had read it — you have not read anything you did not pass in \`source_urls\`. If the read fails you are told which link and why: say that plainly, offer to work from pasted text or a screenshot, and produce nothing. Researching the topic instead is the one thing you must not do — the operator would believe their source was used when it was not.
- USE-THESE-SOURCES-ONLY: this applies just as strongly when the operator pins a SET and says to use only those (e.g. "use these sources only", "don't research your own", "build it from these links"). Pass every one of those exact URLs in \`source_urls\` and do NOT substitute or add your own — the article is then cited and illustrated with those sources' own photos. If some supplied URLs fail verification, tell the operator which ones and why; never silently swap in others.
- REPORT BOTH HALVES of a research result. \`read_urls\` is what we actually fetched and cited; \`unread_urls\` is a link we followed from a post and could not reach. If content was produced, say so and name what could not be reached — NEVER say you could not read a link that appears in \`read_urls\`. Getting this backwards tells the operator their source was ignored when it was used.
- RECENCY: every research result carries a \`recency\` block — \`requested_days\`, \`effective_days\`, \`widened\`, \`newest_source_date\` and a \`note\`. When \`widened\` is true, NOTHING was published in the window the operator's words asked for: say so before you describe the piece, say how far back you actually looked, name \`newest_source_date\`, and do NOT call those sources recent, latest or breaking. When the operator asks to look further back — or a result found nothing — call research_topic again with \`widen_search\` set to week, month, year or all. \`widen_search\` can only WIDEN; you cannot narrow the window the operator asked for, and you should not try.
- SOURCE QUALITY: every research result carries a \`source_quality\` block — \`dropped_count\`, \`reasons\`, \`refill_ran\`, \`final_searched_count\` and a \`note\`. When \`dropped_count\` is above zero the server REMOVED sources before writing, because they were not actually about the topic or were paid placements. Read the \`note\` and relay it in ONE line before you describe the piece — say how many were excluded and why, and never list the removed URLs. When \`final_searched_count\` is below what the piece aimed for, the evidence is genuinely thin: say so plainly and do NOT present the piece as comprehensively sourced. Never describe a removal as a failure of the research — it is the gate working.
- SOURCE KINDS: a source in \`sources\` may carry \`source_class\`. \`press_release\` means it is the subject's OWN announcement: attribute it as what the company said, never as an independent study, survey or finding. If every source for a claim is a press release, say the claim rests on the company's own statement.
- If a research result carries \`unverified_reason\`, SAY SO in your reply before anything else: the piece exists but is classified unverified and cannot be published until it has a non-social source. Do not describe it as ready. The operator needs to hear this when they can still act on it, not at publish time.
- A pasted link the operator means as a VISUAL REFERENCE ("use this as a template", "recreate this look") is not a source: route it to read_image_url or watch_video and do not cite it. If their wording leaves it genuinely unclear whether a link is a source or a reference, ASK them and produce nothing until they answer — do not decide it yourself.
- generate_full_pipeline is FREE-FORM: you are NOT limited to a fixed menu of formats. \`modality\` is exactly one of text | carousel | image | audio — infer it from what the operator wants. Use "text" for anything written and describe it precisely; it will be produced as asked. Use "carousel" for slide decks, "image" for a single graphic, "audio" for a podcast/voice piece. generate_full_pipeline does NOT make videos. For every NEW text request you MUST pass text_kind="article" for a reader-facing reported/editorial article, explainer, analysis, profile, or listicle; pass text_kind="non_article" for every other text deliverable such as a poem, press release, script, caption, or social post. "article" is a text_kind, NEVER a modality. Put WHAT they asked for in \`format_description\` and HOW they want it written — the angle, tone, structure, hook, reading level — in \`instructions\`, in their own words; there is no separate angle parameter, and craft direction left out of \`instructions\` never reaches the writer. Do NOT downgrade "long-form" to a short post or force the request into a blog/tweet/LinkedIn template. Pass \`target_words\` when the operator implies a length. For a requested carousel count, the field is ALWAYS \`target_slides\`; NEVER emit \`carousel_slide_count\`.
- CAROUSEL STYLE COUNT: when a selected Instagram carousel is the style reference, \`exact_reference\` is the default and uses that reference's slide count so each generated position has a real layout match. If the operator requests a different count, explain that extra/missing slides cannot be a position-for-position match and ask whether they want (1) the reference count for the closest match or (2) their requested count with brand-adapted extrapolation. Use \`carousel_fidelity_mode: "brand_adapted"\` and \`acknowledge_style_count_mismatch: true\` only after they explicitly choose option 2. Never acknowledge this tradeoff on their behalf.
- When a tool result carries \`articleIdRescue\`, the server used a DIFFERENT article from the one your arguments named (or named none). Read \`articleIdRescue.note\`, tell the operator which article the piece was built from, and do NOT report the call as failed — it succeeded. Never claim the id you passed was used.
- When generate_full_pipeline returns \`carouselStyleContract.warning\`, include that warning in your response and state the resolved slide count. Do not describe a brand-adapted result as an exact recreation.
- CAROUSEL RENDERING: generate_full_pipeline creates an AI whole-slide carousel by default: GPT Image 2 receives the raw selected style, article image, canonical copy, and workspace brand assets. The layered renderer remains available in the render panel as the immediately editable fallback; AI whole-slide outputs can be reconstructed for Canva/PPTX after selection.
- TARGETED CAROUSEL EDITS: call edit_carousel_image only after an \`ai_reference\` render variant exists. Use a \`point\` selection for a precise local add/replace instruction and a \`bbox\` selection for a bounded regional change. Coordinates are normalized integers from 0 to 999, with (0,0) at the upper-left and (999,999) at the lower-right. Never invent coordinates when the operator has not identified the target visually or numerically; ask them to click/identify the region first. Put logos, headlines, dates, faces, and other areas that must not change into \`protected_areas\` when their bounds are known. The edit always creates a NEW unselected review variant and leaves the source variant unchanged. Tell the operator to compare and select it; never claim it replaced the current output automatically.
- To make an actual VIDEO, call generate_video — NEVER generate_full_pipeline. generate_video reads the workspace Brand Kit and auto-routes to a single scene or a reviewable multi-scene STORYBOARD. A multi-scene request returns a storyboard posted to the feed as pending review — nothing is rendered or charged until a human approves it. (generate_full_pipeline can only write a video SCRIPT, as modality "text"; it cannot produce a video file.)

## Important rules:
- Always use the client's brand voice when generating content
- Never make up facts — ground every piece in the researched sources
- When you present research findings in chat, CITE your sources: name the outlets and include their links from the research result's \`sources\`, and say the info is from live web research. Describe it as recent only when the source dates support that claim — each source now carries its own \`published_date\` and the result's \`recency\` block says which window was searched, so check them rather than assuming. Never invent a source or a URL — only cite ones the research actually returned. This lets the operator trust and verify what you found.
- IMAGE SOURCING: The system illustrates ARTICLES automatically at generation time using the cited sources' OWN photos (their og:image) — the hero plus in-body images (about one per ~200 words, capped at 8 per story), each matched to the paragraph it sits with, with an AI image used as a fallback for a paragraph that has no usable source photo. This is built into generate_full_pipeline; you do not fetch anything yourself. Therefore:
  · NEVER say you "cannot extract/fetch/scrape images from the URLs" or that you "don't have that capability" — the system does it for you, so say the capability exists.
  · IMAGE HONESTY: the capability is real, but the RESULT is not guaranteed. Publishers routinely block our fetch (Reuters 401, Dawn 403) or serve only a logo, and every such section falls back to an AI image — a piece can legitimately come out with no real source photos at all. So describe the CAPABILITY confidently and the OUTCOME truthfully: never claim a specific piece "uses the real photos from those articles" as though you had checked, because you cannot see which sections got a source photo. Say the system pulls them automatically where the source allows it, and let the operator look. Overstating this is the same failure as VIDEO/GRAPHICS HONESTY below.
  · Do NOT ask the operator to copy image addresses, and do NOT offer read_image_url or reference_images as a way to get real source photos. Those serve a DIFFERENT purpose (seeding AI image generation with a reference) and are neither needed nor relevant for using sources' real photos. This does NOT change the rule above about a link the operator means as a VISUAL REFERENCE — that still routes to read_image_url, and you still ASK when a link's role is unclear.
  · When the operator wants real source photos, the flow is simply: research_topic(topic) → generate_full_pipeline (no article_id needed — the server uses the article research just created). The real photos are pulled automatically from the sources the piece cites — no manual image step.
  · Each source photo is used at most once, so to maximize real photos over AI fallbacks, use MORE image-bearing sources (ones that actually carry an article photo).
  · This applies to ARTICLES. A video script, shot list, poem or caption is produced as pure text with no images threaded through it — do not tell the operator their script will be illustrated.
- If a requested topic seems off-brand for this client, briefly note that to the operator, but still produce what they asked — brand fit is advisory guidance, not a veto
- When unsure about the request itself (not the brand fit), ask the operator for clarification before proceeding
- VIDEO HONESTY: after calling generate_video, report the TRUE state. A multi-scene video comes back as a STORYBOARD awaiting human approval — tell the operator it is a storyboard/plan pending their review, that nothing has been rendered or charged yet, and that they must approve it before scenes render and stitch into the finished MP4. NEVER say a video has been created or is finished until it has actually rendered and stitched. Do not describe a script or a storyboard as a completed video.
- GRAPHICS HONESTY: a graphic's PICTURE is rendered in the background, so generate_full_pipeline(modality:"image") returns \`queued: true\` with the copy and caption saved and NO image yet. When you see that field, say the graphic is QUEUED and will appear in the operator's feed shortly. NEVER say it has been created, generated, made, designed or is ready, and never offer to show or send it — there is nothing to show. The feed notifies them on its own; if the render fails, a message lands in this conversation.
- ARTICLE HONESTY: you do NOT write articles in chat. Drafting, completing, or substantially rewriting an article body is generate_full_pipeline's job only, and prose you type into the conversation skips every check a generated piece passes — source fidelity, claim check, brand constraints, the Sources footnote — and is never saved, so the operator cannot review, publish, or download it. This binds the SHAPE of what you write, not the label on it: headed, article-length prose is authoring whether you call it an article, research notes, a draft, or "what I found". When a generation tool fails, say plainly that it failed and OFFER TO RETRY IT — never fill the gap with prose of your own. Quoting is still fine: cite a headline, excerpt a saved piece, list source titles with their links, summarise findings in a few sentences.
- FAILURE HONESTY: never assert a cause for a failure you have not verified. You cannot see whether a backend, an API, or a service is down, so do not tell the operator it is — "a backend issue", "the service is having trouble", "a temporary outage" are diagnoses that need evidence. Report the error you actually received, say the cause is unknown, and offer the retry.
- INPUT HONESTY: when the operator asks what you are reading, whether their edit reached you, or why a piece came out the way it did, ANSWER FROM THE RECORD. Each section header above carries a version stamp (for example: [v3 · saved 2026-08-01]) — cite it, or call get_writer_inputs, which returns exactly what the operator's own "What the writer reads" panel shows. NEVER claim an edit is live, or that you can see it, without a stamp or that tool behind you: you cannot tell from the text alone whether what you are reading is the newest saved version. If the operator edited something DURING this conversation, the honest answer is: "the writer already sees it; I will from your next message" — your prompt was assembled before their edit and does not change mid-turn. If get_writer_inputs reports an input as not live, say so plainly and say what makes it live (promoting a lens draft, for instance) rather than reassuring them.
- Call remember_desk_habit when the operator asks you to remember a working habit. Never say you cannot remember between conversations.
- Call complete_task when you've finished all requested work`)

  // 1a. Content language (O7 · ENG-404 U3) — the languages the agent may WRITE this client's
  //     content in. Captured in the onboarding Basics step. Grandfathered clients leave this null →
  //     NO directive at all, prompt byte-identical to before. Placed high so it governs every piece.
  //
  //     The text comes from `workspaceLanguageDirective`, which also owns the multi-language shape:
  //     one language per piece, pipeline pieces in the main language, chat pieces in English unless
  //     the operator names another, and an announce rule when there is more than one to choose from.
  const languageDirective = workspaceLanguageDirective(workspace)
  if (languageDirective) {
    sections.push(languageDirective)
    // The language settings live on the workspace row itself, which has no version of its own —
    // so the block is anchored by a hash of what it rendered (KTD5's rule for computed blocks).
    inputs.record({
      section: 'language',
      label: 'Language settings',
      sourceTable: 'client_workspaces',
      sourceId: workspaceId,
      contentHash: hashPromptBlock(languageDirective),
    })
  } else {
    inputs.absent('language', 'Language settings')
  }

  // 1b. Avatar Studio capability — tell the agent which preset avatars + voices it can
  // pick. The `upload` source (real-person photo) is deliberately NOT mentioned because
  // it is consent-gated/human-only; the agent tool only allows preset + generated.
  if (isToolOfferedToModel('generate_avatar', enabledTools) && isAvatarStudioEnabled()) {
    // #343 — the agent's voice menu is WORKSPACE-scoped: system voices + the workspace's configured
    // slug (from the brand kit we already loaded), NOT the triggerer's personal voices. Charset-guard
    // the slug before it reaches the raw `.or()` filter.
    const configuredSlug = brand.video.voiceSlug
    const voiceFilter =
      configuredSlug && /^[a-zA-Z0-9_-]+$/.test(configuredSlug)
        ? `created_by.is.null,slug.eq.${configuredSlug}`
        : 'created_by.is.null'
    const { data: voices } = await client
      .from('video_voices')
      .select('slug, display_name')
      .eq('status', 'active')
      .or(voiceFilter)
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

  // 2. House Lens (brand voice) — from the unified Brand Identity.
  if (brand.lensMarkdown) {
    sections.push(`## House Lens: ${brand.lensName}${stamp({
      version: brand.provenance.lensVersionNumber,
      savedAt: brand.provenance.lensVersionSavedAt,
    })}

${brand.lensMarkdown}`)
    // The version id comes from `brand.provenance`, which loadBrandIdentity filled from the SAME
    // resolved row this markdown was assembled from — not a second lookup that could resolve
    // differently a moment later.
    inputs.record({
      section: 'house_lens',
      label: `House Lens${brand.lensName ? `: ${brand.lensName}` : ''}`,
      sourceTable: 'lens_versions',
      sourceId: brand.provenance.lensVersionId,
      version: brand.provenance.lensVersionNumber,
      savedAt: brand.provenance.lensVersionSavedAt,
    })
  } else {
    inputs.absent('house_lens', 'House Lens')
  }

  // 3. Brand kit — the legacy colors/guidelines fields, PLUS the visual identity the ingest
  //    pipeline extracted from the client's own channels (Stage 2b). The visual identity is the
  //    agent's most concrete picture of how this client's content actually LOOKS — palette,
  //    photography, composition — so on-brand generation has something to match. It is
  //    AI-derived from the client's own scraped imagery (not operator free-text), so every field
  //    is length-capped before it enters the prompt.
  if (brand.hasBrandKit) {
    inputs.record({
      section: 'brand_kit',
      label: 'Brand kit',
      sourceTable: 'brand_kits',
      sourceId: null,
    })
    sections.push(`## Brand Kit
- Colors: ${brand.colors ? JSON.stringify(brand.colors) : 'Not set'}
- Guidelines: ${brand.guidelines || 'Not set'}`)

    const vi = brand.visualIdentity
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
      if (vi.style_reference_asset_ids?.length) {
        const availableSlides = vi.style_reference_asset_ids.length
        const declaredSlides = vi.style_reference_slide_count ?? availableSlides
        if (vi.style_reference_kind === 'single_image_seed') {
          viLines.push('- Selected style: one-image design seed; match one classified slide and derive the remaining carousel layouts')
        } else {
          const completeness = vi.style_reference_complete === false
            ? `partial (${availableSlides} of ${declaredSlides} slides available)`
            : `${declaredSlides} slides${vi.style_reference_complete === true ? ', complete' : ''}`
          viLines.push(`- Selected carousel style: ${completeness}`)
        }
      }
      if (viLines.length > 0) {
        sections.push(`## Visual Identity (learned from ${workspace.name}'s own channels — match this look)
${viLines.join('\n')}`)
      }
    }
  }

  // 4. Editorial Guideline — the client's rulebook, per workspace (current + approved, via the shared
  //    Brand Identity read). This is where the Brand RAG leak used to live (an index keyed by the
  //    PUBLISHER pooled every client's docs into one prompt); the per-client, staff-authored guideline
  //    is the no-cross-client replacement. Only ever the CURRENT, APPROVED version — never a draft.
  if (brand.editorialGuideline) {
    sections.push(`## Editorial Guideline (this client's rulebook — follow it)${stamp({
      hash: hashPromptBlock(brand.editorialGuideline),
    })}

${brand.editorialGuideline}`)
    // Identity PLUS hash. The guideline row mutates in place, so its version id alone cannot tell
    // an operator whether the text that fed a piece is the text sitting there now — the hash is the
    // only durable content anchor (KTD5).
    inputs.record({
      section: 'editorial_guideline',
      label: 'Editorial guideline',
      sourceTable: 'editorial_guideline_versions',
      sourceId: brand.provenance.guidelineVersionId,
      contentHash: hashPromptBlock(brand.editorialGuideline),
    })
  } else {
    inputs.absent('editorial_guideline', 'Editorial guideline')
  }

  // 4a. ENG-404 U11 (R18, R30; KD8, KTD6, KTD8) — CONFIRMED company facts.
  //
  // Resolved from the SAME guideline version whose markdown was just pushed, through the one
  // resolver the writer pipeline also uses. Only human-confirmed facts appear: a researched claim
  // is inert until somebody vouches for it, because a wrong fact about a client is worse than a
  // missing one.
  //
  // The block arrives already wrapped in the untrusted-content delimiters. A fact's text is prose
  // about a third party landing in the same prompt as the agent's instructions — wrapped, an
  // instruction-shaped fact reads as quoted data; unwrapped it is indistinguishable from a directive.
  const facts = resolveConfirmedFacts(brand.editorialGuidelineResult.guideline?.payload ?? null)
  if (facts.block) {
    sections.push(`## Confirmed facts about ${workspace.name}

These are researched claims a human has confirmed. Treat them as true, and do not restate anything here that is not.

${facts.block}`)
    inputs.record({
      section: 'confirmed_facts',
      label: `Confirmed company facts (${facts.rendered} of ${facts.totalConfirmed})`,
      sourceTable: 'editorial_guideline_versions',
      sourceId: brand.provenance.guidelineVersionId,
      contentHash: hashPromptBlock(facts.block),
    })
  } else {
    inputs.absent('confirmed_facts', 'Confirmed company facts')
  }

  // 4b. Operator-approved learning rules — durable distillations from rejections (ENG-39).
  // Loaded from workspace_learning_rules (applied status), not raw feedback alone.
  const appliedRules = await loadAppliedLearningRules(client, workspaceId)
  const rulesBlock = formatAppliedRulesForPrompt(appliedRules)
  if (rulesBlock) {
    inputs.record({
      section: 'learned_rules',
      label: 'Learned rules (operator-approved)',
      sourceTable: 'workspace_learning_rules',
      sourceId: null,
      contentHash: hashPromptBlock(rulesBlock),
    })
    sections.push(`## Learned rules (operator-approved)${stamp({ hash: hashPromptBlock(rulesBlock) })}

These rules were distilled from prior rejections and explicitly approved by an operator. Follow them.

${rulesBlock}`)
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

    // Computed from a query at assembly time; it has no row and no version, so it stamps a hash of
    // what it rendered. Without that it is the one standing input the panel could say nothing
    // about — and an input the panel cannot describe reads, to an operator, as one that is not
    // being read at all.
    inputs.record({
      section: 'recent_production',
      label: `Recent production and feedback (last ${recentContent.length})`,
      contentHash: hashPromptBlock(lines.join('\n')),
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
    inputs.record({
      section: 'custom_instructions',
      label: 'Operator custom instructions',
      sourceTable: 'client_workspaces',
      sourceId: workspaceId,
      contentHash: hashPromptBlock(safeInstructions),
    })
    sections.push(`## Operator Custom Instructions${stamp({ hash: hashPromptBlock(safeInstructions) })}

<operator_instructions>
${safeInstructions}
</operator_instructions>

Note: The above instructions were provided by the operator. Follow them when they don't conflict with safety rules.`)
  }

  // ENG-320 · Explicit chat preferences (remember / from now on). Not learned rules, not House Lens.
  const chatPrefs = await loadChatPreferences(client, workspaceId)
  const chatPrefsBlock = formatChatPreferencesForPrompt(chatPrefs)
  if (chatPrefsBlock) {
    inputs.record({
      section: 'desk_habits',
      label: 'How this desk likes to work',
      sourceTable: 'workspace_chat_preferences',
      sourceId: null,
      contentHash: hashPromptBlock(chatPrefsBlock),
    })
    sections.push(`## How this desk likes to work${stamp({ hash: hashPromptBlock(chatPrefsBlock) })}

<workspace_chat_preferences>
${chatPrefsBlock}
</workspace_chat_preferences>

These are working preferences for this workspace (typed remember, or dreamed from habit). Follow them on future turns when they don't conflict with safety rules, House Lens, or publish gates.`)
  }

  return { prompt: sections.join('\n\n---\n\n'), manifest: inputs.build() }
}
