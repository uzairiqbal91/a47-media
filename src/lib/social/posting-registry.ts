import { extractBestText } from './post-capabilities'
import { isStyledVideoContent, isVideoCarouselContent } from '@/lib/content/agent-media-kinds'
import { styledVideoContent, styledVideoNotPostable } from '@/lib/content/styled-video'
import type { ContentOutputDetails } from '@/types/content-output'

export type { ContentOutputDetails }

export type SocialPlatform = 'youtube' | 'tiktok' | 'facebook' | 'x' | 'instagram' | 'linkedin' | 'wordpress'

/** X allows up to 4 photos in one post. A longer carousel still offers X; only the first 4 are sent. */
export const X_IMAGE_LIMIT = 4

/** Told before posting when a carousel has more slides than X will take. */
export function xCarouselImageNote(imageCount: number): string | null {
  if (!Number.isFinite(imageCount) || imageCount <= X_IMAGE_LIMIT) return null
  return `X takes ${X_IMAGE_LIMIT} pictures in one post. This carousel has ${imageCount} slides, so X gets the first ${X_IMAGE_LIMIT}. The rest stay off that post.`
}

/** Every network that already takes an image carousel can also take one slide of it. */
const ONE_SLIDE_PLATFORMS = new Set(['facebook', 'instagram', 'linkedin', 'tiktok', 'x'])

export function singleSlidePostNote(slideNumber: number): string {
  return `This post sends slide ${slideNumber} only. The other slides stay off.`
}

/** Picture posts a carousel can use. A video carousel is not one of these choices. */
export function carouselPostCanPickOneSlide(postType: string): boolean {
  return postType === 'image_tweet' || postType === 'multi_photo' || postType === 'carousel' || postType === 'multi_image_li'
}

/** Pictures the publish popup can offer one at a time. A video carousel stays a whole post. */
export function imageCarouselSlides(content: unknown, urls: readonly string[] | null | undefined): string[] {
  if (!urls || urls.length < 2) return []
  if (isVideoCarouselContent(content) || styledVideoContent(content)?.format === 'carousel') return []
  return [...urls]
}

/**
 * The publish popup sends `slide` as a 1-based number, or leaves it off for every slide.
 * `index` is 0-based for the picture list. Absent means the whole set (X still keeps its first 4).
 */
export function readChosenSlide(
  payload: Record<string, unknown> | null | undefined,
  platform: string,
  slideCount: number,
): { ok: true; index: number | null } | { ok: false; message: string } {
  const raw = payload?.slide
  if (raw == null || raw === 'all') return { ok: true, index: null }
  if (!ONE_SLIDE_PLATFORMS.has(platform)) {
    return {
      ok: false,
      message: 'One slide can be posted to Facebook, Instagram, LinkedIn, TikTok, or X. Leave all slides selected for this destination.',
    }
  }
  const max = Number.isFinite(slideCount) ? slideCount : 0
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 1 || raw > max) {
    return {
      ok: false,
      message: max < 1
        ? 'This piece has no slides to pick. Leave all slides selected.'
        : `Pick a slide from 1 to ${max}, or leave all slides selected.`,
    }
  }
  return { ok: true, index: raw - 1 }
}

/**
 * The six OAuth social destinations served by Post for Me.
 *
 * Single source of truth for request validation on every connect / disconnect /
 * post route. `wordpress` is deliberately excluded: it is a per-client
 * application-password connector, not a Post for Me OAuth platform.
 *
 * Keep `PFM_PLATFORMS` in src/app/api/cron/poll-postforme-posts/route.ts in
 * sync with this set — a platform present here but missing there loses its
 * poll-based recovery when a webhook delivery is dropped.
 */
export const VALID_SOCIAL_PLATFORMS: ReadonlySet<string> = new Set([
  'youtube',
  'tiktok',
  'facebook',
  'instagram',
  'linkedin',
  'x',
])

export type PostType =
  | 'video'
  | 'reel'
  | 'video_tweet'
  | 'text_thread'
  | 'image_tweet'
  | 'single_photo'
  | 'multi_photo'
  | 'single_image'
  | 'carousel'
  | 'text'
  | 'single_image_li'
  | 'multi_image_li'
  | 'blog_post'

export interface PostingRegistryEntry {
  platform: SocialPlatform
  postType: PostType
  label: string
  icon?: string
  validator: (output: ContentOutputDetails) => boolean
}

