/**
 * Staff post_it: preview, one confirm, status, and skip.
 * Caps and wording live in post-it-policy.ts. This file decides when a publish runs.
 */

import { withReply } from '@/lib/mcp/tool-result'
import type { SupabaseClient } from '@supabase/supabase-js'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { noteResult, NO_WORKSPACE_YET, STAFF_NO_WORKSPACE, workspaceForToolCall, type PickAccountWorkspace } from '@/lib/mcp/account-workspaces'
import { LINK_SERVER_ERROR } from '@/lib/mcp/b2c-media-links'
import { channelState } from '@/components/workspace/client-view/channel-state'
import type { PostItCard } from '@/lib/mcp/post-it-ui'
import {
  approvalBindFailure,
  capRefusal,
  dedupeCarouselSlides,
  mediaPreviewLines,
  postItContentVersion,
  postItDailyCap,
  postItFailed,
  postItHandle,
  postItOutcomeLine,
  postItPreviewText,
  postItScoreNote,
  POST_IT_APPROVAL_TTL_MS,
  textHostPreviewFailure,
  POST_IT_CAPTION_NEEDED,
  POST_IT_MEDIA_GONE,
  POST_IT_INSTAGRAM_ONLY,
  POST_IT_MIN_GAP_MS,
  POST_IT_NOT_CONFIRMED,
  POST_IT_REPLACED,
  POST_IT_SCORE_UNCHECKED,
  type PostItAttemptStatus,
  type PostItKind,
  type PostItSettle,
} from '@/lib/mcp/post-it-policy'
import {
  assertToolAllowed,
  MCP_POST_IT_TOOL_NAMES,
  mcpToolActorForPublisher,
  McpToolAccessError,
  type McpToolActor,
} from '@/lib/mcp/tool-access'
import { resolveWorkspaceActor } from '@/lib/workspace/resolve-workspace-actor'
import { AI_PERSON_LIKENESS_CODE, PERSON_CHECK_SHOWS } from '@/lib/content/no-photo-picture-subject'
import { NAMED_PERSON_PAGE_PORTRAIT, NAMED_PERSON_PORTRAIT, PERSON_NAMED_BY_SHORT_NAME } from '@/lib/content/carousel-subject-requirement'
import {
  captionArgument,
  captionPlaceholderRefusal,
  captionRuleWarnings,
  instagramCaptionRefusal,
  NO_CAPTION_RULES,
  POST_IT_AI_LABEL_LINE,
  POST_IT_CAPTION_CHANGED,
  POST_IT_CAPTION_SAVED,
  POST_IT_CAPTION_UNSUPPORTED,
  type CaptionRules,
} from '@/lib/mcp/post-it-caption'

export type PostItToolName = (typeof MCP_POST_IT_TOOL_NAMES)[number]

export type ReadyPost = {
  id: string
  kind: PostItKind
  brandName: string
  caption: string
  mediaUrls: string[]
  mediaKind: 'image' | 'video'
  aiScore: number | null
  createdAt: string
  version: string
  /** Render rows bound into `version`. Empty when this output has none. */
  renderKey?: string
  /** ENG-2213 — a Mission Control piece that mirrors an ad: it posts with that ad's caption. */
  captionFromAd?: true
  /**
   * True when the selected render saved a 4:5 canvas. Absent when the size is unknown,
   * which keeps the crop note (a stored 3:4 draft still shows it).
   */
  picturesAlreadyFeedFrame?: boolean
  /** ENG-2231 — a slide shows an AI-made image of a real person (no real photo of them was found). */
  personLikeness?: true
  /** ENG-2385 — a slide shows a portrait where its words mention an event. */
  personPortrait?: true
  /** ENG-2402 — a slide's photo was found under a shorter form of the person's name (`person_named_by_short_name`). */
  personShortName?: true
  /** ENG-2444 — a slide's portrait was found by its page's caption, not confirmed from the photo (`named_person_page_portrait`). */
  personPagePortrait?: true
  /** ENG-2466 — an ad video's stored check: which checks failed, or passed with a warning. */
  aiCheckNote?: string
  /** ENG-2509 — words on the cover or a slide measured hard to read against the picture behind them. */
  wordsHardToRead?: true
}

/** ENG-2466 — the warning under the AI score: an ad's own check line, else the low-score note. */
export function postScoreNote(post: Pick<ReadyPost, 'aiScore' | 'aiCheckNote'>): string | null {
  return post.aiCheckNote ?? postItScoreNote(post.aiScore)
}

/** ENG-2231 — said on the preview of a post whose slide shows an AI likeness of a real person. */
export const POST_IT_PERSON_LIKENESS_LINE = 'One slide shows an AI-made image of a real person, because no real photo of them was found. Check it really looks like them before you say yes.'

