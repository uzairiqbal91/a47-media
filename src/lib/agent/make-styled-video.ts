/**
 * ENG-1269 (V5) — `make_reel` when style-matched videos are switched on (ENG-1264): a reel or a video
 * carousel drawn in the brand's video style kit. Like the plain chat reel, this only charges, records
 * the request and hands it on; the PLAN (research, page words, a clip per page) is made in the
 * background and shown in this chat for a person to approve before anything is rendered.
 *
 * Money (Andre, 13 Oct: 55¢ per video page): the most video pages it could have is held now, inside
 * this tool's effect; the make step settles it down once to the pages it ends with, and a plan that
 * is rejected, expires or fails is refunded whole (once, `refundChatReel`). Light imports only: this
 * runs in the agent's executor.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { dedupeUuidFromIdempotencyKey } from '@/lib/agent/durable/canonical-effect-args'
import { insertChatReel } from '@/lib/clip-reel/chat-reel-store'
import { dispatchStyledVideo } from '@/lib/clip-reel/reel-dispatch'
import { STYLED_MAX_STORIES, STYLED_MOMENT_SLIDES, heldVideoPages, type StyledRequest } from '@/lib/clip-reel/styled-request'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { STYLED_VIDEO_HEAVY_PAGE_CENTS, STYLED_VIDEO_PAGE_CENTS, styledVideoCents } from '@/lib/usage/prices'
import { chargeAgentTool, refundWorkspaceCharge } from '@/lib/usage/workspace-billing'
import { longVideosEnabled } from '@/lib/ingest/youtube-clips'

import { chooseTurnLink, pastedVideoLinks, postKey, readTurnMessage, unusedTurnLinks, type ToolResult } from './make-reel-tool'

export const STYLED_PLANNING_NOTE = 'The video is being planned: researching each story with dated sources, writing every page and finding a clip for each, '
  + 'in the brand\'s video style. In a few minutes the PLAN appears in this chat for the operator to check — they can swap a clip or change '
  + 'a page, then approve it; only then is the video made (another few minutes). Only a person can approve the plan or the finished video. '
  + 'Call reel_status if the operator asks how it is going.'

const COUNT_WORDS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 }

/** How many stories an ask names ("top 5", "five stories"), if any. PURE. */
export function countInAsk(ask: string): number | undefined {
  const m = ask.toLowerCase().match(/\b(\d{1,2}|two|three|four|five|six|seven|eight)\b/)
  if (!m) return undefined
  const n = COUNT_WORDS[m[1]] ?? Number(m[1])
  return n >= 2 && n <= STYLED_MAX_STORIES ? n : undefined
}

/**
 * Words right before a link that make it the look to copy, not footage ("in the style of", "following
 * this reference"). Narrow on purpose: "in our Evolving style from this clip <link>" is footage.
 */
const REFERENCE_WORDS = /(?:in the (?:style|look) of|following (?:this|the|my) reference|reference(?: post| link)?|looks? like|same (?:look|style) as|cop(?:y|ying) the (?:look|style) of)\s*(?:this|that)?\s*(?:one|post|reel|video|carousel)?\s*:?\s*$/i

/**
 * V11 — the operator's link that names the LOOK to copy: the one the model named (only if it is one of
 * their links), else the one link their words introduce as a style. Null = no reference. PURE.
 */
export function referenceLink(message: string, links: readonly string[], offered: string | null, footage: string | null = null): string | null {
  const introducedAsStyle = (l: string) => {
    const at = message.indexOf(l)
    return at > 0 && REFERENCE_WORDS.test(message.slice(Math.max(0, at - 80), at))
  }
  // The model's pick counts only when the operator's own words make that link a look to copy
  // (production, 14 Oct: "a video carousel about this <x.com link>" was filed as a reference, and the
  // video then had no subject at all).
  const key = offered ? postKey(offered) : null
  if (key) {
    const named = links.find((l) => postKey(l) === key)
    if (named && introducedAsStyle(named)) return named
    // Not a look by the words: the operator's words still pick the reference, if they name one.
  }
  // The link the model named as footage is footage, whatever the words around it.
  const footageKey = footage ? postKey(footage) : null
  const introduced = links.filter((l) => postKey(l) !== footageKey).filter(introducedAsStyle)
  return introduced.length === 1 ? introduced[0] : null
}

