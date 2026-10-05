/**
 * A workspace's own news feeds — ENG-551 (ENG-529 U2a).
 *
 * The store behind `workspace_feed_sources` and the reader the morning run uses. Node-only: the
 * probe in {@link addWorkspaceFeed} goes through `safeFetch`, which imports `node:dns` and `undici`.
 * Never import this from the agent tool registry's static graph.
 *
 * ── The two things this module is responsible for ──
 *
 * 1. **A saved feed is a feed.** A URL is not stored because it answered 200. It is fetched through
 *    the SSRF-safe client, its body is put through the same `looksLikeFeed` gate the cron applies,
 *    and it must parse to at least one item. ENG-305 is what happens when that is not true: three
 *    sources served HTML with a 200 for two months and the ingest reported partial success daily.
 *    Here the cost of skipping the check is worse, not better — the client is TOLD they subscribed.
 *
 * 2. **The slug is the join, so it must not be guessed.** `feed_articles` is global and unique on
 *    `source_url`; a workspace's articles are the rows whose `source` is one of its enabled
 *    `source_slug`s. The slug is therefore derived from the feed URL (never the workspace), and a
 *    URL that is already a baseline source adopts that source's hand-written id — otherwise the row
 *    would be stored under `the-national-business` and read back under
 *    `thenationalnews-com-arc-…`, and the client would see an empty feed forever.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

import { safeFetch } from '@/lib/net/safe-fetch'
import { normalizeFeedUrl, sourceSlugForFeedUrl } from './source-slug'
import { discoverFeedUrls } from './feed-discovery'
import {
  baselineSourceForFeedUrl,
  feedJurisdictionTag,
  feedTierRank,
  looksLikeFeed,
  normalizeFeedJurisdiction,
  parseFeed,
  readFeedBody,
  type FeedTier,
} from './sources'
import { defaultFeedFor, knownFeedTitle, knownPublisherForUrl } from './known-publishers'

/** How long we will wait for a client-typed URL to answer. */
const PROBE_TIMEOUT_MS = 10_000

/**
 * Ceiling on the probe body we read into memory. `looksLikeFeed` only needs the prolog and one item
 * is enough to prove the feed is alive, so a prefix answers both questions; the cap exists so a
 * pasted URL pointing at a multi-gigabyte file cannot be used to exhaust a function's memory.
 */
const MAX_PROBE_BYTES = 2 * 1024 * 1024

/**
 * Advertised feeds we will try before giving up.
 *
 * A page may list a dozen — Khaleej Times advertises eleven section feeds. Trying them all turns one
 * rate-limited POST into a dozen outbound requests, which is the amplifier the route's header warns
 * about. Two covers the case this exists for: a stale first entry ahead of the live one.
 */
const MAX_DISCOVERY_CANDIDATES = 2

/** Default and hard ceiling for {@link listFeedArticlesForWorkspace}. */
const DEFAULT_ARTICLE_LIMIT = 200
const MAX_ARTICLE_LIMIT = 500

const FEED_COLUMNS =
  'id, client_workspace_id, name, feed_url, homepage_url, source_slug, tier, jurisdiction, ' +
  'credibility, enabled, last_fetched_at, last_fetch_status, last_fetch_error, created_by, ' +
  'created_at, updated_at'