export const POSTING_REGISTRY: Record<string, PostingRegistryEntry[]> = {
  // Video formats (any spec)
  video: [
    {
      platform: 'youtube',
      postType: 'video',
      label: 'Upload to YouTube',
      validator: (o) => o.video_status === 'completed' && !!o.video_url,
    },
    {
      platform: 'tiktok',
      postType: 'video',
      label: 'Post to TikTok',
      validator: (o) => o.video_status === 'completed' && !!o.video_url,
    },
    {
      platform: 'facebook',
      postType: 'video',
      label: 'Post video to Facebook',
      validator: (o) => o.video_status === 'completed' && !!o.video_url,
    },
    {
      platform: 'x',
      postType: 'video_tweet',
      label: 'Post video to X',
      validator: (o) => o.video_status === 'completed' && !!o.video_url,
    },
    {
      platform: 'instagram',
      postType: 'reel',
      label: 'Publish as Reel',
      validator: (o) => o.video_status === 'completed' && !!o.video_url,
    },
    // NOTE: WordPress is a text/CMS target only. A video output's `content` is a
    // storyboard object (no publishable body) and the publish route never embeds the
    // video — offering it here produced a guaranteed 400 dead-end. WordPress is wired
    // to the long-form TEXT formats below instead.
  ],

  // Graphic: Carousel 5/7/10 → multi-image style posting
  'graphic::Carousel 5': [],
  'graphic::Carousel 7': [],
  'graphic::Carousel 10': [],

  // Graphic: Quote Card (single image)
  'graphic::Quote Card': [],

  // Graphic: Single-page carousel (treated as single image)
  'graphic::Single-page carousel': [],

  // Graphic: Graphic — one picture of any kind (ENG-708); stored like a 1-slide carousel
  'graphic::Graphic': [],

  // Text formats → X thread + LinkedIn text
  'text': [], // fallback for any text spec (e.g. Tweet Thread 3, Tweet Thread 5) not listed below
  'text::Blog Post Long': [],
  'text::Blog Post Short': [],
  'text::LinkedIn Post': [],
  'text::Newsletter': [],
}

/**
 * Populate registry entries that share common validator logic.
 * This keeps POSTING_REGISTRY definition compact while still using
 * format/spec-specific keys.
 */
;(function hydrateGraphicAndTextEntries() {
  const hasSingleImage = (o: ContentOutputDetails) =>
    Array.isArray(o.generated_image_urls) && o.generated_image_urls.length === 1

  /** True when output has one image (incl. hero_image for text formats like LinkedIn Post). */
  const hasSingleImageIncludingHero = (o: ContentOutputDetails) =>
    hasSingleImage(o) ||
    (o.hero_image?.status === 'completed' && !!o.hero_image?.image_url)

  const hasCarouselImages = (o: ContentOutputDetails) =>
    Array.isArray(o.generated_image_urls) && o.generated_image_urls.length >= 2

  const hasAnyText = (o: ContentOutputDetails) => extractBestText(o).trim().length > 0

  const carouselKeys = ['graphic::Carousel 5', 'graphic::Carousel 7', 'graphic::Carousel 10'] as const
  for (const key of carouselKeys) {
    POSTING_REGISTRY[key] = [
      {
        platform: 'facebook',
        postType: 'multi_photo',
        label: 'Post carousel to Facebook',
        validator: hasCarouselImages,
      },
      {
        platform: 'instagram',
        postType: 'carousel',
        label: 'Publish as Instagram carousel',
        validator: hasCarouselImages,
      },
      {
        platform: 'linkedin',
        postType: 'multi_image_li',
        label: 'Post images to LinkedIn',
        validator: hasCarouselImages,
      },
      // TikTok photo post. TikTok takes an image set as well as video — Post for Me's TikTok
      // configuration exposes `auto_add_music`, which exists only for photo posts.
      {
        platform: 'tiktok',
        postType: 'multi_photo',
        label: 'Post carousel to TikTok',
        validator: hasCarouselImages,
      },
      // X takes at most 4 pictures, in a grid, not a swipe carousel. A longer deck still
      // offers X. The publisher sends the first 4 and the Publish screen says the rest stay off.
      {
        platform: 'x',
        postType: 'image_tweet',
        label: 'Post images to X',
        validator: hasCarouselImages,
      },
    ]
  }

  const singleImageKeys = [
    'graphic::Quote Card',
    'graphic::Single-page carousel',
    'graphic::Graphic',
  ] as const
  for (const key of singleImageKeys) {
    POSTING_REGISTRY[key] = [
      {
        platform: 'facebook',
        postType: 'single_photo',
        label: 'Post image to Facebook',
        validator: hasSingleImage,
      },
      {
        platform: 'instagram',
        postType: 'single_image',
        label: 'Publish image to Instagram',
        validator: hasSingleImage,
      },
      {
        platform: 'linkedin',
        postType: 'single_image_li',
        label: 'Post image to LinkedIn',
        validator: hasSingleImage,
      },
      {
        platform: 'x',
        postType: 'image_tweet',
        label: 'Post image to X',
        validator: hasSingleImage,
      },
      {
        platform: 'tiktok',
        postType: 'single_photo',
        label: 'Post image to TikTok',
        validator: hasSingleImage,
      },
    ]
  }

  // Text fallback: Post for Me publishes one X post (it does not create reply threads).
  const tweetThreadKey = 'text' as const
  POSTING_REGISTRY[tweetThreadKey] = [
    {
      platform: 'x',
      postType: 'text',
      label: 'Post to X',
      validator: hasAnyText,
    },
    // Facebook and LinkedIn both take a plain text post. They were missing here, so a text output
    // offered exactly one destination — X — whose 280-character limit is the worst fit of the three
    // for the long-form text this pipeline produces.
    {
      platform: 'facebook',
      postType: 'text',
      label: 'Post text to Facebook',
      validator: hasAnyText,
    },
    {
      platform: 'linkedin',
      postType: 'text',
      label: 'Post text to LinkedIn',
      validator: hasAnyText,
    },
  ]

  // Long-form text formats → WordPress (CMS target). Connector integration is a
  // later project; the entry surfaces WordPress as a publish destination.
  const blogKeys = ['text::Blog Post Long', 'text::Blog Post Short', 'text::Newsletter'] as const
  for (const key of blogKeys) {
    POSTING_REGISTRY[key] = [
      {
        platform: 'wordpress',
        postType: 'blog_post',
        label: 'Publish to WordPress',
        validator: hasAnyText,
      },
    ]
  }

  // LinkedIn Post: only LinkedIn options (no X/Twitter)
  POSTING_REGISTRY['text::LinkedIn Post'] = [
    {
      platform: 'linkedin',
      postType: 'text',
      label: 'Post text to LinkedIn',
      validator: hasAnyText,
    },
    {
      platform: 'linkedin',
      postType: 'single_image_li',
      label: 'Post to LinkedIn',
      validator: hasSingleImageIncludingHero,
    },
  ]
})()

