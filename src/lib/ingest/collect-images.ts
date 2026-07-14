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
      const url = post.displayUrl ?? post.images?.[0]
      if (!url) continue
      images.push({ url, kind: 'image', caption: post.caption ?? null })
    }
  }

  return dedupe(images)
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