export interface WorkspaceFeedSource {
  id: string
  client_workspace_id: string
  name: string
  feed_url: string
  homepage_url: string | null
  source_slug: string
  tier: FeedTier
  jurisdiction: string
  credibility: number
  enabled: boolean
  last_fetched_at: string | null
  last_fetch_status: string | null
  last_fetch_error: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

/**
 * Every feed a workspace has ever added, enabled or not, ordered papers-of-record first and then
 * newest first within a tier.
 *
 * The tier ordering is applied HERE, in code, over `feedTierRank` — not as `.order('tier')`. Sorting
 * on the tier string is alphabetical, which puts `global` ahead of `tier1`: a client's feed list
 * would open with the international wires and bury the UAE dailies underneath them. `FEED_TIERS`
 * declares the real precedence and `feedTierRank` reads it, so the two cannot drift.
 *
 * ⚠ Pass a SERVICE client. `workspace_feed_sources` is `REVOKE ALL … FROM anon, authenticated`, so a
 * browser/SSR client raises Postgres 42501 (permission denied) rather than returning an empty list.
 */
export async function listWorkspaceFeeds(
  client: SupabaseClient,
  workspaceId: string,
): Promise<WorkspaceFeedSource[]> {
  const { data, error } = await client
    .from('workspace_feed_sources')
    .select(FEED_COLUMNS)
    .eq('client_workspace_id', workspaceId)
    .order('created_at', { ascending: false })

  if (error) throw new Error(`listWorkspaceFeeds failed: ${error.message}`)

  const feeds = (data ?? []) as unknown as WorkspaceFeedSource[]
  // Stable: the DB already returned newest-first, so equal tiers keep that order.
  return feeds.sort((a, b) => feedTierRank(a.tier) - feedTierRank(b.tier))
}

// ── Adding a feed ──────────────────────────────────────────────────────────

/**
 * Why a feed could not be added. Each code has ONE plain-English sentence, because the operator
 * adding a feed is the client, not an engineer — "422 unprocessable" tells them nothing about
 * whether to try a different link or a different site.
 */
export type AddWorkspaceFeedFailure =
  | 'invalid_url'
  | 'unreachable'
  | 'not_a_feed'
  | 'empty_feed'
  /** ENG-640 — a feed that parses but whose newest item is months old. WSJ's, since January 2025. */
  | 'frozen_feed'
  | 'duplicate'
  | 'store_failed'

export type AddWorkspaceFeedResult =
  | {
      ok: true
      feed: WorkspaceFeedSource
      /**
       * ENG-559 — set when the pasted address was a PAGE and we followed the feed it advertised.
       *
       * The caller must say so. A publication can advertise a feed that is not the one a client
       * meant — economymiddleeast.com's only `rel="alternate"` is its web-stories feed, not its
       * news feed — and adding that silently under the client's own chosen name would look like it
       * worked. This is the field that makes the hop visible enough to correct.
       */
      discoveredFrom: string | null
      /**
       * ENG-640 — set when the feed came from the known-publisher catalogue rather than the page's
       * own tags: "Bloomberg (Markets)". The step can then say "Added: Bloomberg (Markets), from
       * bloomberg.com" instead of only naming a URL the client never typed.
       */
      discoveredTitle: string | null
    }
  | { ok: false; code: AddWorkspaceFeedFailure; reason: string }

/**
 * ENG-646 — the refusals that mean "a site we could not read as a feed", the class the front-page
 * reader would exist for. A bad URL, a duplicate, or our own store failure is not a site that failed.
 */
export const UNREADABLE_SITE_CODES: ReadonlySet<AddWorkspaceFeedFailure> = new Set([
  'unreachable',
  'not_a_feed',
  'empty_feed',
  'frozen_feed',
])

/**
 * ENG-646 — one row per refused paste, so the two-week count that gates U8 exists at all.
 *
 * The ticket's own rule: after the catalogue (ENG-640) and the recommendation (ENG-610), count how
 * many pasted sites still fail before building a page reader. Nothing recorded a refusal until now.
 * Stores the HOST only — a pasted address can carry a session token or a search the client typed —
 * and never throws: a failed count must not turn a plain 422 into a 500. Codes outside
 * {@link UNREADABLE_SITE_CODES} are not written.
 */
export async function recordFeedAddRefusal(
  client: SupabaseClient,
  args: { workspaceId: string; feedUrl: string; code: AddWorkspaceFeedFailure },
): Promise<void> {
  if (!UNREADABLE_SITE_CODES.has(args.code)) return
  let host: string
  try {
    host = new URL(args.feedUrl.trim()).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return
  }
  if (!host) return
  try {
    const { error } = await client
      .from('workspace_feed_add_refusals')
      .insert({ client_workspace_id: args.workspaceId, host, code: args.code })
    if (error) console.warn('[feeds] refusal not recorded', { host, code: args.code, error: error.message })
  } catch (err) {
    console.warn('[feeds] refusal not recorded', { host, code: args.code, error: String(err) })
  }
}

export interface AddWorkspaceFeedInput {
  workspaceId: string
  name: string
  feedUrl: string
  homepageUrl?: string | null
  tier: FeedTier
  /**
   * The tag this feed's articles are stored with. Defaults to `'UAE'`.
   *
   * A POOL BOUNDARY, not a label — `buildFeedCardsForWorkspace` selects idea-card candidates with a
   * bare `.eq('jurisdiction', 'UAE')` for every UAE workspace, regulated ones included. Pass
   * `'GLOBAL'` for a wire so its stories stay out of that pool; the routine reads by `source_slug`
   * and is unaffected.
   */
  jurisdiction?: string
  createdBy: string
}

/**
 * The jurisdiction tag a hand-added feed gets when the caller does not name one.
 *
 * ⚠ NOT the constant `'UAE'`. `feed_articles.jurisdiction` is a POOL BOUNDARY:
 * `buildFeedCardsForWorkspace` selects with a bare `.eq('jurisdiction', feedJurisdictionTag(code))`,
 * so a feed stored under the wrong tag is not merely mislabelled — its articles are invisible to
 * the workspace that added it. A client on a non-AE workspace who adds their own local paper of
 * record would have had it ingest nightly and mint zero idea cards, silently, forever.
 *
 * `feedJurisdictionTag` maps UAE and every `AE*` regulator code to `'UAE'` and passes anything else
 * through unchanged — the same translation feed-build does on the read side, which is what makes
 * the two agree. An unconfigured workspace still lands on `'UAE'`, which is the v1 baseline.
 */
async function defaultFeedJurisdiction(
  client: SupabaseClient,
  workspaceId: string,
): Promise<string> {
  const { data } = await client
    .from('compliance_workspace_config')
    .select('jurisdiction')
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()

  return feedJurisdictionTag((data as { jurisdiction?: string | null } | null)?.jurisdiction ?? '')
}

/**
 * Probe a client-typed URL and, if it really is a feed, store it.
 *
 * The URL is attacker-controlled by definition, so the probe uses `safeFetch` with
 * `connectTimeIpCheck` — which re-validates every redirect hop against the resolved IPs, closes the
 * DNS-rebinding window at connect time, and restricts hops to ports 80/443. A plain `fetch` here
 * would be an SSRF hole reachable by anyone who can open a workspace.
 *
 * The FINAL url after redirects is what gets stored. `https://gulfnews.com/feed` answers 302 to
 * `/stories.rss`; storing what was typed would give the same feed two rows, two slugs and one set of
 * articles — and the second workspace to add it would read nothing, because `feed_articles` is
 * unique on `source_url` and the second insert is swallowed.
 */
export async function addWorkspaceFeed(
  client: SupabaseClient,
  input: AddWorkspaceFeedInput,
): Promise<AddWorkspaceFeedResult> {
  const name = input.name.trim()
  if (!name) {
    return { ok: false, code: 'invalid_url', reason: 'Give the feed a name so you can recognise it later.' }
  }
  if (!normalizeFeedUrl(input.feedUrl)) {
    return {
      ok: false,
      code: 'invalid_url',
      reason: 'That is not a web address. Paste a link that starts with http:// or https://',
    }
  }

  const probe = await probeFeedUrl(input.feedUrl)
  if (!probe.ok) return probe

  const homepageUrl = input.homepageUrl?.trim() || null
  // Not fetched, so it is not probed — but a homepage that is not a URL is a typo we can refuse
  // cheaply rather than store and render as a broken link.
  if (homepageUrl && !normalizeFeedUrl(homepageUrl)) {
    return {
      ok: false,
      code: 'invalid_url',
      reason: 'The homepage link is not a web address. Leave it empty, or paste one starting with https://',
    }
  }

  const { data, error } = await client
    .from('workspace_feed_sources')
    .insert({
      client_workspace_id: input.workspaceId,
      name,
      feed_url: probe.finalUrl,
      homepage_url: homepageUrl,
      source_slug: probe.sourceSlug,
      tier: input.tier,
      jurisdiction: input.jurisdiction
        ? normalizeFeedJurisdiction(input.jurisdiction)
        : await defaultFeedJurisdiction(client, input.workspaceId),
      created_by: input.createdBy,
    })
    .select(FEED_COLUMNS)
    .single()

  if (error) {
    // 23505 — the UNIQUE (client_workspace_id, feed_url). Reached both by adding the same link twice
    // and by adding two links that redirect to the same place, which is why the message names the
    // feed rather than the URL.
    if ((error as { code?: string }).code === '23505') {
      return { ok: false, code: 'duplicate', reason: 'That feed is already on your list.' }
    }
    return {
      ok: false,
      code: 'store_failed',
      reason: 'We could read the feed but could not save it. Try again in a moment.',
    }
  }

  return {
    ok: true,
    feed: data as unknown as WorkspaceFeedSource,
    discoveredFrom: probe.discoveredFrom ?? null,
    discoveredTitle: probe.discoveredTitle ?? null,
  }
}

type ProbeResult =
  | {
      ok: true
      finalUrl: string
      sourceSlug: string
      itemCount: number
      /** ISO timestamp of the newest dated item, or null when the feed dates nothing. */
      newestAt: string | null
      discoveredFrom?: string
      discoveredTitle?: string
    }
  | { ok: false; code: AddWorkspaceFeedFailure; reason: string }

/**
 * ENG-640 — the usual places a feed lives when the page does not say and the catalogue does not
 * know. Bounded: this many probes at most, each through the same SSRF-safe client, and never on a
 * host that answered 401/403 to the page — that is a wall, not a missing path.
 */
const COMMON_FEED_PATHS = ['/feed', '/feed/', '/rss', '/rss.xml', '/feeds/all.rss', '/index.xml'] as const

/**
 * ENG-640 — older than this and a feed is treated as abandoned, not merely quiet. WSJ's public
 * feeds froze in January 2025 (595 days on 2026-09-14) and still answer "ok: 20 items"; a monthly
 * publication is well inside this. A feed whose items carry NO dates is never judged by it.
 */
export const FROZEN_FEED_MAX_AGE_DAYS = 60

/**
 * ENG-638 — a refusal names the SITE, the way the client would: "wsj.com", not "the site" and not
 * the full URL they pasted. Falls back to the plain word when the address will not parse.
 */
function siteNameFor(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || 'The site'
  } catch {
    return 'The site'
  }
}

