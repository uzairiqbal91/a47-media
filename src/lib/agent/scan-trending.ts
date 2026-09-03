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
 * content whose only sources are social. THIS FILE MUST NEVER EDIT THAT LIST. It is a trust-class
 * instrument — removing an entry to "enable" a platform re-opens the ENG-90 redirect hole. Widen by
 * adding an adapter here, never a host there. The platform host table below is exactly that
 * adapter: it is used to CHECK that a link is on the platform the operator asked about, and never
 * to grant a link any standing as a source.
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
 * TikTok and Instagram are kept in the enum ON PURPOSE. Dropping them would leave the model to
 * answer "can you check TikTok?" from its own memory, which is a guess; this way the refusal is a
 * fact the tool returned. It costs no API call — `platform_unreadable` short-circuits.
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

/** The window every scan asks about. Hours, derived from the clock — never from the model. */
export const SCAN_WINDOW_HOURS = 48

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
  linkedin: {
    label: 'LinkedIn',
    hosts: ['linkedin.com'],
    searchHint: 'LinkedIn posts and articles',
    windowEnforced: false,
  },
  tiktok: {
    label: 'TikTok',
    hosts: ['tiktok.com'],
    searchHint: 'TikTok videos',
    windowEnforced: false,
    unreadable:
      'TikTok cannot be read for story discovery. Its posts are video, and live search returns no '
      + 'usable text for them — a measured check returned nothing on every attempt. Trending TikTok '
      + 'HASHTAGS are available from a different data source, but a hashtag like #forex is a content '
      + 'tag, not a story.',
  },
  instagram: {
    label: 'Instagram',
    hosts: ['instagram.com'],
    searchHint: 'Instagram posts and reels',
    windowEnforced: false,
    unreadable:
      'Instagram cannot be read for story discovery. Its posts are images and video behind a login, '
      + 'and live search returns no usable text for them — a measured check returned nothing.',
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
export type ScanStatus = 'found' | 'nothing_found' | 'uncorroborated' | 'platform_unreadable'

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
  /** False when the 48h window could only be requested, not enforced. */
  window_enforced: boolean
  topics: ScanTopic[]
  /** Present only when `status` is `platform_unreadable`. */
  unreadable_reason?: string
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

/** Host-suffix test, scoped to ONE platform. Never consulted about trust — only about which site. */
function isOnPlatform(url: string, spec: PlatformSpec): boolean {
  let host: string
  try {
    host = new URL(url).hostname.toLowerCase()
  } catch {
    return false
  }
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

export function buildScanSystemPrompt(spec: PlatformSpec): string {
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
  /** What to scan about. The workspace beat when the operator named no subject. */
  subject: string
}

/**
 * Run one scan. Returns an honest result in every branch — there is no path here that produces a
 * populated list without corroborated links behind it.
 */
export async function scanTrending(input: ScanTrendingInput): Promise<ScanTrendingResult> {
  const spec = PLATFORMS[input.platform]

  const base = {
    platform: input.platform,
    platform_label: spec.label,
    window_hours: SCAN_WINDOW_HOURS,
    window_enforced: spec.windowEnforced,
    note: LEADS_NOTE,
  }

  // No API call, no charge: a known-unreadable platform is answered from the table.
  if (spec.unreadable) {
    return { ...base, status: 'platform_unreadable', topics: [], unreadable_reason: spec.unreadable }
  }

  const now = new Date()
  const from = new Date(now.getTime() - SCAN_WINDOW_HOURS * 60 * 60 * 1000)

  const runOnce = async () => {
    const completion = await callOpenRouterLiveSearch(
      buildScanSystemPrompt(spec),
      `What is being discussed on ${spec.label} right now about: ${input.subject}`,
      {
        model: GROK_SEARCH_MODEL,
        temperature: 0.2,
        // Grok 4.3 is a reasoning model and spends 750–950 tokens thinking before it writes, all
        // billed against this budget. Sized so a full answer cannot be truncated into silence.
        maxTokens: 3_000,
        timeout: 90_000,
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

    const parsed = parseAIResponse(completion.content) as { topics?: unknown } | null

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
    return { ...base, status: 'found', topics: attempt.topics }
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