/** Whether the text holds a YouTube video link that is not a Short (youtube.com/watch, /live, youtu.be). PURE. */
export function youtubeLinkIn(text: string): boolean {
  return /https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?|live\/)|youtu\.be\/)/i.test(text)
}

/**
 * ENG-1333 — the operator asked to FIND a particular existing video ("find that Garry Tan talk", "look
 * for the keynote", "Karpathy's YC talk"), not a reel about a topic ("a video reel about opus 5.5"). PURE.
 */
export function asksToFindVideo(text: string): boolean {
  const t = text.toLowerCase()
  if (/\b(find|look(?:ing)? for|search(?:ing)? for|track down|dig up|pull up)\b/.test(t)) return true
  const kinds = '(?:video|talk|interview|keynote|podcast|episode|speech|panel|lecture|clip)'
  return new RegExp(`\\b(?:that|this|the|his|her|their)\\s+(?:[\\w.-]+\\s+){0,3}${kinds}\\b`).test(t)
    || new RegExp(`['’]s\\s+(?:[\\w.-]+\\s+){0,3}${kinds}\\b`).test(t)
}

/** A talk, episode or keynote that runs long ("the 2-hour talk", "the full podcast", "a 45-minute keynote"). PURE. */
export function isLongTalk(text: string): boolean {
  const t = text.toLowerCase()
  if (/\b\d+(\.\d+)?\s*-?\s*(hours?|hrs?)\b/.test(t) || /\b(an?|one|two|three)\s*-?\s*hours?\b/.test(t)) return true
  const minutes = t.match(/\b(\d{1,3})\s*-?\s*(minutes?|mins?)\b/)
  if (minutes && Number(minutes[1]) > 3) return true
  return /\b(full|whole|entire)\s+(talk|episode|interview|keynote|podcast|lecture|speech|video)\b/.test(t)
}

/** Words that only say "make a video of this": with nothing else, the pasted link IS the subject. */
const ASK_WORDS = new Set(['make', 'create', 'do', 'build', 'generate', 'produce', 'turn', 'into', 'a', 'an', 'the', 'me', 'us', 'please', 'pls', 'can', 'could', 'you', 'i', 'want', 'need', 'video', 'carousel', 'reel', 'about', 'on', 'of', 'for', 'this', 'that', 'it', 'post', 'tweet', 'here', 'story', 'news',
  // ENG-1317 — editing words name no topic either (staging, 15 Oct: "make a reel from this video, cut to the part that
  // tells the story: <link>" sent the model's paraphrase "Cut the supplied a16z video…" to research, which found nothing).
  'from', 'cut', 'clip', 'trim', 'to', 'part', 'bit', 'moment', 'section', 'segment', 'tells', 'tell', 'best', 'just', 'its', 'where'])

/**
 * The operator asked for a video of the link itself ("a video carousel about this <link>"): their
 * words, links removed, name no topic of their own. The link is then the story (a pasted URL is the
 * source, never a search for the model's paraphrase of it). PURE.
 */
export function linkIsTheSubject(message: string, links: readonly string[]): boolean {
  // One X post only: several links are one story each (the model names them), and an Instagram or
  // TikTok post cannot be read for its words (it stays the clip of the story the model named).
  if (links.length !== 1 || !/^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\//i.test(links[0])) return false
  // Only that link is set aside: any other link (an article) is a topic of its own. Any word in any
  // script that is not an ask or editing word ("make", "about this", "cut to the part") is a topic too.
  const rest = message.split(links[0]).join(' ').toLowerCase()
  const words = rest.split(/[^\p{L}\p{N}':\/.]+/u).map((w) => w.replace(/[:.']+$/, '')).filter(Boolean)
  return words.length > 0 && words.every((w) => ASK_WORDS.has(w))
}

