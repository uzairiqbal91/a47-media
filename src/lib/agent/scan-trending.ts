/**
 * ENG-482 — "what's trending on X right now", as a DISCOVERY tool.
 *
 * ── Discovery is not research, and this tool never becomes research ──
 * `research_topic`'s own schema refuses this shape ("Be concrete … not 'trending news'"). That is
 * not an oversight to route around: finding candidate topics and verifying one topic are different
 * operations. So this returns TOPIC STRINGS, the operator picks one, and `research_topic` verifies
 * it against non-social sources. The two hand off; neither absorbs the other.
 *
 * The handoff is also the only thing that can make a social finding publishable, and that is
 * enforced mechanically rather than by policy: `lib/net/social-hosts.ts` makes `verify-sources.ts`
 * reject a search-supplied candidate on a social host, and `content-class.ts` refuses to publish
 * content whose only sources are social.
 *
 * ⚠ THAT GUARANTEE ONLY HOLDS FOR HOSTS ACTUALLY ON THAT LIST, and it did not hold for Reddit —
 * the second platform this tool ships. `reddit.com` was absent, so a thread surfaced here could be
 * re-fetched, verified and cited as fact. `reddit.com` and `linkedin.com` were ADDED, which is the
 * safe direction: an entry makes a host LESS trusted. NEVER REMOVE one to "enable" a platform —
 * that re-opens the ENG-90 redirect hole. A new scannable platform needs BOTH an adapter here and
 * its host there, and `scan-trending.test.ts` fails if the two disagree.
 *
 * The platform host table below is the adapter half: it CHECKS that a link is on the platform the
 * operator asked about, and never grants a link any standing as a source.
 *
 * Accordingly the result carries no `article_id` and no `source_urls` — not as a naming convention
 * but so that no downstream caller can mistake a scan for research. `discussion_links` is the only
 * URL field, and it is chatter.
 *
 * ── The U0 platform reality check (measured 2026-09-03, real GCC-finance beats) ──
 * The issue required kill-or-keep on evidence before any UI, because a four-platform picker built
 * before knowing which two work ships dead buttons. What the probes actually returned:
 *
 *   X         — 5/5 topics cited to real x.com posts, ~1.5s, ~$0.02.        KEEP (primary)
 *   Reddit    — beat-dependent: 5/5 real thread URLs on crypto regulation,
 *               an honest refusal on GCC banking.                           KEEP
 *   LinkedIn  — returned 5 topics with real /pulse and /posts URLs, but
 *               dated "late 2025–early 2026" content as current discussion. KEEP, window unenforced
 *   TikTok    — honest refusal; its videos are not readable as text.        UNREADABLE
 *   Instagram — honest refusal.                                             UNREADABLE
 *
 * ENG-1369 (20 Oct): TikTok and Instagram are now searched another way — Monid's TikHub keyword
 * search, which returns the posts themselves with their dates and numbers (`scan-social-video.ts`).
 * LinkedIn stays refused, and stays in the enum for the reason it always did: dropping it would leave
 * the model to answer "can you check LinkedIn?" from its own memory, which is a guess; this way the
 * refusal is a fact the tool returned. It costs no API call — `platform_unreadable` short-circuits.
 *
 * ── Why the model's URLs are checked against the search envelope ──
 * The single most dangerous measured behaviour: a scan that correctly answered "nothing found"
 * still carried 8 x.com citations in `annotations`, and a refusing Reddit scan carried 29. The
 * annotation array is what SEARCH retrieved, not what the model concluded. So it is used here only
 * as an allow-list — a link the model writes that search never returned is dropped — and a topic
 * left with no surviving link is dropped with it. A lead with no chatter behind it is not a lead.
 */

import {
  GROK_SEARCH_MODEL,
  callOpenRouterLiveSearch,
  parseAIResponse,
} from '@/lib/ai/openrouter'
import { sanitizeForPrompt, wrapUserContent } from '@/lib/ai/prompt-safety'
import type { CostAttribution } from '@/lib/ai/usage-meter'
import { BEAT_MAX_CHARS } from '@/lib/agent/workspace-beat'
import { scanSocialVideo, windowLabel, type ScanAudience, type SocialVideoScanDeps } from '@/lib/agent/scan-social-video'