/** ENG-2385 — said on the preview of a post whose slide shows a portrait where its words mention an event. */
export const POST_IT_PERSON_PORTRAIT_LINE = 'The photo on one slide is a portrait, not a photo of the event. Check it really is them, and that it suits the slide, before you say yes.'
export const POST_IT_PERSON_SHORT_NAME_LINE = 'The photo on one slide was found under a shorter form of the person\'s name. Check it really is them before you say yes.'
/** ENG-2444 — said on the preview of a post whose slide shows a portrait only its own page names. */
export const POST_IT_PERSON_PAGE_PORTRAIT_LINE = 'The photo on one slide is a portrait found by its page\'s caption, not confirmed from the photo itself. Check it really is them before you say yes.'

/** ENG-2509 — said on the preview of a post whose words were measured hard to read against their picture. */
export const POST_IT_WORDS_HARD_TO_READ_LINE = 'Some words on this post are hard to read against the picture behind them. Look at the slides before you say yes.'

/**
 * ENG-2414 — an API key never posts a piece held for a person check (every `PERSON_CHECK_CODES` code), the
 * same rule and words as publishContentOutputHeadless's `machineActor` refusal. Null when nothing is held.
 */
export function apiKeyPersonCheckRefusal(post: ReadyPost): string | null {
  const code = post.personLikeness ? AI_PERSON_LIKENESS_CODE
    : post.personPortrait ? NAMED_PERSON_PORTRAIT
      : post.personShortName ? PERSON_NAMED_BY_SHORT_NAME
        : post.personPagePortrait ? NAMED_PERSON_PAGE_PORTRAIT : null
  if (!code) return null
  return `This post shows ${PERSON_CHECK_SHOWS[code]}. A person must check it and post it from A47. Nothing was posted.`
}

export type ChannelAccount = {
  platform: string
  handle: string | null
  connected: boolean
  accountId: string | null
}

export type DayStats = { count: number; lastAt: string | null }

/**
 * The claim is the only place a confirm may pass the cap. The count and the
 * write happen together, under one lock, so two confirms cannot both publish.
 */
export type ClaimResult =
  | { outcome: 'claimed'; record: ApprovalRecord; postedToday: number }
  | { outcome: 'consumed'; record: ApprovalRecord }
  | { outcome: 'capped'; count: number; cap: number }
  | { outcome: 'gap'; lastAt: string }
  | { outcome: 'voided' }
  | { outcome: 'lost' }

export type ApprovalRecord = {
  id: string
  publisherId: string
  workspaceId: string
  targetKind: PostItKind
  targetId: string
  contentVersion: string
  accountId: string
  handle: string
  expiresAt: string
  /** When this preview was saved. Text confirms require it to be under 10 minutes old. */
  createdAt: string
  consumedAt: string | null
  attemptStatus: PostItAttemptStatus | null
  resultText: string | null
  liveUrl: string | null
}

export type ReadyQueue = {
  posts: ReadyPost[]
  /** First line of list_ready_posts. Counts live in post-it-policy.ts. */
  line: string
}

export type PreparedMedia =
  | { ok: true; displayUrls: string[]; canonicalUrls: string[]; notes: string[] }
  | { ok: false; message: string }

/** `notSaved` is the sentence to show when the caption was not saved for that named reason. */
export type CaptionSave = 'saved' | 'unsupported' | 'changed' | { notSaved: string }

export type PostItStore = {
  channels(workspaceId: string): Promise<ChannelAccount[]>
  readyPosts(workspaceId: string): Promise<ReadyQueue>
  loadPost(workspaceId: string, postId: string): Promise<ReadyPost | null>
  /** The post for a status card, including one that already left the ready queue. */
  recallPost(record: Pick<ApprovalRecord, 'workspaceId' | 'targetKind' | 'targetId'>): Promise<ReadyPost | null>
  dayStats(workspaceId: string, accountId: string, now: Date): Promise<DayStats>
  instagram(workspaceId: string): Promise<{ accountId: string; handle: string } | 'missing' | 'many'>
  createApproval(input: {
    publisherId: string
    workspaceId: string
    post: ReadyPost
    accountId: string
    handle: string
    expiresAt: string
  }): Promise<ApprovalRecord>
  readApproval(id: string): Promise<ApprovalRecord | null>
  /**
   * Milliseconds since this preview was saved, from the database clock.
   * Null when the row is missing. Text confirms use this instead of the app clock.
   */
  textPreviewAgeMs(id: string): Promise<number | null>
  /** Newest preview that was not replaced, for a text host that only has the post id. */
  latestUnvoidedApproval(input: {
    publisherId: string
    workspaceId: string
    targetKind: PostItKind
    targetId: string
    contentVersion: string
    accountId: string
  }): Promise<ApprovalRecord | null>
  claimApproval(id: string, expected: {
    publisherId: string
    workspaceId: string
    targetKind: PostItKind
    targetId: string
    contentVersion: string
    accountId: string
    now: number
  }, limits: { cap: number; gapMs: number }): Promise<ClaimResult>
  /**
   * Undo a claim that never reached the vendor. Only the row still marked
   * not_confirmed, with a consumed_at and no live link, is cleared.
   */
  releaseApproval(id: string, text: string): Promise<boolean>
  saveOutcome(id: string, settled: PostItSettle, text: string): Promise<ApprovalRecord>
  latestForPost(workspaceId: string, postId: string, publisherId: string): Promise<ApprovalRecord | null>
  refresh(record: ApprovalRecord): Promise<ApprovalRecord>
  skip(input: {
    workspaceId: string
    post: ReadyPost
    reason: string
    publisherId: string
  }): Promise<void>
  /**
   * ENG-2213 — saves a caption from the chat on the post itself, so the Library and Mission
   * Control open with it too. 'unsupported' when this kind of post has nowhere to keep one; 'changed'
   * when the saved caption is no longer the one `post` was read with (nothing saved).
   */
  saveCaption?(workspaceId: string, post: ReadyPost, caption: string, actorUserId: string): Promise<CaptionSave>
  /** ENG-2213 — the brand's caption rules, for warnings. */
  captionRules?(workspaceId: string): Promise<CaptionRules>
}

