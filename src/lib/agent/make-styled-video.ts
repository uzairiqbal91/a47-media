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
import { asksForTrailer, highlightLimitSeconds, HIGHLIGHT_MOMENTS, TRAILER, trailerCutsSeconds } from '@/lib/clip-reel/highlight-reel'
import { dispatchStyledVideo } from '@/lib/clip-reel/reel-dispatch'
import { STYLED_MAX_STORIES, STYLED_MOMENT_SLIDES, heldVideoPages, type StyledRequest } from '@/lib/clip-reel/styled-request'
import { layoutPartsArg } from '@/lib/clip-reel/reel-layout-parts'
import { reportOpsAlert } from '@/lib/ops/report-ops-alert'
import { styledVideoCents } from '@/lib/usage/prices'
import { chargeAgentTool, refundWorkspaceCharge } from '@/lib/usage/workspace-billing'
import { longVideosEnabled } from '@/lib/ingest/youtube-clips'

import { askWhichVideo, chooseTurnLink, earlierLinkSettled, ignoredLinksSentence, latestEarlierVideoLink, madeUpLinks, pastedState, pastedVideoLinks, postKey, readTurnMessage, recordEarlierLinkAsked, unusedTurnLinks, type ToolResult } from './make-reel-tool'
import { cutMarker, cutWindowIn, explicitWindow } from '@/lib/ingest/youtube-moment'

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

/**
 * The operator asked for a reel ("a video reel about…", "make a reel from this clip"), not slides or a
 * carousel. Links are left out: an Instagram link's `/reel/` names the source, never the ask. PURE.
 */
export function asksForReel(text: string): boolean {
  const t = text.replace(/https?:\/\/\S+/g, ' ').toLowerCase()
  return /\breels?\b/.test(t) && !/\b(?:carousels?|slides?)\b/.test(t)
}

/** The operator's own words ask for slides ("6 slides of it", "a slideshow-style carousel of slides"). PURE. */
function mentionsSlides(text: string): boolean {
  return /\bslides?\b/.test(text.replace(/https?:\/\/\S+/g, ' ').toLowerCase())
}

/** A talk, episode or keynote that runs long ("the 2-hour talk", "the full podcast", "a 45-minute keynote"). PURE. */
export function isLongTalk(text: string): boolean {
  const t = text.toLowerCase()
  if (/\b\d+(\.\d+)?\s*-?\s*(hours?|hrs?)\b/.test(t) || /\b(an?|one|two|three)\s*-?\s*hours?\b/.test(t)) return true
  const minutes = t.match(/\b(\d{1,3})\s*-?\s*(minutes?|mins?)\b/)
  if (minutes && Number(minutes[1]) > 3) return true
  return /\b(full|whole|entire)\s+(talk|episode|interview|keynote|podcast|lecture|speech|video)\b/.test(t)
}

const X_POST = /^https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\//i

/** Words that only say "make a video of this": with nothing else, the pasted link IS the subject. */
const ASK_WORDS = new Set(['make', 'create', 'do', 'build', 'generate', 'produce', 'turn', 'into', 'a', 'an', 'the', 'me', 'us', 'please', 'pls', 'can', 'could', 'you', 'i', 'want', 'need', 'video', 'carousel', 'reel', 'about', 'on', 'of', 'for', 'this', 'that', 'it', 'post', 'tweet', 'here', 'story', 'news',
  // ENG-1317 — editing words name no topic either (staging, 15 Oct: "make a reel from this video, cut to the part that
  // tells the story: <link>" sent the model's paraphrase "Cut the supplied a16z video…" to research, which found nothing).
  'from', 'cut', 'clip', 'trim', 'to', 'part', 'bit', 'moment', 'section', 'segment', 'tells', 'tell', 'best', 'just', 'its', 'where',
  // ENG-1599 — footage words name no topic either (production, 22 Oct: "make a reel from this video, using the whole clip").
  'use', 'using', 'keep', 'whole', 'entire', 'full', 'footage', 'as', 'and', 'with'])

