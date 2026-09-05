/**
 * Feed idea-card builder (Phase C / U8, R11/R12/R13).
 *
 * The piece the U8 spec called "the builder" — until it existed nothing wrote
 * `feed_idea_cards`, so `GET /api/feed/[workspaceId]` always returned
 * `state:'empty'` (issue #269). For one regulated workspace and one day, this:
 *
 *   1. groups the day's clustered `feed_articles` into candidate clusters and
 *      derives per-cluster rank aggregates (credibility, velocity, recency, label);
 *   2. ranks the candidates with the pure rank module (`rankIdeas`/`compareIdeas`/
 *      `scoreIdea` — `src/lib/feed/rank.ts`);
 *   3. derives a local angle / demotes a no-nexus story with `deriveLocalAngle`
 *      (`src/lib/feed/localize.ts`) — never force-fitting a fabricated angle (R13);
 *   4. HARD-screens each candidate through the advisory compliance checker
 *      (`runAdvisoryCheck`, `src/lib/compliance/check.ts`) — a candidate that hits a
 *      `fail`-severity prohibited phrase is EXCLUDED (never minted as a card); a
 *      `warn` is minted with `compliance_flag='amber'`;
 *   5. UPSERTS the surviving ranked rows into `feed_idea_cards`, idempotent on the
 *      unique `(client_workspace_id, cluster_id, for_date)` index so a daily rebuild
 *      updates in place rather than duplicating.
 *
 * Pure-ish: the DB client is injected so the orchestration is unit-testable with a
 * mock client (the cron route in `feed-build/route.ts` does auth + workspace fan-out).
 */

import type { SupabaseClient } from '@supabase/supabase-js'
import { type RankableIdea, rankIdeas, scoreIdea } from './rank'
import { type FeedLane, deriveLocalAngle } from './localize'
import { feedJurisdictionTag } from './sources'
import { runAdvisoryCheck } from '@/lib/compliance/check'
import { loadResolvedRuleset } from '@/lib/compliance/ruleset-store'
import type { ResolvedRuleset } from '@/lib/compliance/ruleset'

type DbClient = SupabaseClient<any, any, any>

type ComplianceFlag = 'clear' | 'amber' | 'hard_gated'

/**
 * Recency window for the build (R11). `cluster_status='clustered'` is a PERMANENT terminal state
 * (the feed-cluster cron never resets it), so an unbounded SELECT would grow O(all clustered
 * articles ever) — silently truncating at PostgREST's 1000-row default cap AND stamping stale
 * stories with today's `for_date`. Bound the fetch to the recent window so today's feed reflects
 * recent news; the read route (`GET /api/feed/[workspaceId]`) trusts `for_date` with no recency
 * filter, so the bound must live here. Tune if the feed should reach back further for evergreen lanes.
 */
const BUILD_LOOKBACK_DAYS = 7
/** Hard ceiling on articles pulled per (workspace, day). Ordered newest-first, so a cap hit keeps
 * the freshest stories; a hit is logged loudly (a silent 1000-row truncation reads as "covered all"). */
const MAX_BUILD_ARTICLES = 2000

/** A clustered source article for the build day. */
export interface FeedArticleRow {
  id: string
  title: string | null
  summary: string | null
  cluster_id: string | null
  credibility: number | null
  velocity: number | null
  published_at: string | null
}

/** Per-cluster aggregate the rank + localize + screen steps operate on. */
interface ClusterCandidate {
  clusterId: string
  /** Cluster label / lead title — the human-facing story name. */
  label: string
  /** Concatenated scannable text (titles + summaries) for the compliance screen. */
  scanText: string
  /** Aggregated source credibility (0..1), mean across members. */
  credibility: number
  /** Aggregated trend velocity (0..1), max across members. */
  velocity: number
  /** Freshest member recency (ms epoch) or null. */
  publishedAtMs: number | null
}