export type PostItPublisher = {
  publish(input: {
    service: SupabaseClient | null
    post: ReadyPost
    workspaceId: string
    actorUserId: string
    accountId: string
    /** ENG-2414 — the call came with an API key: no person is in front of the post. */
    machineActor: boolean
  }): Promise<PostItSettle>
}

export type PostItToolResult = {
  isError?: true
  content: Array<{ type: 'text'; text: string }>
  structuredContent?: PostItCard & { reply?: string }
  _meta?: Record<string, unknown>
}

/**
 * `viaApiKey` (ENG-2414): set from the server's own sign-in record, never from the request. Only a person
 * signed in through OAuth (the A47 connector in Claude) is false; an API key, or anything unknown, is true.
 */
type Actor = { publisherId: string; canSpend: boolean; viaApiKey?: boolean }

export type PostItDeps = {
  toolActor?: McpToolActor
  serviceClient?: SupabaseClient
  origin?: string
  pickWorkspace?: PickAccountWorkspace
  canUseWorkspace?: (workspaceId: string, publisherId: string, service: SupabaseClient) => Promise<boolean>
  store?: PostItStore
  publisher?: PostItPublisher
  now?: () => Date
  dailyCap?: number
  /** Opens every file before a preview or a confirm. Tests pass a stub. Production copies provider videos first. */
  prepareMedia?: (post: ReadyPost, ctx: { service: SupabaseClient | null; now: number }) => Promise<PreparedMedia>
}

const SETUP_MESSAGE = 'Posting approvals are not set up on this server yet.'

export class PostItSetupError extends Error {
  constructor() {
    super(SETUP_MESSAGE)
    this.name = 'PostItSetupError'
  }
}

function textResult(text: string, isError = false): PostItToolResult {
  return isError
    ? { isError: true, content: [{ type: 'text', text }] }
    : { content: [{ type: 'text', text }] }
}

function cardResult(text: string, card: PostItCard, isError = false): PostItToolResult {
  return {
    ...(isError ? { isError: true as const } : {}),
    content: [{ type: 'text', text }],
    // ENG-2196: the text (what to show, how to confirm) rides along for hosts that show only this copy.
    // The approval id stays where it was: on the card and _meta, never added to the text.
    structuredContent: withReply(card, text),
    _meta: { 'a47/post': card },
  }
}

async function defaultCanUse(workspaceId: string, publisherId: string, service: SupabaseClient): Promise<boolean> {
  const actor = await resolveWorkspaceActor(workspaceId, publisherId, service)
  return actor.ok && (actor.via === 'owner' || actor.via === 'staff')
}

function platformRefusal(raw: unknown): string | null {
  if (raw == null || raw === '') return null
  if (typeof raw !== 'string') return POST_IT_INSTAGRAM_ONLY
  if (raw.trim().toLowerCase() === 'instagram') return null
  return POST_IT_INSTAGRAM_ONLY
}

export async function runPostItTool(
  name: PostItToolName,
  args: Record<string, unknown>,
  actor: Actor | null,
  deps: PostItDeps = {},
): Promise<PostItToolResult> {
  if (!actor) return textResult(LINK_SERVER_ERROR, true)
  try {
    const toolActor = deps.toolActor ?? await mcpToolActorForPublisher(actor.publisherId, deps.serviceClient)
    assertToolAllowed(name, toolActor)
    deps = { ...deps, toolActor }
  } catch (error) {
    if (error instanceof McpToolAccessError) return textResult(error.message, true)
    throw error
  }
  if (!deps.store) return textResult(LINK_SERVER_ERROR, true)
  const refused = platformRefusal(args.platform)
  if (refused) return textResult(refused)
  try {
    switch (name) {
      case 'list_channels':
        return await listChannels(args, actor, deps)
      case 'list_ready_posts':
        return await listReady(args, actor, deps)
      case 'post_it':
        return await postIt(args, actor, deps)
      case 'get_post_status':
        return await postStatus(args, actor, deps)
      case 'skip_post':
        return await skipPost(args, actor, deps)
      default: {
        const _exhaustive: never = name
        return _exhaustive
      }
    }
  } catch (error) {
    if (error instanceof PostItSetupError) return textResult(error.message, true)
    console.error('[api/mcp] post_it failed', name, error instanceof Error ? error.message : 'unknown')
    return textResult(LINK_SERVER_ERROR, true)
  }
}