/**
 * The operator asked for a video of the link itself ("a video carousel about this <link>"): their
 * words, links removed, name no topic of their own. The link is then the story (a pasted URL is the
 * source, never a search for the model's paraphrase of it). PURE.
 */
export function linkIsTheSubject(message: string, links: readonly string[]): boolean {
  // One X post only: several links are one story each (the model names them), and an Instagram or
  // TikTok post cannot be read for its words (it stays the clip of the story the model named).
  if (links.length !== 1 || !X_POST.test(links[0])) return false
  // Only that link is set aside: any other link (an article) is a topic of its own. Any word in any
  // script that is not an ask or editing word ("make", "about this", "cut to the part") is a topic too.
  const rest = message.split(links[0]).join(' ').toLowerCase()
  const words = rest.split(/[^\p{L}\p{N}':\/.]+/u).map((w) => w.replace(/[:.']+$/, '')).filter(Boolean)
  return words.length > 0 && words.every((w) => ASK_WORDS.has(w))
}

/** ENG-1380 — the operator asked for a highlight reel ("a highlight reel from this video", "the highlights of this clip"). PURE. */
export function asksForHighlightReel(message: string): boolean {
  const t = message.replace(/https?:\/\/\S+/g, ' ').toLowerCase()
  return /\bhighlights?\s+(?:reels?|videos?|clips?|cuts?)\b/.test(t) || /\bhighlights\s+(?:of|from)\b/.test(t)
}

/** Words that point at the operator's own video, never at a topic ("the operator's linked X video"). */
const THEIR_VIDEO_WORDS = new Set(['operator', 'operators', "operator's", 'user', "user's", 'linked', 'pasted', 'provided', 'supplied', 'shared', 'given', 'sent', 'earlier', 'saved'])
const VIDEO_ONLY_WORDS = new Set([...ASK_WORDS, ...THEIR_VIDEO_WORDS, 'highlight', 'highlights', 'with', 'by', 'in', 'link', 'url', 'x', 'twitter', 'instagram', 'tiktok', 'youtube', 'their'])

/**
 * ENG-1380 — the model's "story" only describes the operator's video ("A highlight reel from the
 * operator's linked X video"): no topic of its own, so researching it as news can only fail
 * (production, 16 and 18 Oct). PURE.
 */
export function storyOnlyDescribesTheirVideo(story: string): boolean {
  const words = wordsOf(story)
  return words.some((w) => THEIR_VIDEO_WORDS.has(w)) && words.every((w) => VIDEO_ONLY_WORDS.has(w))
}

const TRAILER_WORDS = new Set(['teaser', 'teasers', 'trailer', 'trailers', 'promo', 'sizzle', 'hype', 'quick', 'fast', 'paced', 'cuts', 'cut', 'clips', 'clip', 'short', 'snappy', 'episode', 'podcast', 'interview', 'talk', 'video', 'reel', 'of', 'the', 'a', 'an', 'this', 'that', 'from', 'for', 'second', 'seconds', '30'])

/** ENG-1835 — the model's "story" only names the trailer of their video ("Teaser of the clip"): no news of its own. PURE. */
export function storyOnlyAsksForATrailer(story: string): boolean {
  const words = wordsOf(story)
  return words.length > 0 && words.every((w) => VIDEO_ONLY_WORDS.has(w) || TRAILER_WORDS.has(w))
}