/** HTTP answers that mean "we are being kept out", not "the link is wrong". */
const BOT_WALL_STATUSES = new Set([401, 403, 429])

/**
 * Fetch a candidate URL and decide whether it is a feed we can ingest. Never throws.
 *
 * ENG-559 — `allowDiscovery` follows a page's advertised feed ONCE. The recursive call passes
 * `false`, so a page whose `<link rel="alternate">` points at another page ends the attempt rather
 * than walking the site. The discovered URL goes back through THIS function, which means it gets
 * the same `safeFetch`, the same private-address refusal, the same `looksLikeFeed` gate and the
 * same non-empty check — discovery changes which URL is probed, never how hard it is probed.
 */
async function probeFeedUrl(feedUrl: string, allowDiscovery = true): Promise<ProbeResult> {
  let finalUrl = feedUrl
  let res: Response
  try {
    res = await safeFetch(
      feedUrl,
      {
        signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
        headers: {
          // The SAME identity the cron uses. A feed that answers a browser but refuses this UA would
          // otherwise pass here and fail silently every night.
          'User-Agent': 'A47-Media-Workbench-FeedIngest/1.0',
          Accept:
            'application/rss+xml, application/atom+xml, application/xml, text/xml, */*',
        },
      },
      { connectTimeIpCheck: true, onFinalUrl: (url) => { finalUrl = url } },
    )
  } catch {
    // A refused private address, a DNS failure, a timeout and a redirect loop are one answer to the
    // person pasting the link: we could not read it. The distinction matters to us, not to them,
    // and naming an internal-address refusal would confirm what resolves inside our network.
    return {
      ok: false,
      code: 'unreachable',
      reason: 'Could not reach it. Check the link, or try again in a moment.',
    }
  }

  if (!res.ok) {
    /**
     * ENG-638 — say what to DO, not what the server said. "The site answered 401" put a status
     * code on a client's screen and told them nothing about whether to try another link or another
     * site. A 401/403 is a bot wall (wsj.com's homepage, Arabian Business): the feed address may
     * still work, so that is the suggestion. Anything else is most likely a wrong link.
     *
     * ENG-640 — and before asking the client for that address, look it up. bloomberg.com and
     * ft.com wall their homepages and publish live feeds; wsj.com walls its homepage and its feeds
     * are frozen. The catalogue knows both, and says which.
     */
    if (allowDiscovery && BOT_WALL_STATUSES.has(res.status)) {
      const viaCatalogue = await probeKnownPublisher(finalUrl)
      if (viaCatalogue) return viaCatalogue
    }
    const site = siteNameFor(finalUrl)
    return {
      ok: false,
      code: 'unreachable',
      reason: BOT_WALL_STATUSES.has(res.status)
        ? `${site} blocks automated readers. Paste its feed address if you know it, or pick a similar publication below.`
        : `${site} answered with an error (${res.status}). Check the link, or try again in a moment.`,
    }
  }

  const body = await readFeedBody(res, MAX_PROBE_BYTES)
  if (!looksLikeFeed(body)) {
    // A page, not a feed. Before refusing, read the page's own claim about where its feed is —
    // nobody knows that Khaleej Times' lives at `/api/v1/collections/uae.rss`, and telling a client
    // to go and find a <link> tag is a research task handed to the person least able to do it.
    if (allowDiscovery) {
      // EVERY advertised feed, in the page's own order, not just the first. A site listing a stale
      // category feed ahead of its live one used to fail outright: the first candidate 404'd and the
      // attempt fell through without trying the second. `discoverFeedUrls` already existed and its
      // docblock said "the caller takes the first that actually probes as a feed" — the caller just
      // called the singular helper.
      const advertised = discoverFeedUrls(body, finalUrl)
      let lastFailure: ProbeResult | null = null

      for (const candidate of advertised.slice(0, MAX_DISCOVERY_CANDIDATES)) {
        // A page that advertises ITSELF would otherwise cost an identical fetch to reach the same
        // refusal.
        if (normalizeFeedUrl(candidate.url) === normalizeFeedUrl(finalUrl)) continue

        const viaDiscovery = await probeFeedUrl(candidate.url, false)
        // `discoveredFrom` is the PAGE, not the feed: it is what the client typed, and the sentence
        // they need is "you gave us this, we used that".
        if (viaDiscovery.ok) return { ...viaDiscovery, discoveredFrom: finalUrl }
        lastFailure = viaDiscovery
      }

      // ENG-640 — the page said nothing useful; does the catalogue know this publisher? Tried
      // BEFORE reporting a dead advertised feed: a page can advertise a stale section feed while
      // the publisher's main one is live and known.
      const viaCatalogue = await probeKnownPublisher(finalUrl)
      if (viaCatalogue) return viaCatalogue

      // We DID find a feed link and it was dead or empty. "We couldn't find a feed on this page"
      // would be false, and would hand back the research task we had just done for them.
      if (lastFailure && !lastFailure.ok) {
        return {
          ok: false,
          code: lastFailure.code,
          reason: `This page points at a feed we couldn’t use — ${lastFailure.reason}`,
        }
      }

      // ENG-640 — last, the usual paths. Bounded to COMMON_FEED_PATHS, and stopped at the first
      // wall: a host that answers 401/403 to /feed will answer it to /rss too.
      const origin = new URL(finalUrl).origin
      for (const path of COMMON_FEED_PATHS) {
        const guess = await probeFeedUrl(`${origin}${path}`, false)
        if (guess.ok) return { ...guess, discoveredFrom: finalUrl }
        if (guess.code === 'unreachable' && /blocks automated readers/.test(guess.reason)) break
      }
    }
    // ENG-638 — plain words, and what to do next.
    return {
      ok: false,
      code: 'not_a_feed',
      reason:
        'We couldn’t find a feed on this page. Try the site’s RSS page, or paste the feed address.',
    }
  }

  const items = parseFeed(body)
  const itemCount = items.length
  if (itemCount === 0) {
    // A well-formed feed with no items. Real, and a trap: The National's `category/uae/` path answers
    // exactly this, so an operator would save a source that can never produce a story.
    return {
      ok: false,
      code: 'empty_feed',
      reason: 'That is a feed, but it has no stories in it right now. Check the link, or try again later.',
    }
  }

  /**
   * ENG-640 — a feed that parses is not a feed that works. WSJ Markets passed every check above
   * (HTTP 200, a feed root, 20 items) and contributed nothing to a morning: its newest item was
   * dated January 2025. Refused plainly, with the month, so the client knows it is the feed and
   * not the link. Judged only when the feed DATES its items — Wamda's "EEST" and Mint's empty
   * `<pubDate>` parse to nothing, and "no dates" is not "old".
   */
  const newestAt = newestItemDate(items)
  if (newestAt && ageInDays(newestAt) > FROZEN_FEED_MAX_AGE_DAYS) {
    const since = new Date(newestAt).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
    return {
      ok: false,
      code: 'frozen_feed',
      reason: `This feed hasn’t published anything since ${since} — it looks abandoned. Try the site’s newer feed address, or pick a similar publication below.`,
    }
  }

  const normalized = normalizeFeedUrl(finalUrl)
  if (!normalized) {
    // A redirect landed somewhere unusable. Refuse rather than store the pre-redirect URL, which
    // would be a row pointing at a fetch we never actually validated.
    return {
      ok: false,
      code: 'unreachable',
      reason: 'Could not reach it — the link redirects somewhere we cannot read.',
    }
  }

  return {
    ok: true,
    finalUrl,
    // A URL we already ingest under a hand-written baseline id adopts THAT id, so the row reads back
    // the articles the cron actually stored.
    sourceSlug: baselineSourceForFeedUrl(finalUrl)?.id ?? sourceSlugForFeedUrl(finalUrl),
    itemCount,
    newestAt,
  }
}