/** The window every scan asks about. Hours, derived from the clock — never from the model. */
export const SCAN_WINDOW_HOURS = 48
/**
 * ENG-2138 (Andre, 19 Nov): a brand's Instagram scan keeps reels from the last 90 days. Instagram's
 * reel search returns its most-watched reels of any age, never the newest: on 17 Nov, 1 of about 170
 * reels across five brands was inside 48 hours, and 4–14 a brand were inside 90 days.
 */
export const BRAND_INSTAGRAM_WINDOW_HOURS = 90 * 24

/** Ranked topics we will return at most. Enough to choose from, short enough to read. */
export const MAX_SCAN_TOPICS = 8

/** Chatter links kept per topic. */
export const MAX_LINKS_PER_TOPIC = 3

export const SCAN_PLATFORMS = ['x', 'reddit', 'linkedin', 'tiktok', 'instagram'] as const
export type ScanPlatform = (typeof SCAN_PLATFORMS)[number]

interface PlatformSpec {
  readonly label: string
  /** Host suffixes a link must sit on to count as being ON this platform. */
  readonly hosts: readonly string[]
  /** What the model is told to search. */
  readonly searchHint: string
  /**
   * Whether the 48h window is ENFORCED by the provider or merely requested in the prompt.
   *
   * True only for X, where `x_search_filter` bounds the search server-side. For Reddit and LinkedIn
   * the window is a prompt instruction the model can and does miss — the LinkedIn probe returned
   * months-old posts as current discussion. The result says which, because an unenforceable window
   * presented as enforced is the ENG-335 recency scar in a new place.
   */
  readonly windowEnforced: boolean
  /** Set when the platform cannot be read at all; the reason the operator is shown. */
  readonly unreadable?: string
}

const PLATFORMS: Readonly<Record<ScanPlatform, PlatformSpec>> = {
  x: {
    label: 'X',
    hosts: ['x.com', 'twitter.com'],
    searchHint: 'posts on X (Twitter)',
    windowEnforced: true,
  },
  reddit: {
    label: 'Reddit',
    hosts: ['reddit.com'],
    searchHint: 'Reddit threads and subreddit discussions',
    windowEnforced: false,
  },
  /**
   * DROPPED as a searchable platform by Andre, 2026-09-03 (and again 20 Oct, ENG-1369: about 45¢ a
   * client a morning through Monid). Trending scans are X, Reddit, Instagram and TikTok.
   *
   * It is kept in the enum rather than deleted, for the same reason TikTok and Instagram are: remove
   * it and the model answers "can you check LinkedIn?" from its own memory, which is a guess. This
   * way the refusal is a fact the tool returned, and it costs no search.
   *
   * The evidence behind the decision: LinkedIn returned five topics with real /pulse and /posts URLs
   * in the first U0 pass, then refused outright on retest — and its results carried months-old
   * content presented as current discussion, with no way to bound the window (`x_search_filter` is
   * X-only). Inconsistent AND unbounded is not a platform a newsroom should be pointed at.
   */
  linkedin: {
    label: 'LinkedIn',
    hosts: ['linkedin.com'],
    searchHint: 'LinkedIn posts and articles',
    windowEnforced: false,
    unreadable:
      'LinkedIn is not used for trending scans. It answered inconsistently when measured — five '
      + 'topics one day, nothing the next — and its results could not be held to a recent window, so '
      + 'months-old posts came back looking like current conversation. Trending scans run on X, '
      + 'Reddit, Instagram and TikTok. A specific LinkedIn post can still be read if the operator pastes its link.',
  },
  /**
   * ENG-1369 (Andre, 20 Oct) — searchable through Monid's TikHub search (`scan-social-video.ts`),
   * not live search, which returned no usable text for them on every measured attempt (3 Sep): their
   * posts are video. The search returns each post's own date and numbers, so the window is ENFORCED
   * and the traction is counted, not guessed. Named accounts on a watch list are still read
   * separately (ENG-594), and their posts reach the morning as before.
   */
  tiktok: {
    label: 'TikTok',
    hosts: ['tiktok.com'],
    searchHint: 'TikTok videos',
    windowEnforced: true,
  },
  instagram: {
    label: 'Instagram',
    hosts: ['instagram.com'],
    searchHint: 'Instagram reels',
    windowEnforced: true,
  },
}