/** The row shape the builder upserts into feed_idea_cards. */
export interface IdeaCardInsert {
  client_workspace_id: string
  cluster_id: string
  lane: FeedLane
  score: number
  relevance_reasoning: string | null
  trend_signal: string | null
  credibility: number
  compliance_flag: ComplianceFlag
  localized_angle: string | null
  for_date: string
}

export interface BuildResult {
  /** Cards upserted (clear + amber). */
  written: number
  /** Candidates excluded by the HARD compliance screen (fail severity). */
  filtered: number
  /** Distinct clusters considered for the day. */
  candidates: number
}

/** Clamp a possibly-dirty 0..1 signal (NaN/absent → 0). */
function clamp01(n: number | null | undefined): number {
  if (n == null || !Number.isFinite(n)) return 0
  if (n < 0) return 0
  if (n > 1) return 1
  return n
}

/** A local-nexus heuristic in 0..1 — pure, LLM-free (mirrors localize.ts v1.0). */
function localNexusFor(jurisdiction: string, candidate: ClusterCandidate): number {
  // v1.0 nexus signal: does the story's text name the workspace jurisdiction (or a
  // common token for it)? A real mention is a defensible hook; absence demotes (R13).
  const text = candidate.scanText.toLowerCase()
  const j = (jurisdiction || '').trim().toLowerCase()
  if (!j) return 0
  const tokens = new Set<string>([j])
  if (j === 'uae' || j.startsWith('ae')) {
    tokens.add('uae')
    tokens.add('dubai')
    tokens.add('abu dhabi')
    tokens.add('emirates')
    tokens.add('dfsa')
  }
  for (const t of Array.from(tokens)) {
    if (t && text.includes(t)) return 0.8
  }
  return 0
}

/**
 * Group the day's clustered articles into per-cluster candidates. Articles without a
 * cluster_id are skipped (they can't seed an idea card — the FK is NOT NULL).
 */
export function buildClusterCandidates(articles: FeedArticleRow[]): ClusterCandidate[] {
  const byCluster = new Map<string, FeedArticleRow[]>()
  for (const a of articles) {
    if (!a.cluster_id) continue
    const list = byCluster.get(a.cluster_id) ?? []
    list.push(a)
    byCluster.set(a.cluster_id, list)
  }

  const candidates: ClusterCandidate[] = []
  for (const [clusterId, members] of byCluster) {
    const credibilities = members.map((m) => clamp01(m.credibility))
    const credibility =
      credibilities.length > 0 ? credibilities.reduce((s, v) => s + v, 0) / credibilities.length : 0
    const velocity = members.reduce((mx, m) => Math.max(mx, clamp01(m.velocity)), 0)

    let publishedAtMs: number | null = null
    for (const m of members) {
      if (!m.published_at) continue
      const ms = Date.parse(m.published_at)
      if (!Number.isNaN(ms)) publishedAtMs = publishedAtMs == null ? ms : Math.max(publishedAtMs, ms)
    }

    const label =
      members.map((m) => (m.title ?? '').trim()).find((t) => t.length > 0) ?? 'this story'
    const scanText = members
      .flatMap((m) => [m.title, m.summary])
      .filter((s): s is string => typeof s === 'string' && s.length > 0)
      .join('\n')

    candidates.push({ clusterId, label, scanText, credibility, velocity, publishedAtMs })
  }
  return candidates
}

/** A rankable projection of a cluster candidate (the four 0..1 factors + tiebreak inputs). */
function toRankable(c: ClusterCandidate): RankableIdea & { candidate: ClusterCandidate } {
  return {
    id: c.clusterId,
    // v1.0 heuristics: relevance/brand-fit are credibility-led priors (no per-client
    // model yet), timeliness is the trend velocity, source credibility is the prior.
    clientRelevance: Math.max(c.credibility, 0.5),
    brandFit: Math.max(c.credibility, 0.5),
    timeliness: Math.max(c.velocity, 0.1),
    sourceCredibility: c.credibility,
    publishedAtMs: c.publishedAtMs,
    candidate: c,
  }
}