/**
 * ENG-640 — the catalogue's answer for a pasted address, probed like any other URL.
 *
 * `null` when the catalogue does not know the host, so the caller carries on. A known publisher
 * marked `unavailable` answers the plain refusal the catalogue records for it — "Dow Jones froze
 * its public feeds… try MarketWatch" — which beats "paste its feed address" for a site that has
 * none. A known live feed is probed through {@link probeFeedUrl} with discovery OFF: the catalogue
 * names a feed, and a feed that stopped being one since verification fails the same gates.
 */
async function probeKnownPublisher(pageUrl: string): Promise<ProbeResult | null> {
  const publisher = knownPublisherForUrl(pageUrl)
  if (!publisher) return null
  const feed = defaultFeedFor(publisher)
  if (!feed) {
    return {
      ok: false,
      code: 'unreachable',
      reason: publisher.unavailable ?? `${publisher.name} cannot be read by us. Pick a similar publication below.`,
    }
  }
  const probe = await probeFeedUrl(feed.url, false)
  if (!probe.ok) return probe
  return { ...probe, discoveredFrom: pageUrl, discoveredTitle: knownFeedTitle(publisher, feed) }
}

/** The newest dated item's timestamp, or null when the feed dates nothing. Future dates count as now. */
export function newestItemDate(items: readonly { publishedAt: string | null }[]): string | null {
  let newest: number | null = null
  for (const item of items) {
    if (!item.publishedAt) continue
    const ms = Date.parse(item.publishedAt)
    if (!Number.isFinite(ms)) continue
    if (newest === null || ms > newest) newest = ms
  }
  return newest === null ? null : new Date(newest).toISOString()
}