async function workspaceOf(
  args: Record<string, unknown>,
  actor: Actor,
  deps: PostItDeps,
): Promise<{ ok: true; workspaceId: string; line: string | null; service: SupabaseClient | null } | { ok: false; result: PostItToolResult }> {
  const chosen = await workspaceForToolCall({
    raw: args.workspace_id,
    userId: actor.publisherId,
    client: deps.serviceClient,
    origin: deps.origin,
    pickWorkspace: deps.pickWorkspace,
  })
  if (!chosen.ok) {
    const message = chosen.message === NO_WORKSPACE_YET && deps.toolActor?.role === 'staff'
      ? STAFF_NO_WORKSPACE
      : chosen.message
    return { ok: false, result: textResult(message, chosen.isError) }
  }
  const service = chosen.client ?? deps.serviceClient ?? null
  if (service) {
    const canUse = deps.canUseWorkspace ?? defaultCanUse
    const allowed = await canUse(chosen.workspaceId, actor.publisherId, service)
    if (!allowed) return { ok: false, result: textResult('Workspace not found or access denied.', true) }
  }
  return { ok: true, workspaceId: chosen.workspaceId, line: chosen.line, service }
}

async function listChannels(
  args: Record<string, unknown>,
  actor: Actor,
  deps: PostItDeps,
): Promise<PostItToolResult> {
  const workspace = await workspaceOf(args, actor, deps)
  if (!workspace.ok) return workspace.result
  const rows = await deps.store!.channels(workspace.workspaceId)
  if (rows.length === 0) {
    return noteResult(textResult('No social accounts are connected for this brand.'), workspace.line)
  }
  const lines = rows.map((row) => {
    const health = channelState({
      platform: row.platform,
      connected: row.connected,
      connected_at: null,
      platform_username: row.handle,
    })
    const healthLabel = health === 'connected' ? 'connected' : health === 'needs_reconnect' ? 'needs a reconnect' : 'off'
    const handle = row.handle ? postItHandle(row.handle) : 'no handle'
    return `${row.platform} · ${handle} · ${healthLabel}`
  })
  return noteResult(textResult(lines.join('\n')), workspace.line)
}

async function listReady(
  args: Record<string, unknown>,
  actor: Actor,
  deps: PostItDeps,
): Promise<PostItToolResult> {
  const workspace = await workspaceOf(args, actor, deps)
  if (!workspace.ok) return workspace.result
  const queue = await deps.store!.readyPosts(workspace.workspaceId)
  if (queue.posts.length === 0 && !queue.line.includes('hidden')) {
    return noteResult(textResult('No drafts are waiting. Nothing was posted.'), workspace.line)
  }
  const lines = queue.posts.map((post, index) => {
    const score = post.aiScore == null ? POST_IT_SCORE_UNCHECKED : `AI score: ${Math.round(post.aiScore)}`
    const slides = dedupeCarouselSlides(post.mediaUrls)
    const media = mediaPreviewLines(slides.urls, slides.notes, post.mediaKind).join('\n')
    const held = actor.viaApiKey === true ? apiKeyPersonCheckRefusal(post) : null
    return [
      `${index + 1}. ${post.brandName}`,
      `post_id: ${post.id}`,
      post.caption.trim() || POST_IT_CAPTION_NEEDED,
      media,
      score,
      ...(post.aiCheckNote ? [post.aiCheckNote] : []),
      ...(held ? [held] : []),
      `Created: ${post.createdAt}`,
    ].join('\n')
  })
  const body = [
    queue.line,
    ...(lines.length > 0 ? ['', lines.join('\n\n'), ''] : ['']),
    'Call post_it with a post_id to preview it. Nothing is posted until you confirm.',
  ].join('\n')
  return noteResult(textResult(body), workspace.line)
}

async function postIt(
  args: Record<string, unknown>,
  actor: Actor,
  deps: PostItDeps,
): Promise<PostItToolResult> {
  const confirm = args.confirm === true
  if (!confirm) return preview(args, actor, deps)
  return confirmPost(args, actor, deps)
}