const POST_TYPE_PRIORITY: Record<PostType, number> = {
  video: 100,
  reel: 95,
  video_tweet: 90,
  image_tweet: 80,
  multi_photo: 70,
  carousel: 70,
  single_photo: 60,
  single_image: 60,
  multi_image_li: 70,
  single_image_li: 60,
  text_thread: 50,
  text: 40,
  blog_post: 30,
}

export function getRegistryEntries(format: string, specName: string): PostingRegistryEntry[] {
  const keySpecific = `${format.toLowerCase()}::${specName}`
  const keyFormat = format.toLowerCase()

  return POSTING_REGISTRY[keySpecific] ?? POSTING_REGISTRY[keyFormat] ?? []
}

export function getPostablePlatforms(
  format: string,
  specName: string,
  output: ContentOutputDetails
): Array<{ platform: SocialPlatform; postType: PostType; label: string }> {
  // ENG-1179 — a video carousel (a 4:5 video, then a carousel's slides) posts only as an Instagram
  // carousel: every other destination would drop the video or the slides.
  if (isVideoCarouselContent(output.content)) {
    const slides = Array.isArray(output.generated_image_urls) ? output.generated_image_urls.length : 0
    return output.video_status === 'completed' && output.video_url && slides >= 1 && slides <= 9
      ? [{ platform: 'instagram', postType: 'carousel', label: 'Publish as Instagram carousel (video first)' }]
      : []
  }
  // ENG-1268 — a style-matched video posts only to Instagram: a reel as a reel, a carousel as a
  // carousel of its pages (videos on any page). Nothing is offered until it can post whole.
  const styled = styledVideoContent(output.content)
  if (styled || isStyledVideoContent(output.content)) {
    if (!styled || styledVideoNotPostable(output)) return []
    return styled.format === 'reel'
      ? [{ platform: 'instagram', postType: 'reel', label: 'Publish as Instagram reel' }]
      : [{ platform: 'instagram', postType: 'carousel', label: 'Publish as Instagram carousel' }]
  }
  const entries = getRegistryEntries(format, specName)
  if (!entries.length) return []

  const byPlatform = new Map<
    SocialPlatform,
    { platform: SocialPlatform; postType: PostType; label: string; score: number }
  >()

  for (const entry of entries) {
    let isValid = false
    try {
      isValid = entry.validator(output)
    } catch {
      isValid = false
    }
    if (!isValid) continue

    const score = POST_TYPE_PRIORITY[entry.postType] ?? 0
    const existing = byPlatform.get(entry.platform)
    if (!existing || score > existing.score) {
      byPlatform.set(entry.platform, {
        platform: entry.platform,
        postType: entry.postType,
        label: entry.label,
        score,
      })
    }
  }

  return Array.from(byPlatform.values()).map(({ score: _score, ...rest }) => rest)
}