/** Whole days between an ISO timestamp and now; never negative — an item dated tomorrow is fresh. */
export function ageInDays(iso: string, now: Date = new Date()): number {
  return Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 86_400_000))
}

/** "today", "yesterday", "5 days ago", "20 months ago" — how a client would say it. */
export function describeAge(iso: string, now: Date = new Date()): string {
  const days = ageInDays(iso, now)
  if (days === 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 60) return `${days} days ago`
  const months = Math.floor(days / 30)
  return `${months} months ago`
}

// ── Enable / disable / remove ──────────────────────────────────────────────

/**
 * Turn a feed on or off for a workspace.
 *
 * Disabling is not deleting: the row keeps its fetch history, and the cron stops fetching it only
 * when NO workspace has it enabled (the planner reads `enabled = true` rows). A client turning off a
 * feed nine others read changes what THEY see, not what the platform ingests.
 *
 * Scoped by workspace as well as id, so a caller who is authorised for workspace A cannot flip a row
 * belonging to workspace B by guessing its uuid.
 */
export async function setWorkspaceFeedEnabled(
  client: SupabaseClient,
  args: { workspaceId: string; feedId: string; enabled: boolean },
): Promise<WorkspaceFeedSource | null> {
  const { data, error } = await client
    .from('workspace_feed_sources')
    .update({ enabled: args.enabled, updated_at: new Date().toISOString() })
    .eq('id', args.feedId)
    .eq('client_workspace_id', args.workspaceId)
    .select(FEED_COLUMNS)
    .maybeSingle()

  if (error) throw new Error(`setWorkspaceFeedEnabled failed: ${error.message}`)
  return (data as unknown as WorkspaceFeedSource) ?? null
}