async function preview(
  args: Record<string, unknown>,
  actor: Actor,
  deps: PostItDeps,
): Promise<PostItToolResult> {
  const postId = z.uuid().safeParse(args.post_id)
  if (!postId.success) return textResult('Pass the post_id of a draft that is waiting.')
  const workspace = await workspaceOf(args, actor, deps)
  if (!workspace.ok) return workspace.result
  const store = deps.store!
  const found = await store.loadPost(workspace.workspaceId, postId.data)
  if (!found) return noteResult(textResult('That post is not waiting.'), workspace.line)
  // ENG-2414 — no preview, so no approval an API key could confirm.
  const held = actor.viaApiKey === true ? apiKeyPersonCheckRefusal(found) : null
  if (held) return noteResult(textResult(held), workspace.line)
  const instagram = await store.instagram(workspace.workspaceId)
  if (instagram === 'missing') {
    return noteResult(textResult('Connect Instagram on this brand first. Nothing was posted.'), workspace.line)
  }
  if (instagram === 'many') {
    return noteResult(textResult('This brand has more than one Instagram account. Leave one connected, then ask again.'), workspace.line)
  }
  const given = captionArgument(args.caption)
  if (!given && !found.caption.trim()) {
    return noteResult(textResult(POST_IT_CAPTION_NEEDED), workspace.line)
  }
  const now = (deps.now ?? (() => new Date()))()
  // Media first: a caption is saved only on a post that can be posted now.
  const opened = await openMedia(found, deps, workspace.service, now.getTime())
  if (!opened.ok) return noteResult(textResult(opened.message), workspace.line)
  const captioned = given
    ? await withGivenCaption(store, workspace.workspaceId, found, given, actor.publisherId)
    : { ok: true as const, post: found, saved: false }
  if (!captioned.ok) return noteResult(textResult(captioned.message), workspace.line)
  const post = captioned.post
  if (!post.caption.trim()) {
    return noteResult(textResult(POST_IT_CAPTION_NEEDED), workspace.line)
  }
  const tooLong = instagramCaptionRefusal(post.caption) ?? captionPlaceholderRefusal(post.caption)
  if (tooLong) return noteResult(textResult(tooLong), workspace.line)
  const warnings = captionRuleWarnings(post.caption, await captionRulesFor(store, workspace.workspaceId))
  const ready = withCanonical(post, opened.canonicalUrls)
  const cap = deps.dailyCap ?? postItDailyCap()
  const stats = await store.dayStats(workspace.workspaceId, instagram.accountId, now)
  const approval = await store.createApproval({
    publisherId: actor.publisherId,
    workspaceId: workspace.workspaceId,
    post: ready,
    accountId: instagram.accountId,
    handle: instagram.handle,
    expiresAt: new Date(now.getTime() + POST_IT_APPROVAL_TTL_MS).toISOString(),
  })
  if (approval.contentVersion !== ready.version) {
    return textResult(LINK_SERVER_ERROR, true)
  }
  const copy = postItPreviewText({
    brandName: ready.brandName,
    handle: instagram.handle,
    caption: ready.caption,
    mediaUrls: opened.displayUrls,
    mediaNotes: opened.notes,
    mediaKind: post.mediaKind,
    picturesAlreadyFeedFrame: post.picturesAlreadyFeedFrame === true,
    aiScore: ready.aiScore,
    scoreNote: postScoreNote(ready),
    postedToday: stats.count,
    dailyCap: cap,
  })
  const extra = [
    ...(post.personLikeness ? ['', POST_IT_PERSON_LIKENESS_LINE] : []),
    ...(post.personPortrait ? ['', POST_IT_PERSON_PORTRAIT_LINE] : []),
    ...(post.personShortName ? ['', POST_IT_PERSON_SHORT_NAME_LINE] : []),
    ...(post.personPagePortrait ? ['', POST_IT_PERSON_PAGE_PORTRAIT_LINE] : []),
    ...(post.wordsHardToRead ? ['', POST_IT_WORDS_HARD_TO_READ_LINE] : []),
    ...(captioned.saved ? ['', POST_IT_CAPTION_SAVED] : []),
    ...(warnings.length > 0 ? ['', 'Brand rules (a warning, not a block):', ...warnings.map((line) => `- ${line}`)] : []),
    '',
    POST_IT_AI_LABEL_LINE,
  ].join('\n')
  const card: PostItCard = {
    mode: 'preview',
    brandName: ready.brandName,
    handle: postItHandle(instagram.handle),
    caption: ready.caption,
    mediaUrls: opened.displayUrls,
    mediaKind: post.mediaKind,
    aiScore: post.aiScore,
    scoreNote: postScoreNote(post),
    postedToday: stats.count,
    dailyCap: cap,
    approvalId: approval.id,
    postId: post.id,
    workspaceId: workspace.workspaceId,
    resultText: null,
  }
  return noteResult(cardResult(`${copy}\n${extra}`, card), workspace.line)
}

/**
 * ENG-2213 — a caption from the chat. Saved on the post when it differs, then the post is read
 * again, so the preview, its approval and the confirm all use the saved words.
 */
