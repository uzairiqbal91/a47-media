/**
 * ENG-2099 (ENG-2006 part 3) — a Keep on the Ad review page with "Would I stop scrolling? = yes" is a
 * good example for that brand: "this worked". The video-ad paths (`plan_ad`'s notes and its Enhance
 * step) are given the brand's good examples after its lessons.
 *
 * No table of its own: the examples are read from `ad_reviews` (append only, the newest review of a
 * video is its verdict), joined to the brand's own `ad_test_videos`. A video counts only when its
 * NEWEST review is a Keep with a yes, made in the last {@link AD_GOOD_EXAMPLE_DAYS} days, so a later
 * Fix or Drop of the same video takes it back. A Keep with "no" teaches nothing. A Keep never makes a
 * lesson or a ban, and never touches one (the lessons live in `workspace_learning_rules`).
 *
 * Brand isolation: both reads are filtered on the brand's workspace, and every row is checked again
 * here, so no brand ever sees another brand's examples. A failed read gives no examples; it never
 * blocks a plan or an Enhance.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { boundLessonText } from '@/lib/learning/lessons'

/** Ken, 10 Nov (ENG-2006): good examples expire after 30 days. */
export const AD_GOOD_EXAMPLE_DAYS = 30
/** At most this many examples are given, the newest first. */
export const AD_GOOD_EXAMPLE_CAP = 5
const EXAMPLE_TEXT_MAX = 300
/** Reviews read per brand in the window. Far more than a person reviews in 30 days. */
const REVIEWS_READ = 200

export type AdGoodExample = {
  /** The `ad_reviews` row that made it an example. */
  id: string
  videoId: string
  template: string
  hook: string
  comment: string
  reviewedAt: string
}

export type AdReviewRow = {
  id?: unknown
  ad_test_video_id?: unknown
  client_workspace_id?: unknown
  verdict?: unknown
  stop_scrolling?: unknown
  comment?: unknown
  created_at?: unknown
}

export type AdTestVideoRow = {
  id?: unknown
  client_workspace_id?: unknown
  template?: unknown
  hook?: unknown
}

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

/** The start of the window: reviews from this moment on count. */
export function goodExampleSince(now: Date): string {
  return new Date(now.getTime() - AD_GOOD_EXAMPLE_DAYS * 24 * 60 * 60 * 1000).toISOString()
}

/**
 * Pure: the brand's good examples from its reviews (any order) and its test videos. Only this
 * workspace's rows, only each video's newest review, only a Keep with a yes, only inside the window,
 * the newest first, at most {@link AD_GOOD_EXAMPLE_CAP}.
 */
export function goodExamplesFrom(
  workspaceId: string,
  reviews: readonly AdReviewRow[],
  videos: readonly AdTestVideoRow[],
  now: Date,
): AdGoodExample[] {
  const since = Date.parse(goodExampleSince(now))
  const own = reviews
    .filter((row) => str(row.client_workspace_id) === workspaceId && str(row.id) && str(row.ad_test_video_id))
    .filter((row) => Date.parse(str(row.created_at)) >= since)
    .sort((a, b) => Date.parse(str(b.created_at)) - Date.parse(str(a.created_at)))
  const byVideo = new Map<string, AdTestVideoRow>()
  for (const video of videos) {
    if (str(video.client_workspace_id) === workspaceId && str(video.id)) byVideo.set(str(video.id), video)
  }
  const seen = new Set<string>()
  const examples: AdGoodExample[] = []
  for (const row of own) {
    const videoId = str(row.ad_test_video_id)
    if (seen.has(videoId)) continue
    // The newest review of the video is its verdict: an older Keep under a newer Fix does not count.
    seen.add(videoId)
    if (row.verdict !== 'keep' || row.stop_scrolling !== true) continue
    const video = byVideo.get(videoId)
    if (!video) continue
    examples.push({
      id: str(row.id),
      videoId,
      template: str(video.template),
      hook: str(video.hook),
      comment: str(row.comment),
      reviewedAt: str(row.created_at),
    })
    if (examples.length >= AD_GOOD_EXAMPLE_CAP) break
  }
  return examples
}

/** The brand's good examples now. Never throws: a failed read gives none. */
export async function loadAdGoodExamples(
  client: SupabaseClient,
  workspaceId: string,
  now: () => Date = () => new Date(),
): Promise<AdGoodExample[]> {
  try {
    const at = now()
    const reviews = await client
      .from('ad_reviews')
      .select('id, ad_test_video_id, client_workspace_id, verdict, stop_scrolling, comment, created_at')
      .eq('client_workspace_id', workspaceId)
      .gte('created_at', goodExampleSince(at))
      .order('created_at', { ascending: false })
      .limit(REVIEWS_READ)
    if (reviews.error) {
      console.error('[ads/good-examples] reviews read failed', { workspaceId, message: reviews.error.message })
      return []
    }
    const rows = (reviews.data ?? []) as AdReviewRow[]
    const kept = [...new Set(rows
      .filter((row) => row.verdict === 'keep' && row.stop_scrolling === true)
      .map((row) => str(row.ad_test_video_id))
      .filter(Boolean))]
    if (kept.length === 0) return []
    const videos = await client
      .from('ad_test_videos')
      .select('id, client_workspace_id, template, hook')
      .eq('client_workspace_id', workspaceId)
      .in('id', kept)
    if (videos.error) {
      console.error('[ads/good-examples] videos read failed', { workspaceId, message: videos.error.message })
      return []
    }
    return goodExamplesFrom(workspaceId, rows, (videos.data ?? []) as AdTestVideoRow[], at)
  } catch (error) {
    console.error('[ads/good-examples] read threw', { workspaceId, message: error instanceof Error ? error.message : 'unknown' })
    return []
  }
}

/** Double quotes of any kind: Enhance's lock reads them as spoken lines, so examples never carry one. */
const DOUBLE_QUOTES = /["“”„‟«»]/g
const plain = (text: string) => text.replace(DOUBLE_QUOTES, "'").replace(/\s+/g, ' ').trim()
const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

/**
 * One example as a `plan_ad` note line: the template, the hook and, for a staff caller, what the
 * reviewer said. Ad review is staff only, so a brand owner who is not staff never sees the comment.
 * `clean` applies the brand's caption bans (emoji, hashtags, exclamation marks) to the words shown.
 */
export function goodExampleForPlan(
  example: AdGoodExample,
  options: { withComment?: boolean; clean?: (text: string) => string } = {},
): string {
  const clean = options.clean ?? ((text: string) => text)
  const hook = clean(plain(example.hook))
  const comment = options.withComment === false ? '' : clean(plain(example.comment))
  const parts = [
    example.template ? `${example.template} template` : 'An ad',
    hook ? `, hook: ${sentence(hook)}` : '.',
    comment ? ` Reviewer: ${sentence(comment)}` : '',
  ]
  return boundLessonText(parts.join(''), EXAMPLE_TEXT_MAX)
}

/**
 * One example for Enhance: the template and what the reviewer said, never the hook line. The hook is
 * another ad's words, and Enhance must add no speech.
 */
export function goodExampleForEnhance(example: AdGoodExample): string {
  const base = example.template ? `A ${example.template} ad` : 'An ad'
  return boundLessonText(example.comment ? `${base}. Reviewer: ${sentence(plain(example.comment))}` : `${base}.`, EXAMPLE_TEXT_MAX)
}