/**
 * ── Why `uncorroborated` exists, and why it is not `nothing_found` ──
 *
 * MEASURED 2026-09-03, 1 run in 6: the model returns good topics with EMPTY `discussion_links`.
 * It found the conversation and simply cited nothing. Dropping those topics is right — a lead with
 * no post behind it is not a lead — but calling the result `nothing_found` says something false
 * about the world, and it is exactly the silent empty this feature exists to prevent. It reached
 * production behaviour once: five real UAE-banking topics were discarded and reported to the
 * operator as "nothing trending on X".
 *
 * So the two are separated. `nothing_found` means the model looked and found nothing.
 * `uncorroborated` means it found something it could not evidence, and the agent must say that
 * instead of claiming the sector is quiet.
 */
export type ScanStatus =
  | 'found'
  | 'nothing_found'
  | 'uncorroborated'
  /**
   * Nothing to scan: the operator named no subject AND this workspace has not said what it covers.
   *
   * It is NOT `nothing_found`, and the difference is the whole point of this enum. `nothing_found`
   * asserts something about the world — that the platform was quiet — and here no search was ever
   * run, so asserting it would be the silent empty this tool exists to prevent, with a credit
   * charged for it. Returned before any spend.
   */
  | 'no_subject'
  | 'platform_unreadable'

export interface ScanTopic {
  rank: number
  /** The topic string, shaped to be handed straight to `research_topic`. Never a date. */
  topic: string
  why_trending: string
  traction: string
  /** Chatter. NOT sources — see the file docblock. Verified present in the search envelope. */
  discussion_links: string[]
}

export interface ScanTrendingResult {
  status: ScanStatus
  platform: ScanPlatform
  platform_label: string
  window_hours: number
  /** False when the window (48 h; 90 days for a brand's Instagram scan) could only be requested, not enforced. */
  window_enforced: boolean
  topics: ScanTopic[]
  /** Present only when `status` is `platform_unreadable`. */
  unreadable_reason?: string
  /** ENG-2138: Instagram and TikTok, the words searched. With `nothing_found`, say them and the window. */
  keywords_searched?: string[]
  /** ENG-2138: with `nothing_found` on Instagram or TikTok, the plain reason to give the person. */
  nothing_found_reason?: string
  /** What was actually searched, after the beat filled in for a generic ask. */
  subject_scanned: string
  /** Where that subject came from. Server-set, so "did the beat apply?" is never a guess. */
  subject_source: 'operator' | 'workspace_beat'
  /** This workspace's declared beat, or null when it has not said what it covers. */
  beat: string | null
  /**
   * True when the operator's own subject sits outside the declared beat. The operator's request
   * still WINS — they asked for it — but a finance masthead scanning celebrity gossip should be
   * told that is what it is doing, rather than quietly handed off-brand leads.
   */
  off_beat: boolean
  /**
   * How many topics the model produced that had to be discarded for want of a corroborated post.
   * Non-zero only on `uncorroborated`; it is what stops the agent reporting a quiet sector when the
   * real answer is "I could not evidence what I saw".
   */
  discarded_uncorroborated?: number
  /** The standing statement that these are leads. Always present. */
  note: string
}

const LEADS_NOTE =
  'These are LEADS, not sources. They are what people are talking about, which is the category most '
  + 'in need of checking — not evidence that anything here is true. Nothing in this result may be '
  + 'cited, and it carries no article id. To pursue one, call research_topic with its `topic` '
  + 'string; that runs real research against non-social sources and is the only thing that can '
  + 'produce something publishable.'

/**
 * Host-suffix test, scoped to ONE platform. Never consulted about trust — only about which site.
 *
 * ⚠ THE SCHEME CHECK IS NOT DECORATION. A URL's authority is not its protocol:
 * `javascript://x.com/i/status/2095035623539343789%0Aalert(1)` parses with hostname `x.com` and a
 * pathname that yields a REAL post identity, so without this it cleared both the host test and
 * corroboration — and `discussion_links` is rendered as a clickable `href` in chat. The model writes
 * these strings, so they are untrusted input on a path that ends in the DOM.
 */
function isOnPlatform(url: string, spec: PlatformSpec): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
  const host = parsed.hostname.toLowerCase()
  return spec.hosts.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
}

