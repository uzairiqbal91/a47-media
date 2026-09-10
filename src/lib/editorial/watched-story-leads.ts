/**
 * ENG-606 (ENG-594 U10 step 4) — the story your accounts had first, coming back once the press
 * catches up.
 *
 * The payoff of the whole unit. Step 2 shows a story nobody has reported; this remembers it, and
 * when a paper the client already reads writes it up, the story returns as an ORDINARY MAKEABLE
 * PIECE carrying the sentence that justifies the watch list:
 *
 *     "Your accounts had this 2 days before Gulf News."
 *
 * ── Every match is `sameStory` ──
 *
 * ENG-600's matcher, reused for the third time here: it groups the posts, it matches a story to a
 * news article, and it matches a lead to today's story and to today's articles. A second notion of
 * sameness disagrees with the first exactly where nothing tests it — and that would show up as a
 * credit attached to the wrong story, which is a false claim about a client's own accounts.
 *
 * ── The window runs from `first_seen_at` ──
 *
 * Not from the last sighting. A story re-detected every morning — which is normal, the read covers
 * the last 24 hours — would otherwise renew its own lease and never expire.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { AccountPost } from '@/lib/ingest/instagram-account-posts'
import type { MorningCandidate } from './morning-pack'
import type { UnreportedStory } from './social-origin'
import { buildWordWeights, sameStory } from './story-clusters'

/** Andre's call: three mornings. Matches the not-a-repeat window the gates already use. */
export const LEAD_WATCH_DAYS = 3

const MS_PER_DAY = 86_400_000

export interface StoryLead {
  id: string
  title: string
  postUrl: string
  accounts: string[]
  firstPostedAt: string | null
  firstSeenAt: string
}

/** What a resolved lead contributes to the candidate that resolved it. */
export interface HeadStart {
  /** Distinct accounts that had it first. */
  accounts: string[]
  /** Who ran it first. */
  firstBy: string
  /** Whole hours between the client's post and the article. Always > 0 — see `headStartHours`. */
  hours: number
  /** The publication that caught up. */
  publisher: string
}

/** A candidate the watch list had before the press did. */
export interface ResolvedLead {
  leadId: string
  candidateId: string
  headStart: HeadStart
  publishedAt: string | null
}

/** A pseudo-post so `sameStory` can compare two texts without a second matcher. */
function asPost(text: string): AccountPost {
  return {
    account: '@lead',
    ownerConfirmed: false,
    caption: text,
    postUrl: '',
    postedAt: null,
    postType: null,
    engagement: null,
    likes: null,
    comments: null,
    views: null,
  }
}

/** A feed candidate → the text that stands in for a caption, exactly as `applySocialOrigin` does. */
function candidateText(candidate: MorningCandidate): string {
  return `${candidate.title} ${candidate.summary}`.trim()
}

/**
 * How long the client had it before the paper did, in whole hours. `null` when we did NOT have it
 * first.
 *
 * ⚠ The guard matters more than the arithmetic. `sameStory` can match today's story to an article
 * published BEFORE the post — a paper covering something, an account reposting it hours later.
 * Crediting that would tell a client they broke a story they in fact followed, which is the worst
 * thing this feature could say. No head start, no sentence.
 *
 * Measured post → article, never post → now: a story watched across a weekend would otherwise
 * report the gap to this morning rather than to the coverage.
 */
export function headStartHours(
  lead: Pick<StoryLead, 'firstPostedAt' | 'firstSeenAt'>,
  articlePublishedAt: string | null,
  now: Date,
): number | null {
  // The post's own time when we have it; our first sighting otherwise. Both are facts, and the
  // fallback is never later than the post — we can only see a post after it exists.
  const hadIt = new Date(lead.firstPostedAt ?? lead.firstSeenAt)
  if (Number.isNaN(hadIt.getTime())) return null

  const covered = articlePublishedAt ? new Date(articlePublishedAt) : now
  if (Number.isNaN(covered.getTime())) return null

  const hours = Math.floor((covered.getTime() - hadIt.getTime()) / 3_600_000)
  return hours > 0 ? hours : null
}

/** Every lead still inside the window and still waiting. */
export async function listOpenLeads(
  client: SupabaseClient,
  workspaceId: string,
  now: Date,
): Promise<StoryLead[]> {
  const cutoff = new Date(now.getTime() - LEAD_WATCH_DAYS * MS_PER_DAY).toISOString()
  const { data, error } = await client
    .from('watched_story_leads')
    .select('id, title, post_url, accounts, first_posted_at, first_seen_at')
    .eq('client_workspace_id', workspaceId)
    .is('resolved_at', null)
    .gte('first_seen_at', cutoff)

  if (error) {
    // A failed lead read costs today's credits, not today's card. Logged rather than thrown, the
    // same call `loadFootageCandidates` makes about a dead handle: one broken part of the morning
    // must not cost the morning.
    console.error('[watched-story-leads] read failed', { workspaceId, error: error.message })
    return []
  }

  return (data ?? []).map((row) => ({
    id: row.id,
    title: row.title,
    postUrl: row.post_url ?? '',
    accounts: Array.isArray(row.accounts)
      ? (row.accounts as unknown[]).filter((a): a is string => typeof a === 'string')
      : [],
    firstPostedAt: row.first_posted_at,
    firstSeenAt: row.first_seen_at,
  }))
}

