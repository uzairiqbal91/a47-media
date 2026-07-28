import { createHash } from 'node:crypto'
import { instagramProfileSchema, youtubeVideoSchema } from './schemas'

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
    const parsed = instagramProfileSchema.safeParse(item)
    if (!parsed.success) continue

    const profile = parsed.data

    // The avatar is the closest thing to a logo a profile scrape yields.
    const avatar = profile.profilePicUrlHD ?? profile.profilePicUrl
    if (avatar) {
      images.push({ url: avatar, kind: 'logo', caption: profile.biography ?? null })
    }

    for (const post of profile.latestPosts ?? []) {
      const postImages = uniqueUrls([
        ...(post.images ?? []),
        ...(post.displayUrl ? [post.displayUrl] : []),
      ])
      if (postImages.length === 0) continue

      const sourcePostKey =
        post.url ??
        `instagram:${createHash('sha1')
          .update(
            JSON.stringify([
              profile.username,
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
          sourcePostUrl: post.url ?? null,
          sourcePostKey,
          sourceTimestamp: post.timestamp ?? null,
          slideIndex,
          slideCount: postImages.length,
        })
      })
    }
  }

  // Do not URL-dedupe post images here. The same bytes/URL can legitimately occur in two posts,
  // and each occurrence needs its own source membership. `mirrorAll` deduplicates physical assets.
  return dedupeLogos(images)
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