/**
 * Remove a feed from a workspace's list.
 *
 * Deletes the subscription only. `feed_articles` rows already ingested under that slug are global
 * and stay — they may be another workspace's candidates, and they are the evidence behind stories
 * already planned or published.
 *
 * @returns true when a row was removed, false when there was nothing to remove.
 */
export async function removeWorkspaceFeed(
  client: SupabaseClient,
  args: { workspaceId: string; feedId: string },
): Promise<boolean> {
  const { data, error } = await client
    .from('workspace_feed_sources')
    .delete()
    .eq('id', args.feedId)
    .eq('client_workspace_id', args.workspaceId)
    .select('id')

  if (error) throw new Error(`removeWorkspaceFeed failed: ${error.message}`)
  return (data?.length ?? 0) > 0
}

// ── Reading a workspace's candidates ───────────────────────────────────────

export interface WorkspaceFeedArticle {
  id: string
  source: string | null
  source_url: string | null
  title: string | null
  summary: string | null
  published_at: string | null
  credibility: number
  /** The tier of the workspace feed this article arrived through; `null` if no enabled feed claims it. */
  tier: FeedTier | null
}

/**
 * The tier of the feed a `feed_articles.source` value came from.
 *
 * Joined in code rather than in SQL on purpose: `feed_articles` has no foreign key to
 * `workspace_feed_sources` and must not grow one — the article table is global and the tier is a
 * per-workspace editorial opinion about the same row.
 */