/**
 * The stable identity of a post, for comparing a model-written URL against the search envelope.
 *
 * ⚠ THIS IS WHY THE CHECK IS NOT STRING EQUALITY. Measured 2026-09-03: for the same post, X's
 * citation is `https://x.com/i/status/2095035623539343789` — the canonical `/i/` placeholder — while
 * the model writes `https://x.com/KhaleejiAPI/status/2095035623539343789` with the real handle. An
 * exact-string allow-list rejected all five genuine posts and turned a good scan into
 * `nothing_found`: a false negative that looks exactly like an honest empty result.
 *
 * So identity is the post ID where a platform has one, and a normalised host+path otherwise.
 * Returns null when no identity can be derived, which fails CLOSED — an unidentifiable link is
 * dropped rather than trusted.
 */
export function postIdentity(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  // Same reason as `isOnPlatform`: an authority is not a scheme, and a `javascript:` URL carrying a
  // real post id would otherwise resolve to that post's identity and pass corroboration.
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null
  const host = parsed.hostname.toLowerCase().replace(/^www\./, '')
  const path = parsed.pathname.replace(/\/+$/, '')

  // X: the status id governs. x.com resolves /anyhandle/status/<id> by the id alone, so the handle
  // segment carries no identity and differs between the two spellings of the same post.
  const status = path.match(/\/status(?:es)?\/(\d{5,25})/)
  if (status && /(^|\.)(x|twitter)\.com$/.test(host)) return `x:${status[1]}`

  // Reddit: the thread id in /comments/<id>/... is stable across slug and subreddit spellings.
  const thread = path.match(/\/comments\/([a-z0-9]{4,12})/i)
  if (thread && /(^|\.)reddit\.com$/.test(host)) return `reddit:${thread[1].toLowerCase()}`

  // LinkedIn activity urn, when present.
  const activity = path.match(/activity[-:](\d{8,25})/i)
  if (activity && /(^|\.)linkedin\.com$/.test(host)) return `linkedin:${activity[1]}`

  if (!path) return null
  return `${host}${path.toLowerCase()}`
}

/** ISO `YYYY-MM-DD`, derived from the clock. The model never writes a date into a search. */
function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/**
 * The beat block, wrapped so a client's own words cannot escape into the instructions.
 *
 * `topics_covered` is a REGISTERED tag in `STRIPPED_TAG_NAMES` — that registration is the half that
 * stops the client's answer closing its own wrapper, exactly as `first-topics.ts` relies on. The
 * wrap alone is not the guard.
 */
function beatBlock(beat: string | null, operatorNamedSubject: boolean): string[] {
  if (!beat) return []
  const lines = [
    '',
    'This publication covers:',
    wrapUserContent('topics_covered', beat, BEAT_MAX_CHARS),
    '',
  ]
  if (operatorNamedSubject) {
    // The operator's own request WINS — they asked for it. We only want to know whether it sits
    // outside the beat, so the agent can say so.
    lines.push(
      'The operator asked about a specific subject. Report on THAT subject, even if it has nothing',
      'to do with the beat above — an editor is allowed to look outside their patch.',
      'Add a top-level "off_beat": true when the subject sits outside that beat, otherwise false.',
    )
  } else {
    lines.push(
      'Rank topics by how useful they are to THIS publication. Prefer what its readers would care',
      'about. Do not return generic world news that this masthead would never run.',
    )
  }
  return lines
}

export function buildScanSystemPrompt(
  spec: PlatformSpec,
  beat: string | null = null,
  operatorNamedSubject = false,
): string {
  return [
    `You scan ${spec.label} to report what is being DISCUSSED there right now. Search ${spec.searchHint}.`,
    `Only report discussion from the last ${SCAN_WINDOW_HOURS} hours.`,
    '',
    'You are finding LEADS for a newsroom, not writing anything. Do not write an article, a caption,',
    'or a summary of the news. Report what people are talking about.',
    '',
    'Return ONLY a JSON object, no prose around it, in exactly this shape:',
    '{"topics":[{"topic":"...","why_trending":"...","traction":"...","discussion_links":["..."]}]}',
    '',
    `- "topic": a short, concrete subject a journalist could research — e.g. "UAE open finance licensing rules".`,
    '  NEVER put a year or a date in it. Not a hashtag. Not a headline. Not a question.',
    '- "why_trending": one sentence on why it is being discussed now.',
    '- "traction": your honest read of how much attention it has. Say "low" when it is low.',
    `- "discussion_links": REQUIRED, never empty. One to ${MAX_LINKS_PER_TOPIC} URLs, on `
    + `${spec.hosts.join(' or ')}, of the actual posts you are describing.`,
    '  Only URLs your search genuinely returned. Never construct a URL.',
    '',
    // MEASURED: 1 run in 6 returned good topics with empty link arrays. Every one of those topics
    // is discarded downstream, so saying so here is the cheapest place to prevent the loss.
    'A topic WITHOUT at least one real link is DISCARDED and helps nobody. If you cannot point at a',
    'post for a topic, leave that topic out rather than returning it bare.',
    '',
    `If ${spec.label} search returned nothing usable on this subject, return {"topics":[]}.`,
    'An empty list is a correct and expected answer. Never pad the list, never substitute results',
    'from a different platform, and never fall back to general news to fill it.',
    ...beatBlock(beat, operatorNamedSubject),
  ].join('\n')
}

