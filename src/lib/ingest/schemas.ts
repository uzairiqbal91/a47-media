import { z } from 'zod'

/**
 * Actor output is NOT typed by `apify-client`. It hands back `Record<string, unknown>`.
 *
 * So the boundary is here, and it is a real one: these rows become a brand kit, which becomes
 * an Editorial Guideline, which an operator approves, which is loaded into the agent's system
 * prompt as ground truth. Anything that slips through un-parsed travels the whole way.
 *
 * Fields are deliberately loose about what MIGHT be there and strict about what we USE.
 * Actors change their output shape without warning, and a schema that demands a field we do
 * not need is a schema that fails on a Tuesday for no reason.
 */

/** One carousel child, as `apify/instagram-scraper` emits it. */
export const instagramChildPostSchema = z.object({
  displayUrl: z.string().url().optional(),
  images: z.array(z.string().url()).optional(),
})

/**
 * A single Instagram post.
 *
 * This shape intentionally covers both the legacy profile actor's nested `latestPosts` and the
 * post actor's direct dataset rows. The latter is what exposes `childPosts`, which is required to
 * preserve every carousel slide.
 */
export const instagramPostSchema = z.object({
  id: z.string().optional(),
  shortCode: z.string().optional(),
  type: z.string().optional(),
  // The image. Signed, and it WILL expire — mirror it in the same turn.
  displayUrl: z.string().url().optional(),
  images: z.array(z.string().url()).optional(),
  childPosts: z.array(instagramChildPostSchema).optional(),
  caption: z.string().optional(),
  likesCount: z.number().optional(),
  commentsCount: z.number().optional(),
  timestamp: z.string().optional(),
  url: z.string().url().optional(),
  inputUrl: z.string().url().optional(),
  ownerUsername: z.string().optional(),
  ownerProfilePicUrl: z.string().url().optional(),
})

export const instagramProfileSchema = z.object({
  username: z.string(),
  fullName: z.string().optional(),
  biography: z.string().optional(),
  followersCount: z.number().optional(),
  profilePicUrlHD: z.string().url().optional(),
  profilePicUrl: z.string().url().optional(),
  latestPosts: z.array(instagramPostSchema).optional(),

  // An actor that "SUCCEEDED" can still hand back a row whose only content is an error.
  // Gating on run status alone is the #1 support ticket this ingestion will generate.
  error: z.string().optional(),
  errorDescription: z.string().optional(),
})

/** A single YouTube video, as `streamers/youtube-scraper` emits it. */
export const youtubeVideoSchema = z.object({
  title: z.string().optional(),
  url: z.string().url().optional(),
  thumbnailUrl: z.string().url().optional(),
  viewCount: z.number().optional(),
  duration: z.string().optional(),
  text: z.string().optional(), // description
  date: z.string().optional(),

  error: z.string().optional(),
})

export type InstagramProfile = z.infer<typeof instagramProfileSchema>
export type InstagramPost = z.infer<typeof instagramPostSchema>
export type YouTubeVideo = z.infer<typeof youtubeVideoSchema>

/**
 * `SUCCEEDED` is not success.
 *
 * Apify reports a run as SUCCEEDED when the actor exited cleanly — including when it exited
 * cleanly having scraped a private profile and produced nothing. Gate on the DATA:
 * items exist, and the first one is not an error row.
 */
export function isUsableDataset(items: unknown[]): boolean {
  if (items.length === 0) return false
  const first = items[0] as { error?: unknown } | null
  if (first && typeof first === 'object' && 'error' in first && first.error) return false
  return true
}