export async function executeMakeStyledVideo(
  args: Record<string, unknown>,
  scope: { workspaceId: string; actorUserId: string },
  service: SupabaseClient,
  providerIdempotencyKey: string,
  conversationId: string | null,
  taskId?: string | null,
  deps: { dispatch?: typeof dispatchStyledVideo } = {},
): Promise<ToolResult> {
  const askedSlides = typeof args.slides_from_video === 'number' && Number.isFinite(args.slides_from_video)
  // Slides from one video with no format named is a carousel (it is the only format that has them).
  const format = args.format === 'carousel' || (args.format == null && askedSlides) ? 'carousel' : 'reel'
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')
  const listed = Array.isArray(args.stories) ? (args.stories as unknown[]).map(text).filter(Boolean) : []
  const story = text(args.story)
  let stories = listed.length ? listed : story ? [story] : []
  let brief = text(args.brief)
  let count = typeof args.story_count === 'number' && Number.isFinite(args.story_count) ? Math.floor(args.story_count) : undefined
  // A video carousel tells several stories: one sentence alone ("the top five tech stories this week"),
  // or one beside a brief (staging, 13 Oct: the model sent both), is the ask to pick them — never a
  // single story researched for five pages.
  if (format === 'carousel' && stories.length === 1) {
    brief ||= stories[0]
    count ??= countInAsk(brief)
    stories = []
  }
  if (format === 'reel' && stories.length > 1) {
    return { success: false, error: 'A reel tells one story. For several stories make a video carousel (format "carousel"), or one reel per story.' }
  }
  if (stories.length > STYLED_MAX_STORIES || (count ?? 0) > STYLED_MAX_STORIES) {
    return { success: false, error: `A video carousel fits at most ${STYLED_MAX_STORIES} stories (Instagram holds 10 pages with the cover and the end card). Pick the ${STYLED_MAX_STORIES} that matter most.` }
  }

  // One row per tool call: a replayed call finds its own request (and its one charge),
  // before the links are read: its own row has taken them by then.
  const reelId = dedupeUuidFromIdempotencyKey(providerIdempotencyKey)
  const { data: existing } = await service.from('editorial_reels').select('id, status').eq('id', reelId).maybeSingle()
  if (existing) return { success: true, data: { reelId, status: (existing as { status: string }).status, note: STYLED_PLANNING_NOTE } }

  // ENG-1236 — the operator's OWN message is read here: a video link in it is a clip to use, never searched for.
  const turn = taskId ? await readTurnMessage(service, taskId, scope.workspaceId) : null
  if (turn?.readFailed) {
    return { success: false, error: 'The operator\'s message could not be read, so nothing was started or charged. Try make_reel again.' }
  }
  // ENG-1236 — the same rules as a plain chat reel: each link of this message makes one video (a reel
  // takes the one the model named or the next unused one; a carousel every unused one, a page each),
  // an earlier link only once the operator answered our question about it, never a link nobody pasted.
  // Andre, 15 Oct — with long videos on, any pasted YouTube video is footage: only its moment is cut.
  const messageLinks = turn ? pastedVideoLinks(turn.message, { youtubeShorts: true, youtubeVideos: longVideosEnabled() }) : []
  // Staging, 15 Oct — a YouTube link the operator pasted was sent as a style reference and refused, and
  // the answer confused them. With long videos off, a YouTube link is not footage (its length cannot be
  // checked first, and long ones are not downloaded): said plainly, before anything is started or charged.
  if (turn && !messageLinks.length && youtubeLinkIn(turn.message)) {
    return { success: false, error: 'Nothing was started or charged: a YouTube video link cannot be used as footage yet (long YouTube videos cannot be downloaded, and a link\'s length cannot be checked first); only YouTube Shorts links can. Tell the operator that in one line; never treat the link as a style or reference. Ask them for a YouTube Shorts link, or the same clip on X, TikTok or Instagram, or, if they named a story, offer to search for a clip of it instead.' }
  }
  // V11 — a link to copy the look of is a style for this video, never one of its clips or sources.
  const offered = text(args.reference_url) || null
  // A reference nobody pasted is ignored, never refused (staging, 13 Oct: "in the A47 News style" was
  // sent as reference_url and refused 15 times in a row; the model retried the same call each time).
  // It is still never used: only a link in the operator's own message can be a reference.
  const offeredReference = offered && turn?.message.includes(offered.replace(/\/+$/, '')) ? offered : null
  // Spotted from the words only when the model named no style of its own (a named style wins).
  const referenceUrl = turn && (offeredReference || !text(args.style)) ? referenceLink(turn.message, messageLinks, offeredReference, text(args.post_url) || null) : null
  // A link of the operator's message that their words do not make a style is footage, not refused.
  const offeredIsTheirs = offeredReference ? messageLinks.some((l) => postKey(l) === postKey(offeredReference)) : false
  if (offeredReference && !referenceUrl && !offeredIsTheirs) {
    return { success: false, error: 'Nothing was started or charged: a reference must be ONE Instagram, TikTok or X post (a carousel post for a video carousel), not a profile, a YouTube video or another site. Ask the operator for a post link of the look; do not call make_reel again with this link.' }
  }
  const referenceKey = referenceUrl ? postKey(referenceUrl) : null
  const turnLinks = messageLinks.filter((l) => postKey(l) !== referenceKey)
  const offeredClip = text(args.post_url) && postKey(text(args.post_url)) !== referenceKey ? text(args.post_url) : null
  let pastedUrls: string[]
  if (format === 'reel') {
    const choice = await chooseTurnLink(service, { offeredUrl: offeredClip, turn, turnLinks, conversationId, taskId })
    if ('refusal' in choice) return choice.refusal
    pastedUrls = choice.postUrl ? [choice.postUrl] : []
  } else {
    pastedUrls = turn && turnLinks.length ? await unusedTurnLinks(service, conversationId, turn.createdAt, turnLinks) : []
  }
  // ENG-1297 — slides cut from ONE video: the link is this message's, or (a follow-up such as "make
  // it longer") the one an earlier video of this conversation was made from — never one nobody pasted.
  // A count of slides sent with a REEL is ignored, never refused (staging, 15 Oct: carried over from the
  // carousel asked just before, the same call was refused 15 times in a row; the model never dropped it).
  const slides = format === 'carousel' && askedSlides ? Math.floor(args.slides_from_video as number) : null
  // ENG-1326 — the operator's words describe the slides only in the message that carries the video.
  let slidesLinkInMessage = false
  let slidesFind = ''
  if (slides !== null) {
    if (slides < STYLED_MOMENT_SLIDES.min || slides > STYLED_MOMENT_SLIDES.max) return { success: false, error: `A carousel from one video has ${STYLED_MOMENT_SLIDES.min} to ${STYLED_MOMENT_SLIDES.max} slides.` }
    const fromMessage = offeredClip ? turnLinks.find((l) => postKey(l) === postKey(offeredClip)) : turnLinks[0]
    const url = fromMessage ?? (offeredClip ? await earlierVideoLink(service, conversationId, offeredClip) : null)
    // ENG-1326 (Andre, 15 Oct) — "find Garry Tan's YC talk and make a carousel of it": no link, the video
    // is searched for (YouTube and X) and shown in the plan to confirm.
    slidesFind = url ? '' : text(args.find_video).slice(0, 300)
    if (slidesFind && !longVideosEnabled() && isLongTalk(`${slidesFind} ${turn?.message ?? ''}`)) {
      return { success: false, error: 'Nothing was started or charged: the video they want is a long talk, and long videos cannot be used yet. Tell them that in one line, and ask them to paste a link to a shorter cut of it (a clip on X, TikTok or Instagram, or a YouTube Short).' }
    }
    // The message that names the video (its link, or what to find) says what the slides are about.
    slidesLinkInMessage = Boolean(fromMessage) || Boolean(slidesFind)
    if (!url && !slidesFind) return { success: false, error: 'Nothing was started or charged: say which video to cut the slides from. Ask the operator to paste its link (YouTube, Instagram, TikTok or X), pass in post_url the link an earlier video in this chat was made from, or, when they named a particular video with no link, describe it in find_video.' }
    // ENG-1326 (Andre, 15 Oct) — a long YouTube video's slides are cut from its transcript's moments (up
    // to 3 hours); only while long videos are on (with them off, none can be downloaded).
    if (url && youtubeLinkIn(url) && !longVideosEnabled()) return { success: false, error: 'Nothing was started or charged: long YouTube videos cannot be used yet. Tell the operator that in one line, and ask for a YouTube Shorts link or the same video on Instagram, TikTok or X.' }
    pastedUrls = url ? [url] : []
  }
  // Andre, 15 Oct — a particular existing video to FIND (no link): searched for and shown in the plan,
  // never researched as news (staging: "find that 2-hour Garry Tan video…" was researched and failed).
  // Staging, 15 Oct — a pasted YouTube video (a talk) is its own source in the same way: its words name
  // the moment to cut ("Garry Tan's best advice for founders"), never a story to research (it was
  // researched, found no articles, and the reel failed before the video was read).
  const pastedTalk = format === 'reel' && slides === null && pastedUrls.length === 1 && youtubeLinkIn(pastedUrls[0])
  // ENG-1333 (Andre, 16 Oct) — "a reel about X" is always a news story: find_video only when the
  // operator asked to find a particular video (staging: "create a video reel about opus 5.5" was sent as
  // find_video "Opus 5.5 launch video" and found an unrelated demo, with no news research).
  const askedToFind = Boolean(turn && asksToFindVideo(turn.message))
  if (!askedToFind && text(args.find_video) && !stories.length && !brief && !pastedUrls.length) stories = [text(args.find_video).slice(0, 300)]
  const findVideo = pastedTalk
    ? (stories[0] || brief || text(args.find_video) || 'the best moment of this video').slice(0, 300)
    : format === 'reel' && !pastedUrls.length && slides === null && askedToFind ? text(args.find_video).slice(0, 300) : ''
  // Andre, 15 Oct — a long talk (hours) cannot be cut yet (long YouTube videos are off: the downloader
  // offers no usable copy). Ask for a shorter cut's link instead of searching, before any charge.
  if (findVideo && !longVideosEnabled() && isLongTalk(`${findVideo} ${turn?.message ?? ''}`)) {
    return { success: false, error: 'Nothing was started or charged: the video they want is a long talk, and long videos cannot be used yet. Tell them that in one line, and ask them to paste a link to a shorter cut of it (a clip on X, TikTok or Instagram, or a YouTube Short); then make the reel from that link with post_url.' }
  }
  if (findVideo) {
    stories = []
    brief = ''
  }
  // "A video about this <link>": the link is the story. The model's paraphrase of it ("the operator's
  // linked X post") is never researched (production, 14 Oct: it was searched for and nothing was found).
  const storyLink = slides === null && !pastedTalk && pastedUrls.length && turn && linkIsTheSubject(turn.message, messageLinks) ? pastedUrls[0] : null
  // ENG-1326 — what the operator wants the slides to be about ("his best advice for founders"): the
  // storyboard's focus, never a story to research.
  // A follow-up ("make it longer") is not what the slides are about (review of #1750).
  const momentsFocus = slides !== null ? (stories[0] || brief || (slidesLinkInMessage ? turn?.message.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim() : '') || '').slice(0, 300) : ''
  if (storyLink || slides !== null) {
    stories = []
    brief = ''
  }
  if (!stories.length && !brief && !pastedUrls.length && !findVideo && !slidesFind) {
    return { success: false, error: 'Say what the video is about: a story, several stories, or a brief such as "the top 5 tech stories this week".' }
  }
  // A reel tells one story, also when it is picked from a brief (no research is paid for stories it drops).
  const storyCount = format === 'reel' || storyLink || slides !== null ? 1 : stories.length || Math.max(1, Math.min(STYLED_MAX_STORIES, count ?? 5))
  const videoPages = heldVideoPages(format, storyCount, slides ?? undefined)
  // ENG-1330 (Andre, 16 Oct) — a very-high-quality YouTube video, its price agreed in this chat: $1.50 a
  // slide. Only when THIS chat asked that price for THIS video (review of #1758: the model's flag alone
  // charged a 1080p video $1.50 a slide); otherwise the usual price, and the plan step checks and asks.
  const asked = args.confirm_high_quality === true && slides !== null && pastedUrls[0] && youtubeLinkIn(pastedUrls[0])
    ? await heavyPriceAsked(service, conversationId, pastedUrls[0])
    : null
  const heavy = asked !== null
  const pageCents = heavy ? STYLED_VIDEO_HEAVY_PAGE_CENTS : STYLED_VIDEO_PAGE_CENTS
  const cents = styledVideoCents(videoPages, pageCents)

  // Held BEFORE any vendor spend; settled down or refunded later, once.
  const metered = await chargeAgentTool(service, {
    workspaceId: scope.workspaceId,
    actorUserId: scope.actorUserId,
    taskId: taskId ?? undefined,
    kind: 'reel',
    cents,
    dedupeId: reelId,
    description: `Style-matched ${format} (make_reel), up to ${videoPages} video page${videoPages === 1 ? '' : 's'}${heavy ? ' at $1.50 a page (very-high-quality video, agreed in chat)' : ''}`,
  })
  if (!metered.ok) return { success: false, error: metered.error }

  const request: StyledRequest = {
    version: 1,
    format,
    stories,
    ...(brief && !stories.length ? { brief, storyCount } : {}),
    pastedUrls,
    ...(storyLink ? { storyLink } : {}),
    ...(findVideo ? { findVideo } : {}),
    ...(slides !== null ? { moments: { url: pastedUrls[0] ?? '', slides, subtitles: [], ...((momentsFocus || asked?.focus) ? { focus: momentsFocus || asked?.focus } : {}), ...(slidesFind ? { find: slidesFind } : {}), ...(heavy ? { highQuality: 'confirmed' as const } : {}) } } : {}),
    subtitles: args.subtitles !== false,
    styleName: text(args.style) || null,
    ...(referenceUrl ? { referenceUrl } : {}),
    hold: { videoPages, cents, ...(heavy ? { pageCents } : {}) },
    plan: { status: 'researching', pages: [], dropped: [] },
    made: [],
  }
  try {
    await insertChatReel(service, {
      id: reelId,
      workspaceId: scope.workspaceId,
      requestedBy: scope.actorUserId,
      conversationId,
      taskId: taskId ?? null,
      sourcePostUrl: pastedUrls[0] ?? '',
      platform: 'x',
      account: '',
      // The link it took is recorded, so another video of this turn takes the next one.
      chatRequest: { story: stories[0] ?? (brief || findVideo || null), postUrl: pastedUrls[0] ?? null, style: request.styleName, ...(referenceUrl ? { reference: referenceUrl } : {}) },
      chatCharge: metered.charge,
      chatStage: 'planning',
      styled: request as unknown as Record<string, unknown>,
    })
  } catch (error) {
    console.error('[make_reel:styled] the request could not be recorded', { reelId, error: (error as Error).message })
    // An error can come back from an insert that went through: the row decides (its own life refunds it).
    const { data: landed } = await service.from('editorial_reels').select('id').eq('id', reelId).maybeSingle()
    if (!landed) {
      const refunded = metered.charge.alreadyCharged ? false : await refundWorkspaceCharge(service, metered.charge, 'Style-matched video refund — not recorded').catch(() => false)
      if (!refunded) {
        await reportOpsAlert(service, {
          kind: 'refund_failure',
          dedupeKey: `styled-video:${reelId}`,
          message: 'A style-matched video could not be recorded and its charge may not have been given back. Check the client\'s usage.',
          context: { reelId, chargedTo: metered.charge.chargedTo, cents: metered.charge.cents, usageRef: metered.charge.usageRef },
        }).catch(() => undefined)
      }
      return { success: false, error: refunded ? 'The video could not be started, and its charge was given back. Try again.' : 'The video could not be started. The team has been told to check its charge.' }
    }
  }
  const handed = await (deps.dispatch ?? dispatchStyledVideo)(reelId, 'plan').catch(() => ({ started: [], failed: [reelId] }))
  const from = (pastedUrls.length ? ` It uses the ${pastedUrls.length === 1 ? 'video link' : `${pastedUrls.length} video links`} in the operator's message as footage.` : '')
    + (referenceUrl ? ` It copies the LOOK of ${referenceUrl} (a style only, not footage or a source); once the video is made, its card offers "Save this look" to keep it in the brand's video styles.` : '')
  return {
    success: true,
    data: {
      reelId,
      status: 'started',
      format,
      heldCents: cents,
      note: `${STYLED_PLANNING_NOTE}${from}${handed.started.length > 0 ? '' : ' (It starts within a couple of minutes.)'}`,
    },
  }
}