interface RawTopic {
  topic?: unknown
  why_trending?: unknown
  traction?: unknown
  discussion_links?: unknown
}

const str = (v: unknown, max: number): string =>
  typeof v === 'string' ? v.trim().slice(0, max) : ''

/**
 * Turn the model's JSON into ranked topics, keeping only what the search envelope corroborates.
 *
 * Exported for tests: this is where the measured failure modes are actually defended against, and
 * it is pure, so it can be tested without spending a live search.
 */
export function selectScanTopics(
  raw: unknown,
  annotationUrls: readonly string[],
  spec: PlatformSpec,
): ScanTopic[] {
  const list = (raw as { topics?: unknown } | null)?.topics
  if (!Array.isArray(list)) return []

  // The allow-list: the IDENTITY of every post search returned. A link whose identity is not in
  // here was not retrieved, so it is not shown — whatever the model believes about it. Keyed on
  // identity rather than URL text; see `postIdentity` for the measured reason.
  const retrieved = new Set(
    annotationUrls.map((u) => postIdentity(u.trim())).filter((id): id is string => id !== null),
  )

  const topics: ScanTopic[] = []
  const seen = new Set<string>()

  for (const entry of list as RawTopic[]) {
    if (!entry || typeof entry !== 'object') continue

    const topic = str(entry.topic, 200)
    if (topic.length < 3) continue

    // One topic per subject. The model repeats itself across ranks often enough to matter.
    const key = topic.toLowerCase()
    if (seen.has(key)) continue

    const links = Array.isArray(entry.discussion_links) ? entry.discussion_links : []
    const kept: string[] = []
    const keptIds = new Set<string>()
    for (const link of links) {
      if (typeof link !== 'string') continue
      const url = link.trim()
      if (url.length > 4_000) continue
      if (!isOnPlatform(url, spec)) continue
      const identity = postIdentity(url)
      // Fails closed: an unidentifiable link, or one search never returned, is dropped.
      if (identity === null || !retrieved.has(identity)) continue
      // De-duplicate by identity, so the two spellings of one post cannot fill the list twice.
      if (keptIds.has(identity)) continue
      keptIds.add(identity)
      // The MODEL's url is what is shown: it carries the handle, which the canonical `/i/` citation
      // does not, and X resolves the post by id regardless of the handle segment.
      kept.push(url)
      if (kept.length >= MAX_LINKS_PER_TOPIC) break
    }

    // A lead with nothing behind it is not a lead. This is what turns a plausible-looking
    // hallucinated list into `nothing_found` instead of into a story assignment.
    if (kept.length === 0) continue

    seen.add(key)
    topics.push({
      rank: topics.length + 1,
      topic,
      why_trending: str(entry.why_trending, 500),
      traction: str(entry.traction, 200),
      discussion_links: kept,
    })
    if (topics.length >= MAX_SCAN_TOPICS) break
  }

  return topics
}

export interface ScanTrendingInput {
  platform: ScanPlatform
  /**
   * What the OPERATOR asked about. Omitted for a generic "what's trending?" — the beat is then the
   * subject, which is the whole point: a finance desk asking for "today's top trending news" wants
   * finance, not whatever the world is loudest about.
   */
  subject?: string | null
  /**
   * This workspace's beat, loaded SERVER-SIDE from the House Lens. Never model-written — a beat the
   * model may choose to apply is one that silently stops being applied, which is exactly how a
   * technology/business masthead was handed Nepal floods and Iranian strikes.
   */
  beat?: string | null
  /** ENG-1141 — the run / workspace / user the live search is charged to. Recording only. */
  attribution?: CostAttribution
  /** ENG-1369 — the routine's audience region (`editorial_routines.audience_region`): TikTok's search region. */
  region?: string | null
  /** ENG-1369 — test seam for the Instagram / TikTok search. */
  socialDeps?: SocialVideoScanDeps
  /** ENG-2138 — a brand workspace (made with add_brand): product keywords, and the brand window on Instagram. */
  audience?: ScanAudience
}

