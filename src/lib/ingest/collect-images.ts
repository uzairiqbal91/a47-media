import { createHash } from 'node:crypto'
import {
  instagramPostSchema,
  instagramProfileSchema,
  type InstagramPost,
  youtubeVideoSchema,
} from './schemas'

/**
 * Pull the image URLs out of an actor's dataset — and nothing else.
 *
 * Zod-parses at the boundary because `apify-client` does not type actor output. Rows that do
 * not parse are SKIPPED, not fatal: an actor that changed one field's shape should cost us that
 * row, not the whole ingest.
 */

export interface CollectedImage {
  url: string
  kind: 'image' | 'logo' | 'video_thumbnail'
  /** UNTRUSTED. Wrapped before it reaches any model. */
  caption: string | null
  /** Canonical Instagram post URL when the actor provides one. */
  sourcePostUrl?: string | null
  /** Stable grouping key even when the actor omits the post URL. */
  sourcePostKey?: string | null
  sourceTimestamp?: string | null
  /** Zero-based within one Instagram post. Null for logos and non-carousel sources. */
  slideIndex?: number | null
  slideCount?: number | null
}

export function collectImagesFromDataset(sourceType: string, items: unknown[]): CollectedImage[] {
  return sourceType === 'instagram' ? fromInstagram(items) : fromYouTube(items)
}

function fromInstagram(items: unknown[]): CollectedImage[] {
  const images: CollectedImage[] = []

  for (const item of items) {
    const profileResult = instagramProfileSchema.safeParse(item)
    if (profileResult.success) {
      const profile = profileResult.data

      // Backward compatibility for datasets produced before the post-capable actor migration.
      const avatar = profile.profilePicUrlHD ?? profile.profilePicUrl
      if (avatar) {
        images.push({ url: avatar, kind: 'logo', caption: profile.biography ?? null })
      }

      for (const post of profile.latestPosts ?? []) {
        collectInstagramPost(images, post, profile.username)
      }
      continue
    }

    const postResult = instagramPostSchema.safeParse(item)
    if (!postResult.success || !hasInstagramMedia(postResult.data)) continue

    const post = postResult.data
    if (post.ownerProfilePicUrl) {
      images.push({ url: post.ownerProfilePicUrl, kind: 'logo', caption: null })
    }
    collectInstagramPost(images, post, post.ownerUsername ?? null)
  }

  // Do not URL-dedupe post images here. The same bytes/URL can legitimately occur in two posts,
  // and each occurrence needs its own source membership. `mirrorAll` deduplicates physical assets.
  return dedupeLogos(images)
}

function collectInstagramPost(
  images: CollectedImage[],
  post: InstagramPost,
  profileUsername: string | null,
): void {
  // `displayUrl` is the canonical cover. `images` and `childPosts` vary by actor/version, so
  // merge all three in deterministic order and URL-dedupe only within this post.
  const postImages = uniqueUrls([
    ...(post.displayUrl ? [post.displayUrl] : []),
    ...(post.images ?? []),
    ...(post.childPosts ?? []).flatMap((child) => [
      ...(child.displayUrl ? [child.displayUrl] : []),
      ...(child.images ?? []),
    ]),
  ])
  if (postImages.length === 0) return

  const sourcePostUrl = post.url ?? canonicalInstagramPostUrl(post.shortCode)
  const sourcePostKey =
    sourcePostUrl ??
    post.id ??
    `instagram:${createHash('sha1')
      .update(
        JSON.stringify([
          profileUsername,
          post.timestamp ?? null,
          post.displayUrl ?? null,
          postImages,
        ]),
      )
      .digest('hex')}`

  postImages.forEach((url, slideIndex) => {
    images.push({
      url,
      kind: 'image',
      caption: post.caption ?? null,
      sourcePostUrl,
      sourcePostKey,
      sourceTimestamp: post.timestamp ?? null,
      slideIndex,
      slideCount: postImages.length,
    })
  })
}

function hasInstagramMedia(post: InstagramPost): boolean {
  return Boolean(
    post.displayUrl ||
      post.images?.length ||
      post.childPosts?.some((child) => child.displayUrl || child.images?.length),
  )
}

function canonicalInstagramPostUrl(shortCode?: string): string | null {
  return shortCode ? `https://www.instagram.com/p/${shortCode}/` : null
}

function fromYouTube(items: unknown[]): CollectedImage[] {
  const images: CollectedImage[] = []

  for (const item of items) {
    const parsed = youtubeVideoSchema.safeParse(item)
    if (!parsed.success || !parsed.data.thumbnailUrl) continue

    images.push({
      url: parsed.data.thumbnailUrl,
      kind: 'video_thumbnail',
      caption: parsed.data.title ?? null,
    })
  }

  return dedupe(images)
}

/** The same URL twice in one dataset is one image. (The sha1 index catches the rest.) */
function dedupe(images: CollectedImage[]): CollectedImage[] {
  const seen = new Set<string>()
  return images.filter((img) => {
    if (seen.has(img.url)) return false
    seen.add(img.url)
    return true
  })
}

function dedupeLogos(images: CollectedImage[]): CollectedImage[] {
  const seenLogos = new Set<string>()
  return images.filter((image) => {
    if (image.kind !== 'logo') return true
    if (seenLogos.has(image.url)) return false
    seenLogos.add(image.url)
    return true
  })
}

function uniqueUrls(urls: string[]): string[] {
  const seen = new Set<string>()
  return urls.filter((url) => {
    if (seen.has(url)) return false
    seen.add(url)
    return true
  })
}
