/**
 * ENG-1182 (B1) — the chat's `make_reel` and `reel_status` tools. "Make me a reel about this news":
 * the reel is made by two background steps on the server (search + watch, then make — ffmpeg cannot
 * run in the workflow bundle), so this tool only charges, records the request and hands it on. The
 * chat is never blocked; the finished reel appears in this conversation as a piece ("Open piece"),
 * which only a PERSON can approve (ENG-1181). Light imports only: this runs in the agent's executor.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { chatReelsEnabled } from '@/lib/agent/chat-reels-flag'
import { styledVideoEnabled } from '@/lib/agent/styled-video-flag'
import { INTERVIEW_TRANSCRIPT_PREFIX } from '@/lib/agent/clarifying-questions'
import { dedupeUuidFromIdempotencyKey } from '@/lib/agent/durable/canonical-effect-args'
import { insertChatReel, listChatReels } from '@/lib/clip-reel/chat-reel-store'
import { layoutPartsArg } from '@/lib/clip-reel/reel-layout-parts'
import { dispatchChatReel, dispatchSlideshow } from '@/lib/clip-reel/reel-dispatch'
import { slidesFromCarousel } from '@/lib/clip-reel/slideshow-slides'
import { classifyReelSourceUrl } from '@/lib/ingest/social-post-media'
import { chatReelCents } from '@/lib/usage/prices'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { chargeAgentTool, refundWorkspaceCharge } from '@/lib/usage/workspace-billing'
import { isYouTubeShortUrl, youtubeVideoId } from '@/lib/ingest/youtube-clips'

export { chatReelsEnabled }

export interface ToolResult {
  success: boolean
  data?: Record<string, unknown>
  error?: string
}

/** The tool's sentence while a reel is being made — what the model relays. */
export const MAKING_NOTE = 'The reel is being made: searching X, YouTube, TikTok and the client\'s watched Instagram accounts for the story (the cleanest copy of a clip is looked for) (or reading the link given), '
  + 'watching the best clips for brand fit and clean footage, then making it in the brand\'s reel style. It takes about '
  + '3 to 6 minutes and appears in this chat as a piece to open, watch and approve — only a person can approve a video. '
  + 'Call reel_status if the operator asks how it is going.'

