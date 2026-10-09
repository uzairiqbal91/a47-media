/**
 * ENG-1196 — a chat reel also looks through the client's own Instagram watch list for the story.
 *
 * Instagram has no topic search we can use (ENG-1170: the hashtag reader returns old, unrelated
 * posts), so until now a chat reel found Instagram videos only from a pasted link. Andre, 9 Oct:
 * read the recent posts of the Instagram accounts the client already watches, a few cents a search.
 *
 * Only accounts read for ideas and with reposting on (the same switches the morning's video hunt
 * honours), at most {@link WATCH_LIST_ACCOUNTS}, the last 24 hours, a small
 * spend cap each. A post is offered when it is a video whose caption tells the same story
 * (`sameStory`, the matcher the watch list uses everywhere); the watch then checks the video itself
 * shows the story (ENG-1182) and fits the brand.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { normalizeFootageHandle, readStoredFootageAccounts } from '@/lib/editorial/footage-accounts'
import { buildWordWeights, sameStory } from '@/lib/editorial/story-clusters'
import type { CostSink } from './fetch-instagram-clip'
import { SINGLE_POST_MAX_CHARGE_USD } from '@/lib/ingest/apify'
import { readRecentPostsForAccount, type AccountPost } from '@/lib/ingest/instagram-account-posts'
import { neverRepostKey } from '@/lib/editorial/never-repost'

/** At most this many watched accounts are read for one chat reel. */
export const WATCH_LIST_ACCOUNTS = 6
const POSTS_PER_ACCOUNT = 10
const WINDOW_HOURS = 24
/**
 * Measured ≈ $0.0022 a post (6 Oct), so ten posts cost about 2c. The cap is the one this actor is
 * known to accept for a small run (`SINGLE_POST_MAX_CHARGE_USD`); a smaller one is unproven, and a
 * refused cap would silently read nothing.
 */
const MAX_CHARGE_PER_ACCOUNT_USD = SINGLE_POST_MAX_CHARGE_USD
/** The reads run beside the X and TikTok search; one slow account never holds the reel. */
const READ_BUDGET_MS = 85_000

export interface WatchListVideo {
  postUrl: string
  account: string
  platform: 'instagram'
  caption: string
  views: number | null
  likes: number | null
}

/** The Instagram handles (`@handle`) a chat reel may read and repost from: read for ideas, reposting on. Throws on a failed read. */
export async function watchListInstagramAccounts(service: SupabaseClient, workspaceId: string): Promise<string[]> {
  const { data, error } = await service.from('editorial_routines').select('cleared_footage_accounts').eq('client_workspace_id', workspaceId)
  if (error) throw new Error(`the watch list could not be read: ${error.message}`)
  const handles = new Set<string>()
  for (const row of (data ?? []) as Array<{ cleared_footage_accounts: unknown }>) {
    for (const account of readStoredFootageAccounts(row.cleared_footage_accounts)) {
      // The morning hunt's own switches (`video-candidates.ts`): read for ideas, reposting on. `clips_allowed`
      // is ENG-557's licensed-footage tick for a different use, and is off on most lists.
      if ((account.platform ?? 'instagram') !== 'instagram' || account.read_for_ideas === false || account.repost_videos === false) continue
      handles.add(normalizeFootageHandle(account.handle))
    }
  }
  return [...handles].slice(0, WATCH_LIST_ACCOUNTS)
}

/** The posts that are videos telling this story, most watched first; never a never-repost account. PURE. */
export function storyVideosFromPosts(story: string, posts: readonly AccountPost[], blocked: ReadonlySet<string>): WatchListVideo[] {
  const videos = posts.filter((post) => (post.postType ?? '').toLowerCase() === 'video' && post.caption.trim() !== '')
  if (videos.length === 0) return []
  const weights = buildWordWeights([story, ...videos.map((post) => post.caption)])
  const asPost = { ...videos[0], caption: story, postUrl: '', account: '' } as AccountPost
  const seen = new Set<string>()
  return videos
    .filter((post) => sameStory(asPost, post, weights))
    .filter((post) => !blocked.has(neverRepostKey('instagram', post.account)) && !(post.foundThrough && blocked.has(neverRepostKey('instagram', post.foundThrough))))
    .filter((post) => (seen.has(post.postUrl) ? false : (seen.add(post.postUrl), true)))
    .sort((a, b) => (b.views ?? b.likes ?? -1) - (a.views ?? a.likes ?? -1))
    .map((post) => ({ postUrl: post.postUrl, account: post.account, platform: 'instagram' as const, caption: post.caption, views: post.views, likes: post.likes }))
}

/**
 * The client's watched Instagram accounts' recent videos of this story. [] when none, when the
 * list is empty, or when the reads fail — the X and TikTok search still runs.
 */
export async function watchListVideosForStory(
  service: SupabaseClient,
  params: { workspaceId: string; stories: readonly string[]; blocked: ReadonlySet<string>; sink: CostSink },
  deps: { read?: typeof readRecentPostsForAccount; now?: Date } = {},
): Promise<Map<string, WatchListVideo[]>> {
  const out = new Map<string, WatchListVideo[]>(params.stories.map((story) => [story, []]))
  const handles = await watchListInstagramAccounts(service, params.workspaceId).catch(() => [] as string[])
  if (handles.length === 0) return out
  const read = deps.read ?? readRecentPostsForAccount
  // One read per account serves every story of a roundup.
  const reads = handles.map((handle) => read({ handle, limit: POSTS_PER_ACCOUNT, maxPosts: POSTS_PER_ACCOUNT, windowHours: WINDOW_HOURS, maxChargeUsd: MAX_CHARGE_PER_ACCOUNT_USD, ...(deps.now ? { now: deps.now } : {}) }, params.sink)
    .then((outcome) => outcome.posts)
    .catch(() => [] as readonly AccountPost[]))
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<'late'>((resolve) => { timer = setTimeout(() => resolve('late'), READ_BUDGET_MS) })
  const settled = await Promise.race([Promise.all(reads), timeout]).finally(() => clearTimeout(timer))
  if (settled === 'late') return out
  const posts = settled.flat()
  for (const story of params.stories) out.set(story, storyVideosFromPosts(story, posts, params.blocked))
  return out
}

/** ENG-1196 — the watch list's best, then the search's, then the watch list's next, and so on. PURE. */
export function interleave<A, B>(first: readonly A[], second: readonly B[]): Array<A | B> {
  const out: Array<A | B> = []
  for (let i = 0; i < Math.max(first.length, second.length); i++) {
    if (i < first.length) out.push(first[i])
    if (i < second.length) out.push(second[i])
  }
  return out
}