async function withGivenCaption(
  store: PostItStore,
  workspaceId: string,
  post: ReadyPost,
  caption: string,
  actorUserId: string,
): Promise<{ ok: true; post: ReadyPost; saved: boolean } | { ok: false; message: string }> {
  const refused = instagramCaptionRefusal(caption) ?? captionPlaceholderRefusal(caption)
  if (refused) return { ok: false, message: refused }
  if (caption === post.caption.trim()) return { ok: true, post, saved: false }
  if (!store.saveCaption) return { ok: false, message: POST_IT_CAPTION_UNSUPPORTED }
  const saved = await store.saveCaption(workspaceId, post, caption, actorUserId)
  if (saved === 'unsupported') return { ok: false, message: POST_IT_CAPTION_UNSUPPORTED }
  if (saved === 'changed') return { ok: false, message: POST_IT_CAPTION_CHANGED }
  if (saved !== 'saved') return { ok: false, message: saved.notSaved }
  const fresh = await store.loadPost(workspaceId, post.id)
  if (!fresh) return { ok: false, message: 'That post is not waiting.' }
  // A regulated client's required disclaimer may follow the given words (ENG-2325).
  if (!fresh.caption.trim().startsWith(caption)) return { ok: false, message: 'The caption could not be saved. Ask again. Nothing was posted.' }
  return { ok: true, post: fresh, saved: true }
}

async function captionRulesFor(store: PostItStore, workspaceId: string): Promise<CaptionRules> {
  if (!store.captionRules) return NO_CAPTION_RULES
  try {
    return await store.captionRules(workspaceId)
  } catch (error) {
    console.error('[api/mcp] post_it caption rules read failed', error instanceof Error ? error.message : 'unknown')
    return NO_CAPTION_RULES
  }
}

async function confirmPost(
  args: Record<string, unknown>,
  actor: Actor,
  deps: PostItDeps,
): Promise<PostItToolResult> {
  const approvalId = z.uuid().safeParse(args.approval_id)
  const postId = z.uuid().safeParse(args.post_id)
  if (!approvalId.success && !postId.success) {
    return textResult(postItFailed('Ask for a preview first. Nothing was posted.'))
  }
  const workspace = await workspaceOf(args, actor, deps)
  if (!workspace.ok) return workspace.result
  const store = deps.store!
  const publisher = deps.publisher
  if (!publisher) return textResult(LINK_SERVER_ERROR, true)
  const now = (deps.now ?? (() => new Date()))()
  const resolved = approvalId.success
    ? await readOwnedApproval(store, approvalId.data, actor.publisherId)
    : await openApprovalForPost(store, workspace.workspaceId, postId.success ? postId.data : '', actor.publisherId)
  if (!resolved.ok) return resolved.result
  const existing = resolved.record
  if (existing.workspaceId !== workspace.workspaceId) {
    return textResult(postItFailed('This preview is for a different brand.'))
  }
  if (postId.success && postId.data !== existing.targetId) {
    return textResult(postItFailed('This preview is for a different post.'))
  }
  if (existing.attemptStatus === 'voided') return textResult(POST_IT_REPLACED)
  if (existing.consumedAt) {
    const fresh = await store.refresh(existing)
    return outcomeResult(fresh, workspace.line, deps)
  }
  const post = await store.loadPost(workspace.workspaceId, existing.targetId)
  if (!post) return textResult(postItFailed('That post is not waiting.'))
  // ENG-2414 — before the claim, so a refused key uses none of today's cap. The publisher refuses it too.
  const held = actor.viaApiKey === true ? apiKeyPersonCheckRefusal(post) : null
  if (held) return textResult(postItFailed(held))
  const instagram = await store.instagram(workspace.workspaceId)
  if (instagram === 'missing') return textResult(postItFailed('Instagram is not connected.'))
  if (instagram === 'many') return textResult(postItFailed('This brand has more than one Instagram account.'))
  const expected = {
    publisherId: actor.publisherId,
    workspaceId: workspace.workspaceId,
    targetKind: post.kind,
    targetId: post.id,
    contentVersion: post.version,
    accountId: instagram.accountId,
    now: now.getTime(),
  }
  const bind = approvalBindFailure({ ...existing, ...expected, expiresAt: existing.expiresAt, contentVersion: existing.contentVersion, accountId: existing.accountId, targetKind: existing.targetKind, targetId: existing.targetId }, {
    ...expected,
    contentVersion: post.version,
    accountId: instagram.accountId,
  })
  if (!approvalId.success) {
    const stale = textHostPreviewFailure(await store.textPreviewAgeMs(existing.id))
    if (stale) return textResult(postItFailed(stale))
  }
  if (bind) return textResult(postItFailed(bind))
  if (post.version !== postItContentVersion(post)) return textResult(LINK_SERVER_ERROR, true)
  if (!post.caption.trim()) return textResult(postItFailed(POST_IT_CAPTION_NEEDED))
  const tooLong = instagramCaptionRefusal(post.caption) ?? captionPlaceholderRefusal(post.caption)
  if (tooLong) return textResult(postItFailed(tooLong))
  const opened = await openMedia(post, deps, workspace.service, now.getTime())
  if (!opened.ok) return textResult(postItFailed(opened.message))
  const cap = deps.dailyCap ?? postItDailyCap()
  const claimed = await store.claimApproval(existing.id, expected, { cap, gapMs: POST_IT_MIN_GAP_MS })
  if (claimed.outcome === 'capped') {
    const reason = capRefusal({ count: claimed.count, lastAt: null, now: now.getTime(), cap: claimed.cap })
    return textResult(postItFailed(reason ?? 'This brand is at its cap for today.'))
  }
  if (claimed.outcome === 'gap') {
    const reason = capRefusal({ count: 0, lastAt: claimed.lastAt, now: now.getTime(), cap, gapMs: POST_IT_MIN_GAP_MS })
    return textResult(postItFailed(reason ?? 'Wait before posting this brand again.'))
  }
  if (claimed.outcome === 'consumed') {
    return outcomeResult(await store.refresh(claimed.record), workspace.line, deps)
  }
  if (claimed.outcome === 'voided') return textResult(POST_IT_REPLACED)
  if (claimed.outcome !== 'claimed') {
    const again = await store.readApproval(existing.id)
    if (again?.consumedAt) return outcomeResult(await store.refresh(again), workspace.line, deps)
    return textResult(postItFailed('Ask again before posting. Nothing was posted.'))
  }
  let settled: PostItSettle
  try {
    settled = await publisher.publish({
      service: workspace.service,
      post,
      workspaceId: workspace.workspaceId,
      actorUserId: actor.publisherId,
      accountId: instagram.accountId,
      machineActor: actor.viaApiKey === true,
    })
  } catch (error) {
    console.error('[api/mcp] post_it publish failed', error instanceof Error ? error.message : 'unknown')
    settled = { kind: 'not_confirmed' }
  }
  const text = postItOutcomeLine(settled)
  if (settled.kind === 'failed' && settled.releasesPreview) {
    const released = await store.releaseApproval(claimed.record.id, text)
    if (released) {
      const card = previewCard(post, instagram.handle, claimed.postedToday, cap, claimed.record.id, workspace.workspaceId, text)
      return noteResult(cardResult(text, card), workspace.line)
    }
  }
  const saved = await store.saveOutcome(claimed.record.id, settled, text)
  // The claim's count is from before this post. A failed confirm did not go out, so it does not count.
  const card = previewCard(post, instagram.handle, claimed.postedToday + (settled.kind === 'failed' ? 0 : 1), cap, saved.id, workspace.workspaceId, text)
  return noteResult(cardResult(text, card), workspace.line)
}