/**
 * Build (rank → localize → compliance-screen → upsert) the idea cards for ONE
 * regulated workspace + day. The client is injected (service-role in prod).
 *
 * Idempotency: the final write is an UPSERT on the unique
 * (client_workspace_id, cluster_id, for_date) index — a re-run for the same day
 * overwrites in place, never duplicating.
 *
 * The compliance screen is HARD here even though the underlying checker is advisory:
 * a `fail`-severity prohibited phrase EXCLUDES the candidate (no card is minted); a
 * `warn` mints an amber card. Mirrors the read-path HARD filter in
 * `GET /api/feed/[workspaceId]`, so a failing idea never even lands in the table.
 */
export async function buildFeedCardsForWorkspace(
  client: DbClient,
  args: { workspaceId: string; jurisdiction: string; forDate: string },
): Promise<BuildResult> {
  const { workspaceId, jurisdiction, forDate } = args

  // Pull the RECENT clustered articles for this jurisdiction. cluster_status must be 'clustered'
  // (the feed-cluster cron's terminal state) and they must carry a cluster. Bound to the lookback
  // window (clustered is permanent → an unbounded read grows forever and silently truncates at the
  // 1000-row cap), ordered freshest-first and capped so a cap hit keeps the freshest stories.
  const dayMs = Date.parse(`${forDate}T00:00:00.000Z`)
  const anchorMs = Number.isFinite(dayMs) ? dayMs : Date.now()
  const windowStartIso = new Date(anchorMs - BUILD_LOOKBACK_DAYS * 24 * 60 * 60 * 1000).toISOString()

  // `jurisdiction` here is the WORKSPACE code from compliance_workspace_config
  // ('AE-CMA' on production); feed_articles rows carry the feed TAG ('UAE'). This
  // query compared the two directly and therefore matched nothing, so the build
  // would have minted zero cards even once ingest was fixed (ENG-305). Translate.
  // Everything BELOW still uses the original code — the ruleset resolver and the
  // local-angle derivation both want the regulator, not the feed tag.
  const articleJurisdiction = feedJurisdictionTag(jurisdiction)

  const { data: rows, error: fetchErr } = await client
    .from('feed_articles')
    .select('id, title, summary, cluster_id, credibility, velocity, published_at')
    .eq('jurisdiction', articleJurisdiction)
    .eq('cluster_status', 'clustered')
    .not('cluster_id', 'is', null)
    // Window on created_at (NOT NULL), never published_at (NULLABLE). A `.gte()`
    // on a nullable column silently DROPS every undated row, and MEED — one of the
    // four live sources — publishes no <pubDate> at all, so windowing on
    // published_at would discard that entire source without a trace. created_at is
    // when we ingested the row, which under a daily ingest is an honest recency
    // proxy and, unlike published_at, cannot be null.
    .gte('created_at', windowStartIso)
    // Order by INGESTION time, for exactly the reason the window above uses it.
    //
    // This used to be `published_at DESC NULLS LAST`, which sorted every undated row to the very
    // back of the result. That was harmless only while the whole window fitted inside the cap —
    // "sorts last" and "is excluded" are the same thing once the LIMIT bites, and the undated rows
    // are the FIRST casualties. ENG-551 removed the slack that made it safe: ingest moved from
    // daily to every 30 minutes and now unions in each client's own feeds, so a 7-day window can
    // exceed MAX_BUILD_ARTICLES. MEED publishes no <pubDate> at all, so the old ordering would have
    // quietly turned "one source has no dates" into "one source is never built from" — the very
    // failure the created_at window three lines up was written to prevent.
    //
    // `created_at` is NOT NULL and records when we ingested the row, so it ranks dated and undated
    // articles on the same scale instead of exiling one group to the tail.
    .order('created_at', { ascending: false })
    .limit(MAX_BUILD_ARTICLES)

  if (fetchErr) throw new Error(`feed-build fetch articles failed: ${fetchErr.message}`)

  const articles = (rows ?? []) as FeedArticleRow[]
  if (articles.length >= MAX_BUILD_ARTICLES) {
    // Loud, not silent, and specific about WHO was dropped. "Oldest stories" was the old wording
    // and it named the wrong victim: under the previous `published_at` ordering the rows cut first
    // were the UNDATED ones, whatever their age. The read now orders by ingestion time, so the
    // sentence below is true — but only while that stays true, which is why it says which clock it
    // means.
    console.warn(
      `[feed-build] ${workspaceId}/${jurisdiction} hit the ${MAX_BUILD_ARTICLES}-article cap for ` +
        `${forDate} (window ≥ ${windowStartIso}); the LEAST RECENTLY INGESTED stories in-window ` +
        `were dropped this run — by created_at, not by publication date, so undated sources are ` +
        `cut on the same terms as dated ones. Raise the cap or shorten BUILD_LOOKBACK_DAYS if this ` +
        `recurs.`,
    )
  }
  const candidates = buildClusterCandidates(articles)
  if (candidates.length === 0) return { written: 0, filtered: 0, candidates: 0 }

  // Resolve the workspace ruleset ONCE for the HARD pre-screen. A regulated
  // workspace with no resolvable baseline is a misconfiguration — surface it loudly
  // rather than mint un-screened finance ideas.
  let resolved: ResolvedRuleset
  try {
    resolved = await loadResolvedRuleset(client, workspaceId, jurisdiction)
  } catch (e) {
    throw new Error(
      `feed-build ruleset resolution failed for ${workspaceId}/${jurisdiction}: ${(e as Error).message}`,
    )
  }

  // Rank highest-first (pure, deterministic — daily rebuild is reproducible).
  const ranked = rankIdeas(candidates.map(toRankable))

  const inserts: IdeaCardInsert[] = []
  let filtered = 0

  for (const r of ranked) {
    const c = r.candidate

    // HARD compliance screen: a fail-severity prohibited phrase excludes the
    // candidate entirely (no card minted); a warn downgrades to amber.
    const report = runAdvisoryCheck(c.scanText, resolved, { jurisdiction })
    if (report.status === 'fail') {
      filtered++
      continue
    }
    const complianceFlag: ComplianceFlag = report.status === 'warn' ? 'amber' : 'clear'

    // Localize: derive a local angle for a high-velocity story WITH a nexus, or
    // DEMOTE (no fabricated angle) when the nexus is too weak (R12/R13).
    const decision = deriveLocalAngle({
      jurisdiction,
      velocity: c.velocity,
      localNexusScore: localNexusFor(jurisdiction, c),
      storyLabel: c.label,
    })

    inserts.push({
      client_workspace_id: workspaceId,
      cluster_id: c.clusterId,
      lane: decision.lane,
      score: scoreIdea(r),
      relevance_reasoning: decision.reason,
      trend_signal: `velocity ${clamp01(c.velocity).toFixed(2)}`,
      credibility: c.credibility,
      compliance_flag: complianceFlag,
      localized_angle: decision.localizedAngle,
      for_date: forDate,
    })
  }

  if (inserts.length === 0) return { written: 0, filtered, candidates: candidates.length }

  // Idempotent UPSERT on the unique (workspace, cluster, day) index — a daily
  // rebuild overwrites rather than duplicating (uq_feed_idea_cards_workspace_cluster_date).
  const { error: upsertErr } = await client
    .from('feed_idea_cards')
    .upsert(inserts, { onConflict: 'client_workspace_id,cluster_id,for_date' })

  if (upsertErr) throw new Error(`feed-build upsert failed: ${upsertErr.message}`)

  return { written: inserts.length, filtered, candidates: candidates.length }
}