export function feedTierForSlug(
  feeds: Pick<WorkspaceFeedSource, 'source_slug' | 'tier' | 'enabled'>[],
  slug: string | null,
): FeedTier | null {
  if (!slug) return null
  return feeds.find((feed) => feed.enabled && feed.source_slug === slug)?.tier ?? null
}

/**
 * The workspace's candidate stories: recent `feed_articles` from its ENABLED feeds, newest first.
 *
 * ⚠ SERVICE CLIENT ONLY. This reads `workspace_feed_sources`, which is `REVOKE ALL … FROM anon,
 * authenticated`, so a browser/SSR client raises Postgres 42501 (permission denied) — it does not
 * quietly return an empty candidate list. Authorize the human first (`resolveWorkspaceActor`), then
 * pass the service client it hands back.
 *
 * ── The `published_at` trap ──
 *
 * Some real feeds carry no date at all (MEED publishes no `<pubDate>`, so every one of its rows
 * lands with `published_at` NULL). A bare `published_at >= since` silently drops every one of them
 * forever — the feed shows healthy in the list, and the morning run reports a thin day. So the window
 * falls back to `created_at`, which ingest always sets, for the dateless rows only. Undated rows sort
 * after dated ones, since "we do not know when this happened" should never lead a day.
 */
export async function listFeedArticlesForWorkspace(
  client: SupabaseClient,
  args: {
    workspaceId: string
    sinceIso: string
    limit?: number
    /**
     * ENG-1025 — the replay's ceiling: only rows that were IN the table before this instant and
     * published before it. Omitted, the query is exactly what it always was.
     */
    untilIso?: string
  },
): Promise<WorkspaceFeedArticle[]> {
  const since = new Date(args.sinceIso)
  if (Number.isNaN(since.getTime())) {
    throw new Error(`listFeedArticlesForWorkspace: sinceIso is not a date (${args.sinceIso})`)
  }
  const sinceParam = since.toISOString()
  const limit = Math.min(Math.max(1, args.limit ?? DEFAULT_ARTICLE_LIMIT), MAX_ARTICLE_LIMIT)

  const feeds = await listWorkspaceFeeds(client, args.workspaceId)
  const enabledSlugs = [...new Set(feeds.filter((f) => f.enabled).map((f) => f.source_slug))]
  // No enabled feed is not an error and not an empty database — it is a workspace whose setup
  // interview has not run yet. Returning early also keeps `.in('source', [])` (which matches
  // nothing but still costs a round trip) off the hot path.
  if (enabledSlugs.length === 0) return []

  const { data, error } = await client
    .from('feed_articles')
    .select('id, source, source_url, title, summary, published_at, credibility')
    .in('source', enabledSlugs)
    .or(
      args.untilIso
        ? `and(published_at.gte."${sinceParam}",published_at.lt."${untilParam(args.untilIso)}",created_at.lt."${untilParam(args.untilIso)}"),`
          + `and(published_at.is.null,created_at.gte."${sinceParam}",created_at.lt."${untilParam(args.untilIso)}")`
        : `published_at.gte."${sinceParam}",and(published_at.is.null,created_at.gte."${sinceParam}")`,
    )
    .order('published_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(limit)

  if (error) throw new Error(`listFeedArticlesForWorkspace failed: ${error.message}`)

  return (data ?? []).map((row) => {
    const article = row as unknown as Omit<WorkspaceFeedArticle, 'tier'>
    return { ...article, tier: feedTierForSlug(feeds, article.source) }
  })
}

function untilParam(iso: string): string {
  const until = new Date(iso)
  if (Number.isNaN(until.getTime())) throw new Error(`listFeedArticlesForWorkspace: untilIso is not a date (${iso})`)
  return until.toISOString()
}

// ── Fetch bookkeeping (written by the ingest cron) ─────────────────────────

export interface FeedFetchStamp {
  last_fetched_at: string
  last_fetch_status: string
  last_fetch_error: string | null
}

/**
 * The stamp for one fetch outcome. Pure, so the cron's reporting can be asserted without a database.
 *
 * `status` always records what happened INCLUDING the item count on success, because "ok" alone
 * cannot distinguish a feed carrying twenty stories from one that has quietly gone empty — which is
 * precisely the state that reads as healthy right up until a morning run finds nothing.
 */
export function feedFetchStamp(
  outcome:
    | { ok: true; items: number; newestAt?: string | null }
    | { ok: false; reason: string },
  now: Date = new Date(),
): FeedFetchStamp {
  const last_fetched_at = now.toISOString()
  if (outcome.ok) {
    // ENG-640 — "ok: 20 items" was the whole status of a feed frozen since January 2025. The
    // newest item's age travels with the count, so step 2 and the morning's receipt can say
    // "20 items, newest 20 months ago" and never plain "ok". Readers match on the `ok:` prefix.
    const newest = outcome.newestAt ? `, newest ${describeAge(outcome.newestAt, now)}` : ''
    return outcome.items > 0
      ? { last_fetched_at, last_fetch_status: `ok: ${outcome.items} items${newest}`, last_fetch_error: null }
      : {
          last_fetched_at,
          last_fetch_status: 'empty: 0 items',
          last_fetch_error: 'feed parsed but contained 0 items',
        }
  }
  return { last_fetched_at, last_fetch_status: 'failed', last_fetch_error: outcome.reason }
}

/**
 * Record a fetch outcome against every `workspace_feed_sources` row sharing that feed URL.
 *
 * Best effort by contract: a stamp that fails must not fail the ingest run. The rows it writes are
 * bookkeeping — the articles are already stored, and losing a status line is a smaller harm than
 * aborting a tick that still has feeds to fetch.
 *
 * @returns the number of rows stamped, or 0 if the write failed (the reason is logged).
 */
export async function stampWorkspaceFeedFetch(
  client: SupabaseClient,
  feedIds: string[],
  stamp: FeedFetchStamp,
): Promise<number> {
  if (feedIds.length === 0) return 0
  const { data, error } = await client
    .from('workspace_feed_sources')
    .update({ ...stamp, updated_at: stamp.last_fetched_at })
    .in('id', feedIds)
    .select('id')

  if (error) {
    console.error('[workspace-feeds] fetch stamp failed:', error.message)
    return 0
  }
  return data?.length ?? 0
}