/**
 * Which open leads has the press now covered?
 *
 * ⚠ ONE weighting over everything being compared — the leads and the candidates together — so a
 * word common to today's news counts as little against a lead as it does against another article.
 * Weighting per pair is how a matcher's behaviour starts depending on which pair it looked at
 * first.
 *
 * A lead claims at most one candidate and a candidate at most one lead: two credits on one story
 * would render twice, and one lead resolving against two articles would pick an arbitrary winner.
 */
export function resolveLeads(
  leads: readonly StoryLead[],
  candidates: readonly MorningCandidate[],
  now: Date,
): ResolvedLead[] {
  if (leads.length === 0 || candidates.length === 0) return []

  const weights = buildWordWeights([
    ...leads.map((l) => l.title),
    ...candidates.map(candidateText),
  ])

  const claimed = new Set<string>()
  const resolved: ResolvedLead[] = []

  for (const lead of leads) {
    const leadPost = asPost(lead.title)
    const match = candidates.find(
      (candidate) =>
        !claimed.has(candidate.id) && sameStory(leadPost, asPost(candidateText(candidate)), weights),
    )
    if (!match) continue

    const hours = headStartHours(lead, match.publishedAt, now)
    // Matched, but we did NOT have it first — see `headStartHours`. The lead still closes: the
    // press has covered the story, so it is no longer one nobody has reported. It simply earns no
    // sentence.
    claimed.add(match.id)
    resolved.push({
      leadId: lead.id,
      candidateId: match.id,
      publishedAt: match.publishedAt,
      headStart: {
        accounts: lead.accounts,
        firstBy: lead.accounts[0] ?? '@your accounts',
        hours: hours ?? 0,
        publisher: match.publisher,
      },
    })
  }

  return resolved
}

/**
 * Record today's unreported stories, and bump the ones already being watched.
 *
 * Matched against the open leads by `sameStory`, so a story re-detected under a different lead post
 * updates its row rather than starting a second one with a fresh window.
 */
export async function recordLeads(
  client: SupabaseClient,
  input: {
    workspaceId: string
    stories: readonly UnreportedStory[]
    openLeads: readonly StoryLead[]
    now: Date
  },
): Promise<void> {
  const { workspaceId, stories, openLeads, now } = input
  if (stories.length === 0) return

  const weights = buildWordWeights([
    ...stories.map((s) => s.title),
    ...openLeads.map((l) => l.title),
  ])

  const seen: string[] = []
  const fresh: Record<string, unknown>[] = []

  for (const story of stories) {
    const post = asPost(story.title)
    const existing = openLeads.find((lead) => sameStory(post, asPost(lead.title), weights))
    if (existing) {
      seen.push(existing.id)
      continue
    }
    fresh.push({
      client_workspace_id: workspaceId,
      title: story.title,
      post_url: story.postUrl,
      accounts: story.accounts,
      first_posted_at: story.firstPostedAt,
      first_seen_at: now.toISOString(),
      last_seen_at: now.toISOString(),
    })
  }

  if (fresh.length > 0) {
    const { error } = await client.from('watched_story_leads').insert(fresh)
    if (error) console.error('[watched-story-leads] insert failed', { workspaceId, error: error.message })
  }
  if (seen.length > 0) {
    const { error } = await client
      .from('watched_story_leads')
      .update({ last_seen_at: now.toISOString() })
      .in('id', seen)
    if (error) console.error('[watched-story-leads] touch failed', { workspaceId, error: error.message })
  }
}

/**
 * Close the leads the press caught up with.
 *
 * ⚠ Called AFTER the plan row is written, never during pack assembly. A run that fails between the
 * two would otherwise close a lead whose credit never reached a card — the story would be dropped
 * from the section as "reported" and never appear as a credited pick either. Losing it in both
 * directions is the one outcome worth ordering the writes around.
 */
export async function closeResolvedLeads(
  client: SupabaseClient,
  input: { resolved: readonly ResolvedLead[]; now: Date },
): Promise<void> {
  for (const lead of input.resolved) {
    const { error } = await client
      .from('watched_story_leads')
      .update({
        resolved_at: input.now.toISOString(),
        resolved_publisher: lead.headStart.publisher,
        resolved_published_at: lead.publishedAt,
      })
      .eq('id', lead.leadId)
    if (error) console.error('[watched-story-leads] close failed', { leadId: lead.leadId, error: error.message })
  }
}