function wordsOf(text: string): string[] {
  return text.toLowerCase().replace(/’/g, "'").split(/[^\p{L}\p{N}']+/u).map((w) => w.replace(/^'+|'+$/g, '')).filter(Boolean)
}

/** Words that make a clause an instruction about the operator's video, not a topic. */
const FOOTAGE_WORDS = new Set([...THEIR_VIDEO_WORDS, 'footage', 'clip', 'video', 'reel', 'whole', 'entire', 'keep', 'use', 'using', 'link', 'url'])

/**
 * ENG-1599 — the model's story without the clauses that only say how to use the operator's video
 * (production, 22 Oct: "Dubai's new 2026-27 sports events calendar; use the operator's linked video as
 * footage and keep the whole clip" was researched as written and found nothing). Empty when no clause
 * names a topic. PURE.
 */
export function storyTopic(story: string): string {
  // Clauses at even places, the separators before them at odd ones ("1,000" is never split).
  const parts = story.split(/(\s*(?:;|,(?=\s)|[()]|\s[–—-]\s)\s*)/)
  // A clause goes only when it is ABOUT the footage: "EU fines Meta, X" keeps its "X".
  const aboutFootage = (clause: string) => {
    const words = wordsOf(clause)
    return words.some((w) => FOOTAGE_WORDS.has(w)) && words.every((w) => VIDEO_ONLY_WORDS.has(w))
  }
  let kept = ''
  let dropped = false
  for (let i = 0; i < parts.length; i += 2) {
    if (aboutFootage(parts[i])) { dropped = true; continue } // with the separator before it
    kept += (i > 0 ? parts[i - 1] : '') + parts[i]
  }
  // Nothing to drop: the story as the model wrote it.
  if (!dropped) return story.trim()
  // A bracket whose partner went with a dropped clause goes too.
  const open: number[] = []
  const unpaired = new Set<number>()
  for (const [i, c] of [...kept].entries()) {
    if (c === '(') open.push(i)
    else if (c === ')') { if (open.length) open.pop(); else unpaired.add(i) }
  }
  for (const i of open) unpaired.add(i)
  return [...kept].filter((_, i) => !unpaired.has(i)).join('').replace(/^[\s;,–—-]+|[\s;,–—-]+$/g, '')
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
  const text = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

  const askedSlides = typeof args.slides_from_video === 'number' && Number.isFinite(args.slides_from_video)
  // Slides from one video with no format named is a carousel (it is the only format that has them),
  // but only when the operator did not ask for a reel and either there is a video to cut or their words
  // ask for slides ("now make 6 slides of it": the carousel's refusal then asks for the link). ENG-1336
  // (production, 16 Oct): "make a video reel about the latest Formula 1 race result" came with a
  // slide count and no link; it was refused 14 times in a row and the operator got no reply.
  const message = turn?.message ?? ''
  const slidesHaveAVideo = Boolean(messageLinks.length || text(args.post_url) || text(args.find_video))
  const format = args.format === 'carousel'
    || (args.format == null && askedSlides && !asksForReel(message) && (slidesHaveAVideo || mentionsSlides(message)))
    ? 'carousel'
    : 'reel'
  // ENG-1599 — only the words that name a topic are researched, never the footage instructions; a story
  // with none ("make a reel from the operator's linked video") stays as it is, to say it describes their video.
  const topicOnly = (s: string) => storyTopic(s) || s
  const listed = Array.isArray(args.stories) ? (args.stories as unknown[]).map(text).filter(Boolean).map(topicOnly) : []
  const story = topicOnly(text(args.story))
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
  // ENG-1890 (staging, 4 Nov) — "try again, same style reel as before": the reference was pasted a
  // message earlier, so it was dropped with no word to anyone, and the agent told the operator the
  // reel copied a look it did not. A reference an earlier video of THIS chat already copied was the
  // operator's (the server checked their words then): it carries over when the model sends it again.
  const carriedReference = offered && !offeredReference && !text(args.style) ? await earlierReferenceLink(service, conversationId, offered) : null
  const referenceUrl = carriedReference
    ?? (turn && (offeredReference || !text(args.style)) ? referenceLink(turn.message, messageLinks, offeredReference, text(args.post_url) || null) : null)
  // A link of the operator's message that their words do not make a style is footage, not refused.
  const offeredIsTheirs = offeredReference ? messageLinks.some((l) => postKey(l) === postKey(offeredReference)) : false
  if (offeredReference && !referenceUrl && !offeredIsTheirs) {
    return { success: false, error: 'Nothing was started or charged: a reference must be ONE Instagram, TikTok or X post (a carousel post for a video carousel), not a profile, a YouTube video or another site. Ask the operator for a post link of the look; do not call make_reel again with this link.' }
  }
  const referenceKey = referenceUrl ? postKey(referenceUrl) : null
  const turnLinks = messageLinks.filter((l) => postKey(l) !== referenceKey)
  const offeredClip = text(args.post_url) && postKey(text(args.post_url)) !== referenceKey ? text(args.post_url) : null
  let pastedUrls: string[]
  let fromEarlierMessage = false
  if (format === 'reel') {
    const choice = await chooseTurnLink(service, { offeredUrl: offeredClip, turn, turnLinks, conversationId, taskId, workspaceId: scope.workspaceId })
    if ('refusal' in choice) return choice.refusal
    pastedUrls = choice.postUrl ? [choice.postUrl] : []
  } else if (turnLinks.length || !offeredClip || askedSlides) {
    pastedUrls = turn && turnLinks.length ? await unusedTurnLinks(service, conversationId, turn.createdAt, turnLinks) : []
  } else {
    // ENG-1348 — "make a video carousel about that": no link in this message, the one the operator
    // pasted EARLIER. The reel's rule (ENG-1236): used once they answered our question about that very
    // link, nothing started or charged before; a link nobody pasted is ignored.
    const choice = await chooseTurnLink(service, { offeredUrl: offeredClip, turn, turnLinks, conversationId, taskId, workspaceId: scope.workspaceId, made: 'video carousel' })
    if ('refusal' in choice) return choice.refusal
    pastedUrls = choice.postUrl ? [choice.postUrl] : []
    fromEarlierMessage = pastedUrls.length > 0
  }
  // The links the operator's words are read against: this message's, else the earlier one chosen above.
  const subjectLinks = messageLinks.length || format === 'reel' ? messageLinks : pastedUrls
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
    let url = fromMessage ?? (offeredClip ? await earlierVideoLink(service, conversationId, offeredClip) : null)
    // ENG-1348 (staging, 20 Oct: "make a video carousel about that" was sent as 7 slides of the post the
    // operator pasted a message before, and refused) — a link they pasted EARLIER, no video made from it
    // yet: the reel's rule (ENG-1236), used once they answered our question about it, nothing before.
    if (!url && offeredClip && !turnLinks.length) {
      const choice = await chooseTurnLink(service, { offeredUrl: offeredClip, turn, turnLinks, conversationId, taskId, workspaceId: scope.workspaceId, made: 'video carousel' })
      if ('refusal' in choice) return choice.refusal
      url = choice.postUrl
    }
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
  // ENG-1380 (production, 16 and 18 Oct) — a highlight reel of a pasted X, Instagram or TikTok video, or
  // one whose "story" only describes that video, is made from the video alone, as a pasted YouTube video
  // is: its caption and what is said in it write the words, and nothing is researched as news. "A video
  // about this <X post>" still reads the post as its story (below); a news story with a clip is unchanged.
  const pastedClipIsTheStory = format === 'reel' && slides === null && pastedUrls.length === 1 && !pastedTalk
    && !(turn && linkIsTheSubject(turn.message, messageLinks))
    && (asksForHighlightReel(message) || storyOnlyDescribesTheirVideo(stories[0] || brief)
      // ENG-1835 — a trailer of their clip only when no news story of its own came with it (review).
      || (asksForTrailer(message) && [...stories, brief].every((s) => !s || storyOnlyAsksForATrailer(s))))
  // ENG-1333 (Andre, 16 Oct) — "a reel about X" is always a news story: find_video only when the
  // operator asked to find a particular video (staging: "create a video reel about opus 5.5" was sent as
  // find_video "Opus 5.5 launch video" and found an unrelated demo, with no news research).
  const askedToFind = Boolean(turn && asksToFindVideo(turn.message))
  if (!askedToFind && text(args.find_video) && !stories.length && !brief && !pastedUrls.length) stories = [text(args.find_video).slice(0, 300)]
  const findVideo = pastedTalk || pastedClipIsTheStory
    ? (stories[0] || brief || text(args.find_video) || 'the best moment of this video').slice(0, 300)
    : format === 'reel' && !pastedUrls.length && slides === null && askedToFind ? text(args.find_video).slice(0, 300) : ''
  // Andre, 15 Oct — a long talk (hours) cannot be cut yet (long YouTube videos are off: the downloader
  // offers no usable copy). Ask for a shorter cut's link instead of searching, before any charge.
  if (findVideo && !pastedClipIsTheStory && !longVideosEnabled() && isLongTalk(`${findVideo} ${turn?.message ?? ''}`)) {
    return { success: false, error: 'Nothing was started or charged: the video they want is a long talk, and long videos cannot be used yet. Tell them that in one line, and ask them to paste a link to a shorter cut of it (a clip on X, TikTok or Instagram, or a YouTube Short); then make the reel from that link with post_url.' }
  }
  if (findVideo) {
    stories = []
    brief = ''
  }
  // ENG-1834 — a window the operator named ("45:21 to 45:41") rides on the moment's words, so it is the
  // cut (`explicitWindow` in the downloader); the story's own words may have lost it (`storyTopic`).
  // Read from the OPERATOR's own words only (review of #2230: a story's clock range is not a cut).
  const namedWindow = pastedTalk && turn ? explicitWindow(turn.message.replace(/https?:\/\/\S+/g, ' ')) : null
  const findVideoAsked = findVideo && namedWindow && !cutWindowIn(findVideo)
    ? `${findVideo.slice(0, 280)} ${cutMarker(namedWindow)}`
    : findVideo
  // ENG-1341 (Andre, 16 Oct) — "a 60 secs max highlight reel of this video": its 3–5 strongest moments, on
  // any topic, joined in the order they happen inside the limit their words give (60 s at most), cut as a
  // one-video carousel's slides are, for the price of any chat reel (one video page). The video is the
  // operator's own link, or the one they asked to find.
  const highlightFind = askedToFind && !pastedUrls.length ? findVideo : ''
  // ENG-1835 (Aurum, 2 Nov: "a 30-second teaser … quick cuts of short clips that build hype" came back as one
  // long clip, twice) — a trailer or teaser of their video is a highlight reel cut fast: 6–8 cuts of 2–5 s,
  // music and sound effects under them, a "Watch the full episode" card; 30 s unless they say.
  const trailer = format === 'reel' && slides === null && asksForTrailer(message) && (pastedTalk || pastedClipIsTheStory || Boolean(highlightFind))
  const highlight = trailer || (format === 'reel' && slides === null && asksForHighlightReel(message) && (pastedTalk || pastedClipIsTheStory || Boolean(highlightFind)))
  const highlightFocus = highlight ? message.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300) : ''
  // "A video about this <link>": the link is the story. The model's paraphrase of it ("the operator's
  // linked X post") is never researched (production, 14 Oct: it was searched for and nothing was found).
  // ENG-1348 — answered in a NEW message ("yes, that one"), this turn's words are the answer, not the
  // ask: a brief that only describes their post ("the operator's linked X post") says it is the story.
  const asked = [...stories, brief].filter(Boolean)
  const earlierPostIsTheStory = fromEarlierMessage && X_POST.test(pastedUrls[0]) && asked.length > 0 && asked.every(storyOnlyDescribesTheirVideo)
  const storyLink = slides === null && !pastedTalk && pastedUrls.length && turn && (linkIsTheSubject(turn.message, subjectLinks) || earlierPostIsTheStory) ? pastedUrls[0] : null
  // ENG-1326 — what the operator wants the slides to be about ("his best advice for founders"): the
  // storyboard's focus, never a story to research.
  // A follow-up ("make it longer") is not what the slides are about (review of #1750).
  // A brief that only describes their video ("the saved X post") names no focus (ENG-1348).
  // ENG-2467 — the operator's own words, for the language a long video's slides are written in.
  const askedIn = message.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 300)
  const momentsFocus = slides !== null ? ([stories[0], brief].find((s) => s && !storyOnlyDescribesTheirVideo(s)) || (slidesLinkInMessage ? turn?.message.replace(/https?:\/\/\S+/g, ' ').replace(/\s+/g, ' ').trim() : '') || '').slice(0, 300) : ''
  if (storyLink || slides !== null) {
    stories = []
    brief = ''
  }
  // ENG-1380 — the 16 Oct "try again" came with no link and a story that only described the earlier
  // video; it was researched as news and failed. Said before any charge, never researched.
  if (!pastedUrls.length && !findVideo && slides === null && [...stories, brief].some((s) => s && storyOnlyDescribesTheirVideo(s))) {
    return { success: false, error: 'Nothing was started or charged: the story only describes the operator\'s video, not a news story, and no video link came with this call. If they pasted the video\'s link earlier in this chat, call make_reel again with that link in post_url; otherwise ask them to paste it. Never send a description of their video as the story.' }
  }
  // ENG-1834 — a reel with no video link in this call, while the operator pasted one EARLIER in this
  // chat: asked which (that video, or a search), never silently researched as news (production, 2 Nov:
  // twice, Aurum's podcast follow-up "go with the cut you propose" failed in news research). Once they
  // were asked about that very link, the model's choice stands (no link = they chose a search).
  // Asked ONCE per pasted link, and only for a link no video of this chat has used (review of #2230: a
  // "search" answer, or a later reel about another story, must never be asked the same question again).
  if (format === 'reel' && !pastedUrls.length && !findVideo && slides === null && turn) {
    const earlier = await latestEarlierVideoLink(service, { conversationId, before: turn.createdAt, youtubeVideos: longVideosEnabled() })
    if (earlier && !(await earlierLinkSettled(service, { conversationId, url: earlier.url, since: earlier.pastedAt }))) {
      await recordEarlierLinkAsked(service, { taskId, workspaceId: scope.workspaceId, url: earlier.url })
      return { success: false, data: { needsOperatorChoice: true }, error: askWhichVideo(earlier.url) }
    }
  }
  if (!stories.length && !brief && !pastedUrls.length && !findVideo && !slidesFind) {
    return { success: false, error: 'Say what the video is about: a story, several stories, or a brief such as "the top 5 tech stories this week".' }
  }
  // A reel tells one story, also when it is picked from a brief (no research is paid for stories it drops).
  const storyCount = format === 'reel' || storyLink || slides !== null ? 1 : stories.length || Math.max(1, Math.min(STYLED_MAX_STORIES, count ?? 5))
  const videoPages = heldVideoPages(format, storyCount, slides ?? undefined)
  const cents = styledVideoCents(videoPages)

  // Held BEFORE any vendor spend; settled down or refunded later, once.
  const metered = await chargeAgentTool(service, {
    workspaceId: scope.workspaceId,
    actorUserId: scope.actorUserId,
    taskId: taskId ?? undefined,
    kind: 'reel',
    cents,
    dedupeId: reelId,
    description: `Style-matched ${format} (make_reel), up to ${videoPages} video page${videoPages === 1 ? '' : 's'}`,
  })
  if (!metered.ok) return { success: false, error: metered.error }

  const request: StyledRequest = {
    version: 1,
    format,
    stories,
    ...(brief && !stories.length ? { brief, storyCount } : {}),
    pastedUrls,
    ...(storyLink ? { storyLink } : {}),
    ...(findVideoAsked ? { findVideo: findVideoAsked } : {}),
    ...(slides !== null ? { moments: { url: pastedUrls[0] ?? '', slides, subtitles: [], ...(momentsFocus ? { focus: momentsFocus } : {}), ...(askedIn ? { askedIn } : {}), ...(slidesFind ? { find: slidesFind } : {}) } } : {}),
    // Their own words guide the pick ("the best bits about the budget"); none, the strongest of the whole video.
    ...(highlight ? { moments: { url: pastedUrls[0] ?? '', slides: trailer ? TRAILER.max : HIGHLIGHT_MOMENTS.max, subtitles: [], highlight: trailer ? { maxSeconds: highlightLimitSeconds(message, TRAILER.defaultSeconds), trailer: true as const } : { maxSeconds: highlightLimitSeconds(message) }, ...(highlightFocus ? { focus: highlightFocus } : {}), ...(askedIn ? { askedIn } : {}), ...(highlightFind ? { find: highlightFind } : {}) } } : {}),
    subtitles: args.subtitles !== false,
    styleName: text(args.style) || null,
    ...(referenceUrl ? { referenceUrl } : {}),
    // ENG-1858 — a reel's parts in another layout (drawn only when it is made in a reel template).
    ...(format === 'reel' && layoutPartsArg(args.layout_parts).length ? { layoutParts: layoutPartsArg(args.layout_parts) } : {}),
    hold: { videoPages, cents },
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
    // ENG-1890 — a look link the operator pasted EARLIER that no video of this chat copied is not used:
    // said, so the agent never tells them the video copies it (a link nobody pasted is covered below).
    + (offered && !referenceUrl && (await pastedState(service, conversationId, offered).catch(() => 'unknown')) === 'pasted'
      ? ` The look link ${offered} was NOT used: it is not in this message, and no earlier video of this chat copied it. This video uses the brand's own video style. Do not say it copies that look; ask the operator to paste the link again in a new message if they want it.`
      : '')
    // ENG-1341 (staging, 20 Oct) — said, so the chat never tells the operator their limit is unconfirmed.
    + (request.moments?.highlight?.trailer
      ? ` It is a trailer: ${TRAILER.plannedMin}–${TRAILER.max} quick cuts of ${TRAILER.momentMinSeconds}–${TRAILER.momentMaxSeconds} seconds from across the whole video, in the order they are said, with their own sound, a music bed and a sound effect on each cut: ${trailerCutsSeconds(request.moments.highlight.maxSeconds)} seconds of cuts, then a "Watch the full episode" card.`
      : request.moments?.highlight ? ` It is a highlight reel: ${HIGHLIGHT_MOMENTS.min}–${HIGHLIGHT_MOMENTS.max} of the video's strongest moments, joined in the order they happen, ${request.moments.highlight.maxSeconds} seconds at most.` : '')
  return {
    success: true,
    data: {
      reelId,
      status: 'started',
      format,
      heldCents: cents,
      note: `${STYLED_PLANNING_NOTE}${from}${ignoredLinksSentence(await madeUpLinks(service, conversationId, [text(args.post_url), offered], [...pastedUrls, referenceUrl]))}${handed.started.length > 0 ? '' : ' (It starts within a couple of minutes.)'}`,
    },
  }
}

/**
 * ENG-1890 — the look an earlier video of this conversation copied (`styled.referenceUrl`), when it is
 * the link offered: it was accepted then from the operator's own words. Null otherwise, or unreadable.
 */
export async function earlierReferenceLink(service: SupabaseClient, conversationId: string | null, offered: string): Promise<string | null> {
  if (!conversationId) return null
  const key = postKey(offered)
  if (!key) return null
  const { data, error } = await service.from('editorial_reels').select('styled').eq('conversation_id', conversationId).limit(50)
  if (error) return null
  for (const row of (data ?? []) as Array<{ styled?: { referenceUrl?: unknown } | null }>) {
    const used = row.styled?.referenceUrl
    if (typeof used === 'string' && used !== '' && postKey(used) === key) return used
  }
  return null
}

/**
 * ENG-1297 — the link of a video already made in this conversation (a follow-up such as "make it
 * longer" names no link of its own): it was the operator's, pasted earlier. Null when no earlier
 * video of this conversation was made from it.
 */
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
