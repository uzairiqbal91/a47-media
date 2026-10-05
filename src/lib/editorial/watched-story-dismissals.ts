/**
 * ENG-606 (ENG-594 U10) — "not this one", and what it suppresses afterwards.
 *
 * Andre's call, 2026-09-11: dismissing a watch-list story stops THAT STORY only. The account keeps
 * being read. A client saying "not this" is not saying "not them", and collapsing the two would
 * make the control unusable — nobody taps a button that might silently unfollow a publication.
 *
 * ── Two matchers, each where it is right ──
 *
 * A story is a CLUSTER of posts and the cluster changes between mornings: new posts arrive and
 * `clusterByStory` promotes whichever has the most engagement to lead. So the permalink that
 * identifies a story today may not identify it tomorrow.
 *
 *   {@link isDismissedNow}   exact url. Correct for the card, which is showing those exact stories.
 *   {@link dismissedFilter}  `sameStory` against the stored title. Correct for the next morning
 *                            run, where the same story comes back under a different lead post.
 *
 * `sameStory` is ENG-600's matcher, reused rather than re-invented — it already answers "do these
 * two texts describe one event?" for clustering and for matching a story to a news article. A
 * second notion of sameness disagrees with the first exactly where nothing tests it.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import type { AccountPost } from '@/lib/ingest/instagram-account-posts'
import type { UnreportedStory } from './social-origin'
import { buildWordWeights, sameStory } from './story-clusters'

export interface StoryDismissal {
  postUrl: string
  title: string
}

/** A pseudo-post so `sameStory` can compare two titles without a second matcher. */
function asPost(text: string): AccountPost {
  return {
    account: '@dismissed',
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

/** Every story this workspace has dismissed. */
export async function listStoryDismissals(
  client: SupabaseClient,
  workspaceId: string,
  /** ENG-1025 — replay: only the dismissals that existed at that morning. */
  before?: Date,
): Promise<StoryDismissal[]> {
  const query = client
    .from('watched_story_dismissals')
    .select('post_url, title')
    .eq('client_workspace_id', workspaceId)
  const { data, error } = await (before ? query.lt('dismissed_at', before.toISOString()) : query)

  if (error) {
    // A dismissal read that fails must not blank the section: showing a story the client dismissed
    // is a smaller wrong than showing none of them, and the next load recovers. Logged rather than
    // thrown for the same reason `loadFootageCandidates` tolerates a dead handle.
    console.error('[watched-story-dismissals] read failed', { workspaceId, error: error.message })
    return []
  }
  return (data ?? []).map((row) => ({ postUrl: row.post_url, title: row.title }))
}

/**
 * Record one. Idempotent by the table's UNIQUE — a double-tap is one decision, not two rows.
 *
 * `dismissedBy` is the human actor the route reauthorised, never the service identity.
 */
export async function dismissStory(
  client: SupabaseClient,
  input: { workspaceId: string; postUrl: string; title: string; actorUserId: string },
): Promise<void> {
  const { error } = await client
    .from('watched_story_dismissals')
    .upsert(
      {
        client_workspace_id: input.workspaceId,
        post_url: input.postUrl,
        title: input.title,
        dismissed_by: input.actorUserId,
      },
      { onConflict: 'client_workspace_id,post_url', ignoreDuplicates: true },
    )
  if (error) throw new Error(error.message)
}

/**
 * Is this exact story on the dismissed list right now?
 *
 * Url equality, deliberately. The card is showing the stories the plan recorded, so the permalink
 * it holds IS the one that was dismissed — matching by text here would be slower and could suppress
 * a genuinely different story that happens to read alike.
 */
export function isDismissedNow(story: { postUrl: string }, dismissals: readonly StoryDismissal[]): boolean {
  if (!story.postUrl) return false
  return dismissals.some((d) => d.postUrl === story.postUrl)
}

/**
 * Drop every story the client has dismissed, including one re-detected under a new lead post.
 *
 * ⚠ This is the half that makes dismiss mean anything. The watched-account read covers the last 24
 * hours, so this morning's post is still in range at tomorrow's run and the story comes back —
 * usually with a different lead, because a post gains engagement overnight. Filtering on the url
 * alone would show the client the story they dismissed yesterday, which is the complaint again.
 *
 * The weighting is built over the stories AND the dismissed titles together, so a word common to
 * the day counts as little in one direction as the other — the same reason `applySocialOrigin`
 * weights over everything it compares rather than per pair.
 */
export function dismissedFilter(
  stories: readonly UnreportedStory[],
  dismissals: readonly StoryDismissal[],
): UnreportedStory[] {
  if (dismissals.length === 0) return [...stories]

  const weights = buildWordWeights([
    ...stories.map((s) => s.title),
    ...dismissals.map((d) => d.title),
  ])

  return stories.filter((story) => {
    if (story.postUrl && dismissals.some((d) => d.postUrl === story.postUrl)) return false
    const post = asPost(story.title)
    return !dismissals.some((d) => sameStory(post, asPost(d.title), weights))
  })
}