function previewCard(
  post: ReadyPost,
  handle: string,
  postedToday: number,
  dailyCap: number,
  approvalId: string,
  workspaceId: string,
  resultText: string,
): PostItCard {
  return {
    mode: 'result',
    brandName: post.brandName,
    handle: postItHandle(handle),
    caption: post.caption,
    mediaUrls: post.mediaUrls,
    mediaKind: post.mediaKind,
    aiScore: post.aiScore,
    scoreNote: postScoreNote(post),
    postedToday,
    dailyCap,
    approvalId,
    postId: post.id,
    workspaceId,
    resultText,
  }
}

/** ENG-2317: the brand, caption, and today's real count. A card that said "0 of 0" read as if nothing had gone out. */
async function outcomeResult(record: ApprovalRecord, line: string | null, deps: PostItDeps): Promise<PostItToolResult> {
  const text = record.resultText?.trim() || POST_IT_NOT_CONFIRMED
  const store = deps.store!
  const post = await store.recallPost(record)
  const stats = await store.dayStats(record.workspaceId, record.accountId, (deps.now ?? (() => new Date()))()).catch(() => null)
  const card: PostItCard = {
    mode: 'result',
    brandName: post?.brandName ?? '',
    handle: postItHandle(record.handle),
    caption: post?.caption ?? '',
    mediaUrls: post?.mediaUrls ?? [],
    mediaKind: post?.mediaKind ?? 'image',
    aiScore: post?.aiScore ?? null,
    scoreNote: post ? postScoreNote(post) : null,
    postedToday: stats?.count ?? 0,
    dailyCap: stats ? deps.dailyCap ?? postItDailyCap() : 0,
    approvalId: record.id,
    postId: record.targetId,
    workspaceId: record.workspaceId,
    resultText: text,
  }
  return noteResult(cardResult(text, card), line)
}