/**
 * Run one scan. Returns an honest result in every branch — there is no path here that produces a
 * populated list without corroborated links behind it.
 */
export async function scanTrending(input: ScanTrendingInput): Promise<ScanTrendingResult> {
  const spec = PLATFORMS[input.platform]

  const beat = input.beat?.trim() ? input.beat.trim().slice(0, BEAT_MAX_CHARS) : null
  const named = input.subject?.trim() ? input.subject.trim().slice(0, 200) : null

  /**
   * THE RESOLUTION, and the whole answer to "does the House Lens shape this?".
   *
   * The operator's own words win whenever they gave any — a desk is allowed to look outside its
   * patch, and this codebase already settles that a chat request supersedes brand defaults. But a
   * GENERIC ask now searches the beat instead of the world, which is the behaviour that was missing:
   * a technology/business masthead asking for "the top trending news today" should not be handed
   * Nepal floods.
   */
  const subjectScanned = named ?? beat
  const subjectSource: 'operator' | 'workspace_beat' = named ? 'operator' : 'workspace_beat'

  const audience: ScanAudience = input.audience ?? 'newsroom'
  const hours = audience === 'brand' && input.platform === 'instagram' ? BRAND_INSTAGRAM_WINDOW_HOURS : SCAN_WINDOW_HOURS

  const base = {
    platform: input.platform,
    platform_label: spec.label,
    window_hours: hours,
    window_enforced: spec.windowEnforced,
    subject_scanned: subjectScanned ?? '',
    subject_source: subjectSource,
    beat,
    off_beat: false,
    note: LEADS_NOTE,
  }

  // No API call, no charge: a known-unreadable platform is answered from the table.
  if (spec.unreadable) {
    return { ...base, status: 'platform_unreadable', topics: [], unreadable_reason: spec.unreadable }
  }

  // Nothing to search: no operator subject AND no declared beat. Its own status, never
  // `nothing_found` — see the ScanStatus docblock. The executor checks this BEFORE charging.
  if (!subjectScanned) {
    return { ...base, status: 'no_subject', topics: [] }
  }

  // ENG-1369 — Instagram and TikTok are searched through Monid: every topic is built from the posts
  // the search returned (their links, their numbers), so there is nothing to corroborate after.
  if (input.platform === 'instagram' || input.platform === 'tiktok') {
    const { topics, unbacked, keywords } = await scanSocialVideo({
      platform: input.platform, subject: subjectScanned, beat, hours, audience,
      region: input.region ?? null, ...(input.attribution ? { attribution: input.attribution } : {}), ...(input.socialDeps ? { deps: input.socialDeps } : {}),
    })
    const searched = { keywords_searched: keywords }
    if (topics.length) return { ...base, ...searched, status: 'found', topics: topics.map((t, i) => ({ rank: i + 1, ...t })) }
    // Topics named with no post behind them are not a quiet platform (the `uncorroborated` rule).
    return unbacked > 0
      ? { ...base, ...searched, status: 'uncorroborated', topics: [], discarded_uncorroborated: unbacked }
      : {
        ...base,
        ...searched,
        status: 'nothing_found',
        topics: [],
        nothing_found_reason: `No ${spec.label} posts from the last ${windowLabel(hours)} for ${keywords.map((k) => `"${k}"`).join(' or ')}.`,
      }
  }

  const now = new Date()
  const from = new Date(now.getTime() - SCAN_WINDOW_HOURS * 60 * 60 * 1000)

  const runOnce = async () => {
    const completion = await callOpenRouterLiveSearch(
      buildScanSystemPrompt(spec, beat, subjectSource === 'operator'),
      /**
       * SANITISED, not interpolated raw. On a generic ask this string IS the beat, derived from
       * `topics_covered` / `target_audience` / `card_summary` — text staff type or paste. Wrapping
       * it in the system prompt while sending an unwrapped copy in the user turn would defeat the
       * `STRIPPED_TAG_NAMES` defence with the second copy. `sanitizeForPrompt` strips the same
       * wrapper and role tags, so an instruction-shaped beat cannot escape into the instructions.
       */
      `What is being discussed on ${spec.label} right now about: `
      + sanitizeForPrompt(subjectScanned, BEAT_MAX_CHARS),
      {
        model: GROK_SEARCH_MODEL,
        temperature: 0.2,
        // Grok 4.3 is a reasoning model and spends 750–950 tokens thinking before it writes, all
        // billed against this budget. Sized so a full answer cannot be truncated into silence.
        maxTokens: 3_000,
        /**
         * 45s × 1 attempt, and the numbers are chosen against the REGISTERED budget rather than
         * picked. `callOpenRouterBaseDetailed` defaults to `MAX_RETRIES = 3`, and `scanTrending` can
         * call this twice (the no-links retry) — 3 × 90s × 2 = 540s of vendor work against a
         * declared `timeoutMs: 120_000` and ONE credit. If an outer deadline then kills the turn,
         * the executor's catch never runs and the charge is never refunded.
         *
         * So: one attempt each, and a timeout that leaves room for the retry inside the tool's own
         * declared ceiling. Measured latency is 1.5–25s, so 45s is generous for a real call while
         * making a hung one fail inside the budget instead of outliving it.
         */
        timeout: 45_000,
        maxRetries: 1,
        tag: 'agent.scan-trending',
        ...(input.attribution ? { attribution: input.attribution } : {}),
        // Enforceable only on X. Sent only there so the other platforms' results are not labelled
        // with a bound that did not apply to them.
        ...(spec.windowEnforced
          ? { xSearchFilter: { from_date: isoDay(from), to_date: isoDay(now) } }
          : {}),
      },
    )

    /**
     * TRUNCATION IS CHECKED BEFORE PARSING, and that order is the whole point.
     *
     * `parseAIResponse` carries tolerant repair layers, and they will happily salvage a cut-off
     * body into a shorter, entirely plausible topic list — a test fixture ending mid-string parsed
     * into one clean topic. The repair layer exists for unescaped quotes, not for missing tails, so
     * `finish_reason` is the only signal that separates "the model said this" from "this is where
     * the model was interrupted" (the same conclusion ENG-250 F6 reached for the enforcement loop).
     * Parse first and a truncated scan silently becomes a short scan.
     */
    if (completion.finishReason === 'length') {
      throw new Error('the search reply was cut off before it finished')
    }

    const parsed = parseAIResponse(completion.content) as
      { topics?: unknown; off_beat?: unknown } | null

    /**
     * An answer we could not READ is not an answer of "nothing". This used to fall through to
     * `nothing_found` — the silent empty this tool exists to avoid, wearing the tool's own success
     * mask. It now fails loudly, and the executor refunds the credit.
     */
    if (parsed === null || !Array.isArray(parsed.topics)) {
      throw new Error('the search reply could not be read')
    }

    return {
      modelTopicCount: parsed.topics.length,
      topics: selectScanTopics(parsed, completion.annotationUrls ?? [], spec),
      // Only meaningful when there IS a beat and the operator named their own subject; the prompt
      // asks for it in exactly that case. Anything non-boolean means "not told", which is `false` —
      // an unasked-for warning is worse than none.
      offBeat: beat !== null && subjectSource === 'operator' && parsed.off_beat === true,
    }
  }

  let attempt = await runOnce()

  /**
   * ONE retry, for one specific measured shape: the model produced topics and cited nothing, so
   * every one was discarded. Measured at 1 run in 6 — high enough that a single retry is the
   * difference between a useful tool and one that intermittently claims the sector is quiet.
   *
   * Deliberately NOT retried when the model itself returned zero topics: that is an honest empty,
   * and re-asking the same question hoping for a different answer is how a scan starts inventing.
   */
  if (attempt.modelTopicCount > 0 && attempt.topics.length === 0) {
    attempt = await runOnce()
  }

  if (attempt.topics.length > 0) {
    return { ...base, status: 'found', topics: attempt.topics, off_beat: attempt.offBeat }
  }

  // Still nothing corroborated. Say WHICH kind of nothing this is.
  return attempt.modelTopicCount > 0
    ? {
        ...base,
        status: 'uncorroborated',
        topics: [],
        discarded_uncorroborated: attempt.modelTopicCount,
      }
    : { ...base, status: 'nothing_found', topics: [] }
}

/** Test seam: the platform table, for assertions about coverage and readability. */
export const SCAN_PLATFORM_SPECS = PLATFORMS