/**
 * ENG-1297 — the link of a video already made in this conversation (a follow-up such as "make it
 * longer" names no link of its own): it was the operator's, pasted earlier. Null when no earlier
 * video of this conversation was made from it.
 */
/**
 * ENG-1330 — the earlier request of this conversation that stopped to ask the 4K price for this video
 * (its focus carried over to the "yes"); null when none did.
 */
async function heavyPriceAsked(service: SupabaseClient, conversationId: string | null, url: string): Promise<{ focus?: string } | null> {
  if (!conversationId) return null
  const { data } = await service.from('editorial_reels').select('styled').eq('conversation_id', conversationId).eq('status', 'failed').limit(50)
  const key = postKey(url)
  for (const row of (data ?? []) as Array<{ styled?: { moments?: { url?: unknown; heavyAsked?: unknown; focus?: unknown } } | null }>) {
    const m = row.styled?.moments
    if (typeof m?.heavyAsked === 'number' && typeof m.url === 'string' && postKey(m.url) === key) return typeof m.focus === 'string' && m.focus ? { focus: m.focus } : {}
  }
  return null
}

async function earlierVideoLink(service: SupabaseClient, conversationId: string | null, offered: string): Promise<string | null> {
  if (!conversationId) return null
  const { data } = await service.from('editorial_reels').select('chat_request, styled').eq('conversation_id', conversationId).limit(50)
  const key = postKey(offered)
  // Only links the operator PASTED (a chat reel's `postUrl`, a styled video's pasted links): never a
  // clip a search found (review of #1696: that one sits in `source_post_url`).
  for (const row of (data ?? []) as Array<{ chat_request?: { postUrl?: unknown } | null; styled?: { pastedUrls?: unknown; storyLink?: unknown; moments?: { url?: unknown } } | null }>) {
    const used = [row.chat_request?.postUrl, row.styled?.storyLink, row.styled?.moments?.url, ...(Array.isArray(row.styled?.pastedUrls) ? row.styled.pastedUrls : [])]
    const match = used.find((u): u is string => typeof u === 'string' && u !== '' && postKey(u) === key)
    if (match) return match
  }
  return null
}