export async function executeMakeReel(
  args: Record<string, unknown>,
  scope: { workspaceId: string; actorUserId: string },
  service: SupabaseClient,
  providerIdempotencyKey: string,
  conversationId: string | null,
  taskId?: string | null,
  deps: { dispatch?: typeof dispatchChatReel } = {},
): Promise<ToolResult> {
  if (!chatReelsEnabled()) return { success: false, error: 'Making reels in chat is not switched on yet.' }
  // ENG-1269 — with style-matched videos switched on, every chat reel is planned and made in the brand's video style.
  if (styledVideoEnabled()) {
    const { executeMakeStyledVideo } = await import('./make-styled-video')
    return executeMakeStyledVideo(args, scope, service, providerIdempotencyKey, conversationId, taskId)
  }
  // A one-story "roundup" is a single reel about that story.
  const loneStory = Array.isArray(args.stories) && args.stories.length === 1 && typeof args.stories[0] === 'string' ? (args.stories[0] as string).trim() : ''
  const story = typeof args.story === 'string' && args.story.trim() ? args.story.trim() : loneStory
  const offeredUrl = typeof args.post_url === 'string' && args.post_url.trim() ? args.post_url.trim() : null
  // ENG-1236 — the video comes from the operator's OWN message for this turn, read here, never from
  // the model's argument alone (production, 11 Oct: the model dropped a pasted Instagram link, so the
  // reel searched other clips; then it carried that old link into a new request).
  const turn = taskId ? await readTurnMessage(service, taskId, scope.workspaceId) : null
  if (turn?.readFailed) {
    return { success: false, error: 'The operator\'s message could not be read, so no reel was started and nothing was charged. Try make_reel again.' }
  }
  const askingRoundup = Array.isArray(args.stories) && args.stories.length >= 2
  // A roundup searches each story itself: no link of this message is pressed on it (review of #1592).
  const turnLinks = turn && !askingRoundup ? pastedVideoLinks(turn.message) : []
  const choice = await chooseTurnLink(service, { offeredUrl, turn, turnLinks, conversationId, taskId, workspaceId: scope.workspaceId })
  if ('refusal' in choice) return choice.refusal
  const postUrl = choice.postUrl
  const style = typeof args.style === 'string' && args.style.trim() ? args.style.trim() : null
  // ENG-1183 — a roundup: the operator chose "one roundup reel" for several stories.
  const stories = Array.isArray(args.stories) ? (args.stories as unknown[]).filter((s): s is string => typeof s === 'string' && s.trim() !== '').map((s) => s.trim()) : []
  if (stories.length > 4) {
    return { success: false, error: 'A roundup reel fits at most 4 stories in 60 seconds. Make separate reels, or pick the 4 that matter most.' }
  }
  const roundup = stories.length >= 2 ? stories : null
  // Only a link the operator PASTED stops a roundup; one the model supplied is ignored, as for one
  // story (staging, 9 Oct: the model added an invented link to a roundup and the roundup was refused).
  if (roundup && postUrl) {
    return { success: false, error: 'A roundup finds a clip for each story itself. Make the pasted video its own reel, or leave the link out of the roundup.' }
  }
  // Only a link the operator pasted is checked: a made-up one is ignored above and the story is
  // searched (production, 10 Oct: the model sent "https://x.com/none/status/0" with a story, and
  // checking that placeholder refused the reel before any search ran).
  const offeredTarget = postUrl && !roundup ? classifyReelSourceUrl(postUrl) : null
  if (offeredTarget && (!offeredTarget.ok || (offeredTarget.platform !== 'instagram' && offeredTarget.platform !== 'tiktok' && offeredTarget.platform !== 'x'))) {
    return { success: false, error: 'That link is not an Instagram, TikTok or X video, so a reel cannot be made from it.' }
  }
  if (!story && !postUrl && !roundup) {
    return { success: false, error: offeredUrl ? 'Use a video link the operator pasted in this chat, or say what the reel is about.' : 'Say what the reel is about, or give the video link to make it from.' }
  }
  const target = postUrl ? offeredTarget : null

  // One row per tool call: a replayed call finds its own reel (and its one charge).
  const reelId = dedupeUuidFromIdempotencyKey(providerIdempotencyKey)
  const { data: existing } = await service.from('editorial_reels').select('id, status').eq('id', reelId).maybeSingle()
  if (existing) return { success: true, data: { reelId, status: (existing as { status: string }).status, note: MAKING_NOTE } }

  // Charged BEFORE any vendor spend; refunded in full if no reel comes of it.
  const metered = await chargeAgentTool(service, {
    workspaceId: scope.workspaceId,
    actorUserId: scope.actorUserId,
    taskId: taskId ?? undefined,
    kind: 'reel',
    // ENG-1195 — a roundup is charged per story, once, up front; refunded whole if no reel comes of it.
    cents: chatReelCents(roundup ? roundup.length : 1),
    dedupeId: reelId,
    description: 'Chat reel (make_reel)',
  })
  if (!metered.ok) return { success: false, error: metered.error }

  try {
    await insertChatReel(service, {
      id: reelId,
      workspaceId: scope.workspaceId,
      requestedBy: scope.actorUserId,
      conversationId,
      taskId: taskId ?? null,
      // Filled in by the find step with the chosen clip and its ORIGINAL creator.
      sourcePostUrl: postUrl ?? '',
      platform: target?.ok && (target.platform === 'instagram' || target.platform === 'tiktok' || target.platform === 'x') ? target.platform : 'x',
      account: '',
      // ENG-1858 — a reel's parts in another layout (drawn only when it is made in a reel template).
      chatRequest: roundup ? { story: story || roundup.join(' | '), stories: roundup, postUrl: null, style } : { story: story || null, postUrl, style, ...(layoutPartsArg(args.layout_parts).length ? { layout_parts: layoutPartsArg(args.layout_parts) } : {}) },
      chatCharge: metered.charge,
      chatStage: 'finding',
    })
  } catch (error) {
    console.error('[make_reel] the reel could not be recorded', { reelId, error: (error as Error).message })
    // An error can come back from an insert that went through: the row decides. If it is there, the
    // reel goes on (its own life refunds it if it fails); never refunded here as well.
    const { data: landed } = await service.from('editorial_reels').select('id').eq('id', reelId).maybeSingle()
    if (!landed) {
      // No row to mark. A charge this call made is given straight back, once; a charge an earlier,
      // crashed attempt made is not refunded blindly (it may have been already) — the team checks.
      const refunded = metered.charge.alreadyCharged ? false : await refundWorkspaceCharge(service, metered.charge, 'Chat reel refund — not recorded').catch(() => false)
      if (!refunded) {
        await reportOpsAlert(service, {
          kind: 'refund_failure',
          dedupeKey: `chat-reel:${reelId}`,
          message: 'A chat reel could not be recorded and its charge may not have been given back. Check the client\'s usage.',
          context: { reelId, chargedTo: metered.charge.chargedTo, cents: metered.charge.cents, usageRef: metered.charge.usageRef },
        }).catch(() => undefined)
      }
      return {
        success: false,
        error: refunded
          ? 'The reel could not be started, and its charge was given back. Try again.'
          : 'The reel could not be started. The team has been told to check its charge.',
      }
    }
  }
  const handed = await (deps.dispatch ?? dispatchChatReel)(reelId, 'find').catch(() => ({ started: [], failed: [reelId] }))
  return {
    success: true,
    data: {
      reelId,
      status: 'started',
      // A lost hand-off is picked up by the minute sweep; the operator need not ask again.
      note: `${sourceSentence(postUrl, roundup)}${ignoredLinksSentence(await madeUpLinks(service, conversationId, [offeredUrl], [postUrl]))} ${handed.started.length > 0 ? MAKING_NOTE : `${MAKING_NOTE} (It starts within a couple of minutes.)`}`,
    },
  }
}

/**
 * ENG-1236 (staging, 11 Oct) — what this reel is made from, said first, so the agent tells the operator
 * the truth: it once said "using the earlier TikTok clip" for a reel that was searched. PURE.
 */