async function postStatus(
  args: Record<string, unknown>,
  actor: Actor,
  deps: PostItDeps,
): Promise<PostItToolResult> {
  const store = deps.store!
  const approvalId = z.uuid().safeParse(args.approval_id)
  const postId = z.uuid().safeParse(args.post_id)
  if (!approvalId.success && !postId.success) return textResult('Pass the approval_id from the preview.')
  if (approvalId.success) {
    const record = await store.readApproval(approvalId.data)
    if (!record || record.publisherId !== actor.publisherId) return textResult('That preview was not found.', true)
    const workspace = await workspaceOf({ ...args, workspace_id: args.workspace_id ?? record.workspaceId }, actor, deps)
    if (!workspace.ok) return workspace.result
    if (record.workspaceId !== workspace.workspaceId) return textResult('This preview is for a different brand.', true)
    if (record.attemptStatus === 'voided') {
      return noteResult(textResult(record.resultText?.trim() || POST_IT_REPLACED), workspace.line)
    }
    if (!record.consumedAt) return noteResult(textResult('Nothing has been posted yet.'), workspace.line)
    const fresh = await store.refresh(record)
    return outcomeResult(fresh, workspace.line, deps)
  }
  if (!postId.success) return textResult('Pass the approval_id from the preview.')
  const workspace = await workspaceOf(args, actor, deps)
  if (!workspace.ok) return workspace.result
  const record = await store.latestForPost(workspace.workspaceId, postId.data, actor.publisherId)
  if (!record) return noteResult(textResult('Nothing has been posted yet.'), workspace.line)
  if (!record.consumedAt) return noteResult(textResult('Nothing has been posted yet.'), workspace.line)
  return outcomeResult(await store.refresh(record), workspace.line, deps)
}

async function skipPost(
  args: Record<string, unknown>,
  actor: Actor,
  deps: PostItDeps,
): Promise<PostItToolResult> {
  const reason = typeof args.reason === 'string' ? args.reason.trim() : ''
  if (!reason) return textResult('A reason is required. Nothing was skipped.')
  if (reason.length > 500) return textResult('Keep the reason under 500 characters. Nothing was skipped.')
  const postId = z.uuid().safeParse(args.post_id)
  if (!postId.success) return textResult('Pass the post_id of the draft to skip.')
  const workspace = await workspaceOf(args, actor, deps)
  if (!workspace.ok) return workspace.result
  const post = await deps.store!.loadPost(workspace.workspaceId, postId.data)
  if (!post) return noteResult(textResult('That post is not waiting.'), workspace.line)
  await deps.store!.skip({
    workspaceId: workspace.workspaceId,
    post,
    reason,
    publisherId: actor.publisherId,
  })
  return noteResult(textResult(`Skipped. It is off the queue. Reason: ${reason}`), workspace.line)
}

export function newApprovalId(): string {
  return randomUUID()
}

function withCanonical(post: ReadyPost, canonicalUrls: string[]): ReadyPost {
  const same = canonicalUrls.length === post.mediaUrls.length
    && canonicalUrls.every((url, index) => url === post.mediaUrls[index])
  if (same) return post
  return {
    ...post,
    mediaUrls: canonicalUrls,
    version: postItContentVersion({
      kind: post.kind,
      id: post.id,
      caption: post.caption,
      mediaUrls: canonicalUrls,
      renderKey: post.renderKey,
    }),
  }
}

async function readOwnedApproval(
  store: PostItStore,
  approvalId: string,
  publisherId: string,
): Promise<{ ok: true; record: ApprovalRecord } | { ok: false; result: PostItToolResult }> {
  const record = await store.readApproval(approvalId)
  if (!record || record.publisherId !== publisherId) {
    return { ok: false, result: textResult(postItFailed('That preview was not found.')) }
  }
  return { ok: true, record }
}

async function openApprovalForPost(
  store: PostItStore,
  workspaceId: string,
  postId: string,
  publisherId: string,
): Promise<{ ok: true; record: ApprovalRecord } | { ok: false; result: PostItToolResult }> {
  const post = await store.loadPost(workspaceId, postId)
  if (!post) return { ok: false, result: textResult(postItFailed('That post is not waiting.')) }
  const instagram = await store.instagram(workspaceId)
  if (instagram === 'missing') return { ok: false, result: textResult(postItFailed('Instagram is not connected.')) }
  if (instagram === 'many') return { ok: false, result: textResult(postItFailed('This brand has more than one Instagram account.')) }
  const record = await store.latestUnvoidedApproval({
    publisherId,
    workspaceId,
    targetKind: post.kind,
    targetId: post.id,
    contentVersion: post.version,
    accountId: instagram.accountId,
  })
  if (!record) return { ok: false, result: textResult(postItFailed('Ask for a preview first. Nothing was posted.')) }
  return { ok: true, record }
}

async function openMedia(
  post: ReadyPost,
  deps: PostItDeps,
  service: SupabaseClient | null,
  now: number,
): Promise<PreparedMedia> {
  if (!deps.prepareMedia) return { ok: false, message: POST_IT_MEDIA_GONE }
  return deps.prepareMedia(post, { service, now })
}