export function sourceSentence(postUrl: string | null, roundup: readonly string[] | null): string {
  if (roundup) return `Made from a search for each of the ${roundup.length} stories (no video link was used).`
  return postUrl
    ? `Made from the video the operator pasted: ${postUrl}.`
    : 'Made from a SEARCH for the story: no video link was used, so do not tell the operator it uses a video they sent.'
}

/**
 * ENG-1500 (production, 20 Oct, twice) — a link the model passed that nobody pasted is ignored, but the
 * note never said so: the chat then told the operator "I supplied a link you didn't provide, don't
 * approve the plan", about a plan that never used it. The links the model passed that this video does
 * not use AND no person pasted in the conversation (a read that fails names none). Not a link: skipped.
 */
export async function madeUpLinks(service: SupabaseClient, conversationId: string | null, offered: ReadonlyArray<string | null | undefined>, used: ReadonlyArray<string | null | undefined>): Promise<string[]> {
  const usedKeys = new Set(used.flatMap((url) => (url ? [postKey(url)] : [])).filter(Boolean))
  const unused = [...new Set(offered.flatMap((url) => (url && /^https?:\/\//i.test(url.trim()) ? [url.trim()] : [])))]
    .filter((url) => postKey(url) !== null && !usedKeys.has(postKey(url)))
  // Runs after the video is started and charged: it never throws (a failed read names nothing).
  const states = await Promise.all(unused.map((url) => pastedState(service, conversationId, url).catch(() => 'unknown' as const)))
  return unused.filter((_, index) => states[index] === 'not_pasted')
}

/** ENG-1500 — what the note says about the links {@link madeUpLinks} found ('' for none). PURE. */
export function ignoredLinksSentence(madeUp: readonly string[]): string {
  if (madeUp.length === 0) return ''
  const one = madeUp.length === 1
  return ` The ${one ? 'link' : 'links'} you passed (${madeUp.join(', ')}) ${one ? 'was' : 'were'} not pasted by the operator, so ${one ? 'it was' : 'they were'} ignored: nothing in this video uses ${one ? 'it' : 'them'}. Do not mention ${one ? 'it' : 'them'} or warn the operator about ${one ? 'it' : 'them'}; there is nothing to correct in the plan.`
}

/** ENG-1236 — the Instagram, TikTok and X video links in the operator's words, in order, once each. PURE. */
export function pastedVideoLinks(text: string, options: { youtubeShorts?: boolean; youtubeVideos?: boolean } = {}): string[] {
  const links: string[] = []
  for (const raw of text.match(/https?:\/\/[^\s<>"'`]+/gi) ?? []) {
    // A link at the end of a sentence or in brackets keeps none of the punctuation around it.
    const url = raw.replace(/[.,;:!?)\]}>]+$/, '')
    const target = classifyReelSourceUrl(url)
    // Andre, 15 Oct — a pasted YouTube Short is footage too, where the caller can credit its channel.
    // Andre, 15 Oct — and, with long videos on, any YouTube video (only its moment is downloaded).
    const youtube = target.ok && target.platform === 'youtube' && (options.youtubeVideos || (options.youtubeShorts && isYouTubeShortUrl(url)))
    if (!target.ok || (!youtube && target.platform !== 'instagram' && target.platform !== 'tiktok' && target.platform !== 'x')) continue
    const key = postKey(url)
    if (key && !links.some((link) => postKey(link) === key)) links.push(url)
  }
  return links
}

/** ENG-1236 — what the model asks when only an EARLIER link is in play. PURE. */
export function askWhichVideo(url: string, made: 'reel' | 'video carousel' = 'reel'): string {
  return 'Nothing was started or charged. The operator\'s latest message has no video link, but they pasted one earlier. '
    + `Ask them with ask_operator: "Should I make the ${made} from the video you pasted earlier (${url}), or search for a clip of the story?" `
    + 'Then call make_reel again: with that link in post_url if they choose it, or with only the story if they want a search.'
}

/**
 * ENG-1834 — the latest video link a person pasted EARLIER in this conversation (before `before`), with
 * when, or null. Production, 2 Nov (Aurum): "go with the cut you propose" came with no link, the model
 * passed none, and the reel researched the topic as news and failed — twice — while the podcast sat two
 * messages up. Unreadable is null (the caller then behaves as before).
 */
export async function latestEarlierVideoLink(
  service: SupabaseClient,
  input: { conversationId: string | null; before: string | null; youtubeVideos?: boolean },
): Promise<{ url: string; pastedAt: string } | null> {
  if (!input.conversationId || !input.before) return null
  const { data, error } = await service
    .from('agent_messages')
    .select('content, created_at')
    .eq('conversation_id', input.conversationId)
    .eq('role', 'user')
    .lt('created_at', input.before)
    .order('created_at', { ascending: false })
    .limit(10)
  if (error || !Array.isArray(data)) return null
  for (const row of data as Array<{ content?: unknown; created_at?: string }>) {
    const links = typeof row.content === 'string' ? pastedVideoLinks(row.content, { youtubeShorts: true, youtubeVideos: input.youtubeVideos }) : []
    if (links.length) return { url: links[links.length - 1], pastedAt: row.created_at ?? input.before }
  }
  return null
}

/**
 * ENG-1834 — whether an earlier link needs no question: a video of this chat was already made from it
 * (or it was a reference), or since it was pasted the agent already asked about an earlier/pasted video
 * (in words, or with ask_operator, whatever the answer). Unreadable counts as settled: never a loop.
 */
export async function earlierLinkSettled(service: SupabaseClient, input: { conversationId: string | null; url: string; since: string }): Promise<boolean> {
  if (!input.conversationId) return true
  const needle = linkNeedle(input.url)
  if (!needle) return true
  const [reels, said, tasks] = await Promise.all([
    service.from('editorial_reels').select('chat_request, styled').eq('conversation_id', input.conversationId),
    service.from('agent_messages').select('content, created_at, message_type').eq('conversation_id', input.conversationId).eq('role', 'agent').gte('created_at', input.since).limit(50),
    service.from('agent_tasks').select('id').eq('conversation_id', input.conversationId).gte('created_at', input.since).limit(50),
  ])
  if (reels.error || said.error || tasks.error) return true
  const key = postKey(input.url)
  const used = (reels.data as Array<{ chat_request?: { postUrl?: unknown } | null; styled?: { pastedUrls?: unknown; referenceUrl?: unknown } | null }> ?? [])
    .some((row) => [row.chat_request?.postUrl, row.styled?.referenceUrl, ...(Array.isArray(row.styled?.pastedUrls) ? row.styled.pastedUrls : [])]
      .some((u) => typeof u === 'string' && postKey(u) === key))
  if (used) return true
  const askedInWords = (said.data as Array<{ content?: unknown }> ?? []).some((row) => typeof row.content === 'string'
    && (row.content.toLowerCase().includes(needle) || /\b(pasted|shared|linked|sent) (it |this |that )?earlier\b|\bvideo you (pasted|shared|linked|sent)\b/i.test(row.content)))
  if (askedInWords) return true
  const taskIds = (tasks.data as Array<{ id: string }> ?? []).map((t) => t.id)
  if (!taskIds.length) return false
  // ENG-2473 — make_reel's own note that it refused and asked about this link. The note alone is not
  // the question (it is written before the agent asks anyone): the agent's words or an ask_operator
  // question AFTER it are, in whatever language.
  const askedAt = await earlierLinkAskedAt(service, taskIds, input.url)
  const after = (at: unknown) => askedAt !== null && typeof at === 'string' && Date.parse(at) >= Date.parse(askedAt)
  if ((said.data as Array<{ created_at?: unknown; message_type?: unknown }> ?? []).some((row) => row.message_type === 'text' && after(row.created_at))) return true
  const { data: questions, error } = await service.from('agent_task_questions').select('questions, requested_at').in('task_id', taskIds).limit(20)
  if (error) return true
  return Array.isArray(questions) && (questions as Array<{ questions?: unknown; requested_at?: unknown }>)
    .some((row) => asksAboutEarlierVideo(row.questions, needle) || after(row.requested_at))
}

/** This turn's message (the operator's words for it) and when it was sent. `readFailed` is never read as "no link". */
export async function readTurnMessage(service: SupabaseClient, taskId: string, workspaceId: string): Promise<{ message: string; createdAt: string | null; readFailed: boolean } | null> {
  const { data, error } = await service
    .from('agent_tasks')
    .select('created_at, message:input->>message')
    .eq('id', taskId)
    .eq('workspace_id', workspaceId)
    .maybeSingle()
  if (error) return { message: '', createdAt: null, readFailed: true }
  if (!data) return null
  const row = data as { message?: unknown; created_at?: string | null }
  return { message: typeof row.message === 'string' ? row.message : '', createdAt: row.created_at ?? null, readFailed: false }
}

/**
 * ENG-1236 — whether the operator was asked about this very link (the question `askWhichVideo` has the
 * agent put, which names the link) and answered: an answered question in THIS turn (ask_operator pauses
 * and resumes the same task; its question and answer are one transcript row, review of #1592), or the
 * agent's last words before this turn (asked in plain text, answered in a new message).
 */
export async function askedAboutLink(service: SupabaseClient, input: { conversationId: string | null; taskId: string; before: string | null; url: string; turnMessage?: string }): Promise<boolean> {
  const path = linkNeedle(input.url)
  if (!path) return false
  const names = (rows: unknown) => Array.isArray(rows) && (rows as Array<{ content?: unknown }>).some((row) => typeof row.content === 'string' && row.content.toLowerCase().includes(path))
  const { data: answered, error } = await service
    .from('agent_messages')
    .select('content, created_at')
    .eq('task_id', input.taskId)
    .eq('message_type', 'structured_choice')
    .like('content', `${INTERVIEW_TRANSCRIPT_PREFIX}%`)
    .order('created_at', { ascending: false })
    .limit(5)
  if (!error && names(answered)) return true
  // Staging, 11 Oct — the model asks "Use the PCB video you pasted earlier, or search?" without the
  // link, the transcript row lands after the next call, and a tool row's outcome is filled in late
  // (all three seen in runtime logs). The question's own row is marked answered the moment the operator
  // answers: a question of THIS turn about an earlier/pasted video, answered, is the answer we asked for.
  // ENG-2473 (production, 29 Nov) — asked in Malay ("Gunakan video YouTube yang anda pautkan tadi…?"),
  // the English words never matched, "Ya" was read as no answer and make_reel refused again. A question
  // asked in this turn AFTER make_reel refused and asked about this very link (its own record, written
  // before the refusal was returned) is that question, in any language.
  const askedAt = await earlierLinkAskedAt(service, [input.taskId], input.url)
  const { data: questions, error: questionsError } = await service
    .from('agent_task_questions')
    .select('questions, requested_at, wait_sequence')
    .eq('task_id', input.taskId)
    .eq('status', 'answered')
    .limit(5)
  const askedAfterRefusal = (row: { requested_at?: unknown }) => askedAt !== null && typeof row.requested_at === 'string' && Date.parse(row.requested_at) >= Date.parse(askedAt)
  const sets = !questionsError && Array.isArray(questions)
    ? (questions as Array<{ questions?: unknown; requested_at?: unknown; wait_sequence?: unknown }>).filter((row) => asksAboutEarlierVideo(row.questions, path) || askedAfterRefusal(row))
    : []
  if (sets.length) {
    // …and the operator chose the earlier video, not a search: the answers to THAT question set
    // (review of PR 2928: an unrelated answer of the task is not a yes), stored the moment they gave them.
    const waits = new Set(sets.map((row) => row.wait_sequence).filter((w): w is number => typeof w === 'number'))
    const { data: inputs, error: inputsError } = await service
      .from('agent_task_inputs')
      .select('content, wait_sequence')
      .eq('task_id', input.taskId)
      .order('created_at', { ascending: false })
      .limit(3)
    if (!inputsError && Array.isArray(inputs) && (inputs as Array<{ content?: unknown; wait_sequence?: unknown }>)
      .some((row) => (waits.size === 0 || waits.has(row.wait_sequence as number)) && choseEarlierVideo(row.content))) return true
  }
  if (!input.conversationId || !input.before) return false
  const { data: earlier, error: earlierError } = await service
    .from('agent_messages')
    .select('content')
    .eq('conversation_id', input.conversationId)
    .eq('role', 'agent')
    .lt('created_at', input.before)
    .order('created_at', { ascending: false })
    .limit(3)
  if (!earlierError && names(earlier)) return true
  // ENG-2473 — asked in plain words at the end of the LAST turn (make_reel refused there and asked
  // about this link), answered in this new message: only a plain yes ("ya", "yes, use it"), never a
  // new request that merely does not say no (review of PR 2928).
  if (input.turnMessage === undefined || !affirmsEarlierVideo(input.turnMessage)) return false
  const { data: previous, error: previousError } = await service
    .from('agent_tasks')
    .select('id')
    .eq('conversation_id', input.conversationId)
    .lt('created_at', input.before)
    .order('created_at', { ascending: false })
    .limit(1)
  const previousId = !previousError && Array.isArray(previous) ? (previous[0] as { id?: unknown } | undefined)?.id : null
  return typeof previousId === 'string' && previousId !== input.taskId && (await earlierLinkAskedAt(service, [previousId], input.url)) !== null
}

/** ENG-2473 — the event make_reel writes on a task when it refuses and asks about an earlier link. */
const EARLIER_LINK_ASKED_EVENT = 'make_reel_earlier_link_asked'

/** ENG-2473 — the event key for asking about this link (one per link per task), or null. PURE. */
export function earlierLinkEventKey(url: string): string | null {
  const key = postKey(url)
  return key ? `make_reel_earlier_link:${key}` : null
}

/**
 * ENG-2473 — notes on this task, on the server, that make_reel refused and asked about this earlier
 * link. A later question of the task, in whatever language the agent asked it, is then known to be
 * that question. Written before the refusal is returned (so before the agent can ask). Fail-soft: a
 * lost note only means the question must name the link or use the English words, as before.
 */
export async function recordEarlierLinkAsked(service: SupabaseClient, input: { taskId?: string | null; workspaceId?: string | null; url: string }): Promise<void> {
  const eventKey = earlierLinkEventKey(input.url)
  if (!input.taskId || !input.workspaceId || !eventKey) return
  try {
    const { error } = await service.from('agent_task_events').insert({
      task_id: input.taskId,
      workspace_id: input.workspaceId,
      event_key: eventKey,
      event_type: EARLIER_LINK_ASKED_EVENT,
      metadata: { toolName: 'make_reel', linkKey: postKey(input.url) },
    })
    // 23505: already noted for this link in this task (the first note's time stands).
    if (error && error.code !== '23505') console.warn('[make_reel] earlier-link question not noted', { taskId: input.taskId, error: error.message })
  } catch (error) {
    console.warn('[make_reel] earlier-link question not noted', { taskId: input.taskId, error: error instanceof Error ? error.message : String(error) })
  }
}

/** ENG-2473 — when make_reel first asked about this link in one of these tasks, or null (also when unreadable). */
export async function earlierLinkAskedAt(service: SupabaseClient, taskIds: readonly string[], url: string): Promise<string | null> {
  const eventKey = earlierLinkEventKey(url)
  if (!eventKey || taskIds.length === 0) return null
  try {
    const { data, error } = await service
      .from('agent_task_events')
      .select('event_key, created_at')
      .in('task_id', [...taskIds])
      .eq('event_key', eventKey)
      .order('created_at', { ascending: true })
      .limit(1)
    if (error || !Array.isArray(data)) return null
    const row = (data as Array<{ event_key?: unknown; created_at?: unknown }>).find((r) => r.event_key === eventKey && typeof r.created_at === 'string')
    return row ? (row.created_at as string) : null
  } catch {
    return null
  }
}

/** ENG-1236 — whether an ask_operator question set asks about an earlier/pasted video (or names its link). PURE. */
export function asksAboutEarlierVideo(questions: unknown, linkPath: string): boolean {
  const texts = (Array.isArray(questions) ? questions : []).map((q) => (typeof (q as { question?: unknown })?.question === 'string' ? (q as { question: string }).question.toLowerCase() : ''))
  return texts.some((text) => text.includes(linkPath) || /\b(earlier|pasted|previous|before|same)\b/.test(text))
}

/**
 * ENG-1236 — whether an answer turns the earlier video down: a search, another clip, or a plain "no".
 * ENG-2473 — in Malay too ("Tidak, cari klip lain"), the language the 29 Nov question was asked in.
 * "Tak apa" / "no problem" (fine) and "jangan cari" / "don't search" (use it) are not a no. PURE.
 */
export function declinesEarlierVideo(answer: string): boolean {
  const text = answer.toLowerCase().replace(/[’']/g, "'").replace(/\b(tak apa|takpe|tak pe|tidak apa|no problem|no worries)\b/g, ' ').trim()
  if (/\b(don't|do not|dont|no need to|jangan|tak perlu|tidak perlu|tak payah|tidak payah)\s+(search|find|look|cari|mencari)\b/.test(text)) return false
  return /\bsearch|find (another|a different|a new)|different clip|another clip/.test(text)
    || /^(no|nope|not that|tidak|tak|bukan|jangan)\b/.test(text)
    || /\b(cari|carian|mencari)\b|\b(klip|video) (lain|baharu|baru)\b|\byang lain\b/.test(text)
}

/**
 * ENG-2473 — whether a NEW message is a plain yes to "use the video you pasted earlier?": it starts
 * with a yes, or says to use it, and does not turn it down. A new request is not a yes. PURE.
 */
export function affirmsEarlierVideo(message: string): boolean {
  const text = message.toLowerCase().trim()
  if (!text || declinesEarlierVideo(text)) return false
  return /^(ya|yes|yep|yeah|yup|ok|okay|sure|boleh|betul|setuju|baik)\b/.test(text)
    || /\b(use|guna|gunakan|pakai)\b/.test(text)
}

/**
 * ENG-1236 — whether the operator's answers chose the earlier video: at least one answer, and none of
 * them turns it down (review of PR 2928: "Tidak, cari klip lain" beside "6 slides" is a no). PURE.
 */
export function choseEarlierVideo(content: unknown): boolean {
  const raw = (content as { answers?: unknown } | null)?.answers
  const answers = (Array.isArray(raw) ? raw : [])
    .map((entry) => (typeof (entry as { answer?: unknown })?.answer === 'string' ? (entry as { answer: string }).answer : ''))
    .filter((answer) => answer.trim() !== '')
  return answers.length > 0 && !answers.some(declinesEarlierVideo)
}

/**
 * ENG-1236 — the video link one make_reel call uses: a link of the operator's own message (the one the
 * model named, else the first no reel of this turn has taken), or one they pasted EARLIER once they
 * answered our question about it; never a link nobody pasted. Null = search for a clip.
 */
export async function chooseTurnLink(
  service: SupabaseClient,
  input: { offeredUrl: string | null; turn: { createdAt: string | null; message?: string } | null; turnLinks: readonly string[]; conversationId: string | null; taskId?: string | null; workspaceId?: string | null; made?: 'reel' | 'video carousel' },
): Promise<{ postUrl: string | null } | { refusal: ToolResult }> {
  const { offeredUrl, turn, turnLinks, conversationId, taskId, workspaceId, made } = input
  const offeredKey = offeredUrl ? postKey(offeredUrl) : null
  const named = turnLinks.find((link) => offeredKey !== null && postKey(link) === offeredKey) ?? null
  // Each link of this message makes one reel: a second call in the same turn ("a reel from this link,
  // and another about the Metro story") gets the next unused link, or none and is searched (review of #1592).
  const unused = !named && !offeredUrl && turnLinks.length > 0 && turn
    ? await firstUnusedTurnLink(service, conversationId, turn.createdAt, turnLinks)
    : null
  let postUrl: string | null
  if (named || unused) {
    // A link in this message is the source, whatever the model passed. Never a search.
    postUrl = named ?? unused
  } else if (offeredUrl && turnLinks.length > 0) {
    // The model named a link that is not in this message: the message's own link wins.
    postUrl = turnLinks[0]
  } else if (offeredUrl && await operatorPasted(service, conversationId, offeredUrl)) {
    // A link the operator pasted EARLIER, and none in this message: used only once they answered our
    // question about that very link (Andre, 11 Oct: ask which video). Nothing is made or charged before.
    // An unreadable turn (no task row) asks too: never fails open.
    const answered = !taskId || (turn !== null && await askedAboutLink(service, { conversationId, taskId, before: turn.createdAt, url: offeredUrl, turnMessage: turn.message }))
    if (!answered) {
      await recordEarlierLinkAsked(service, { taskId, workspaceId, url: offeredUrl })
      return { refusal: { success: false, data: { needsOperatorChoice: true }, error: askWhichVideo(offeredUrl, made) } }
    }
    postUrl = offeredUrl
  } else {
    // A link nobody pasted (staging, 9 Oct: an Instagram link nobody gave) is ignored: the story is searched.
    postUrl = null
  }
  return { postUrl }
}

/** ENG-1236 — the first of this message's links no reel of this turn has taken yet, or null. */
export async function firstUnusedTurnLink(service: SupabaseClient, conversationId: string | null, since: string | null, links: readonly string[]): Promise<string | null> {
  return (await unusedTurnLinks(service, conversationId, since, links))[0] ?? null
}

/**
 * This message's links no video of this turn has taken yet, in order (ENG-1269: a style-matched
 * carousel takes all of them, one per story page). Unreadable: all of them (the operator's own).
 */
export async function unusedTurnLinks(service: SupabaseClient, conversationId: string | null, since: string | null, links: readonly string[]): Promise<string[]> {
  if (!conversationId || !since) return [...links]
  const { data, error } = await service
    .from('editorial_reels')
    .select('chat_request, styled')
    .eq('conversation_id', conversationId)
    .gte('created_at', since)
  if (error || !Array.isArray(data)) return [...links]
  const used = new Set<string>()
  for (const row of data as Array<{ chat_request?: { postUrl?: unknown } | null; styled?: { pastedUrls?: unknown; referenceUrl?: unknown } | null }>) {
    // V11 — a reference (the look to copy) is taken too: never footage for another video of this turn.
    const taken = [row.chat_request?.postUrl, row.styled?.referenceUrl, ...(Array.isArray(row.styled?.pastedUrls) ? row.styled.pastedUrls : [])]
    for (const url of taken) {
      const key = typeof url === 'string' ? postKey(url) : null
      if (key) used.add(key)
    }
  }
  return links.filter((link) => !used.has(postKey(link) ?? ''))
}

/**
 * ENG-1834 — what to look for in chat text to find this link: its path, or, for YouTube, its video id.
 * A YouTube link's key is `youtube.com/video/<id>` (ENG-1330), a form no pasted message ever contains,
 * so "did the operator paste this?" and "were they asked about it?" were never true for a YouTube video:
 * the model could pass Aurum's earlier podcast link and the reel still searched instead. PURE.
 */
export function linkNeedle(url: string): string | null {
  const id = youtubeVideoId(url)
  if (id) return id.toLowerCase()
  const key = postKey(url)
  return key ? key.slice(key.indexOf('/')) : null
}

/** The part of a post link that names the post (its path), lower-cased, for matching what was pasted. PURE. */
export function postKey(url: string): string | null {
  // ENG-1330 (review of #1758) — every YouTube video is youtube.com/watch?v=<id>: by path alone, any two
  // were "the same post" (a "yes" to one video's price could match another's). Its id is the key.
  const youtubeId = youtubeVideoId(url)
  if (youtubeId) return `youtube.com/video/${youtubeId}`.toLowerCase()
  try {
    const parsed = new URL(url)
    const path = parsed.pathname.replace(/\/+$/, '')
    return path.length > 3 ? `${parsed.hostname.replace(/^www\./, '').replace(/^(mobile|m)\./, '')}${path}`.toLowerCase() : null
  } catch {
    return null
  }
}

/** Whether a person (not the agent) pasted this post link in the conversation. */
export async function operatorPasted(service: SupabaseClient, conversationId: string | null, url: string): Promise<boolean> {
  return (await pastedState(service, conversationId, url)) === 'pasted'
}

/** Whether a person pasted this post link in the conversation; 'unknown' when it could not be read. */
export async function pastedState(service: SupabaseClient, conversationId: string | null, url: string): Promise<'pasted' | 'not_pasted' | 'unknown'> {
  if (!conversationId) return 'unknown'
  const path = linkNeedle(url)
  if (!path) return 'unknown'
  const { data, error } = await service
    .from('agent_messages')
    .select('content')
    .eq('conversation_id', conversationId)
    .eq('role', 'user')
    // Only `%` is taken out: an `_` (a single-character wildcard) still matches itself, and taking it
    // out broke every link with one in it (staging, 9 Oct: x.com/L_ThinkTank/… was searched for instead).
    .ilike('content', `%${path.replace(/%/g, '')}%`)
    .limit(1)
  if (error || !Array.isArray(data)) return 'unknown'
  return data.length > 0 ? 'pasted' : 'not_pasted'
}

/** The plain step a chat reel is at. PURE. */
export function chatReelStep(row: { status: string; chat_stage: string | null }): string {
  if (row.status === 'ready') return 'ready'
  if (row.status === 'failed' || row.status === 'skipped') return 'failed'
  // ENG-1269 — a style-matched video's plan.
  if (row.chat_stage === 'planning') return 'planning: researching the stories and finding a clip for each page'
  if (row.chat_stage === 'plan_ready') return 'waiting for a person to check and approve the plan in this chat'
  return row.chat_stage === 'making' ? 'making the video' : 'finding a clip'
}

/** ENG-1617 — the one line on a clean copy that replaced a reel's cluttered clip, or null. PURE. */
export function cleanCopyNoteOf(analysis: unknown): string | null {
  const note = (analysis as { clean_copy?: { note?: unknown } } | null)?.clean_copy?.note
  return typeof note === 'string' && note.trim() ? note.slice(0, 300) : null
}

export async function executeReelStatus(
  scope: { workspaceId: string },
  service: SupabaseClient,
  conversationId: string | null,
): Promise<ToolResult> {
  const reels = await listChatReels(service, scope.workspaceId, conversationId)
  return {
    success: true,
    data: {
      reels: reels.slice(0, 5).map((reel) => ({
        reelId: reel.id,
        step: chatReelStep(reel),
        reason: reel.status === 'failed' || reel.status === 'skipped' ? reel.error ?? null : null,
        contentOutputId: reel.content_output_id ?? null,
        creditedTo: reel.account || null,
        sourcePostUrl: reel.source_post_url || null,
        sourceNote: cleanCopyNoteOf(reel.analysis),
      })),
      note: reels.length === 0
        ? 'No reel has been asked for in this conversation.'
        : 'A ready reel is in this chat as a piece to open, watch and approve. A failed one was refunded; say why in plain words. A sourceNote says where its clip came from (a clean copy that replaced a cluttered one): tell the person in one line.',
    },
  }
}

/**
 * ENG-1184 (B3) — no usable video: a photo slideshow of the story's carousel (its photos already
 * passed the brand's photo rules), made on the server (A9) and shown in this chat as a video piece a
 * person approves. Free here: the carousel was charged as the piece.
 */
export async function executeMakeSlideshow(
  args: Record<string, unknown>,
  scope: { workspaceId: string },
  service: SupabaseClient,
  conversationId: string | null,
  deps: { dispatch?: typeof dispatchSlideshow } = {},
): Promise<ToolResult> {
  if (!chatReelsEnabled()) return { success: false, error: 'Making slideshows in chat is not switched on yet.' }
  const id = typeof args.content_output_id === 'string' ? args.content_output_id.trim() : ''
  if (!id) return { success: false, error: 'Give the carousel to make the slideshow from.' }
  const { data } = await service
    .from('content_outputs')
    .select('id, client_workspace_id, review_status, carousel_copy, runs!inner (publisher_id, conversation_id)')
    .eq('id', id)
    .eq('client_workspace_id', scope.workspaceId)
    .maybeSingle()
  const row = data as { review_status: string; carousel_copy: unknown; runs: { publisher_id: string; conversation_id: string | null } | Array<{ publisher_id: string; conversation_id: string | null }> } | null
  if (!row) return { success: false, error: 'That carousel is not in this workspace.' }
  const run = Array.isArray(row.runs) ? row.runs[0] : row.runs
  const approved = row.review_status === 'approved' || row.review_status === 'published'
  const fromThisChat = row.review_status === 'pending_review' && Boolean(conversationId) && run?.conversation_id === conversationId
  if (!approved && !fromThisChat) return { success: false, error: 'Use a carousel made in this chat, or an approved one.' }
  const { data: variant } = await service.from('content_render_variants').select('render_metadata').eq('content_output_id', id).eq('is_selected', true).limit(1).maybeSingle()
  if (slidesFromCarousel(row.carousel_copy, (variant as { render_metadata?: unknown } | null)?.render_metadata).length === 0) return { success: false, error: 'That carousel has no photos to make a slideshow from.' }
  const { data: existing } = await service
    .from('content_outputs')
    .select('id')
    .eq('client_workspace_id', scope.workspaceId)
    .eq('content->>slideshow_of', id)
    .neq('review_status', 'rejected')
    .limit(1)
  if ((existing ?? []).length > 0) return { success: true, data: { status: 'exists', note: 'A slideshow of this carousel is already in the feed.' } }
  if (!run?.publisher_id) return { success: false, error: 'The carousel\'s owner could not be read.' }
  const handed = await (deps.dispatch ?? dispatchSlideshow)(id, scope.workspaceId, run.publisher_id, conversationId).catch(() => ({ started: [], failed: [id] }))
  if (handed.started.length === 0) return { success: false, error: 'The slideshow could not be started. Try again in a minute.' }
  return {
    success: true,
    data: {
      status: 'started',
      note: 'Making the photo slideshow: the carousel\'s photos with slow pans and zooms, each slide\'s words in the brand\'s reel style. '
        + 'It appears in this chat as a video piece in about a minute; only a person can approve it.',
    },
  }
}
