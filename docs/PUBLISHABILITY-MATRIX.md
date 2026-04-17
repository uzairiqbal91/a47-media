# Publishability Matrix

> Content format + spec to social platform posting capabilities.
> Source of truth: `src/lib/social/posting-registry.ts`
>
> Last audited: 2026-04-17

## How the Registry Works

Lookup key: `format::specName` (e.g. `graphic::Carousel 5`). Falls back to `format` (e.g. `video`) if no spec-specific key exists. Each entry has a `validator` function that checks output data (e.g. `video_url` exists, `generated_image_urls.length >= 2`).

## Full Matrix (per spec)

Legend: Y = supported, -- = not supported, **GAP** = platform supports it but not wired up

### Video

Registry key: `video` (all video specs share the same entry — no spec-specific overrides)

| Spec | YouTube | TikTok | Facebook | X | Instagram | LinkedIn |
|---|---|---|---|---|---|---|
| Presenter | Y (`video`) | Y (`video`) | Y (`video`) | Y (`video_tweet`) | Y (`reel`) | **GAP** |
| Voiceover | Y (`video`) | Y (`video`) | Y (`video`) | Y (`video_tweet`) | Y (`reel`) | **GAP** |
| Kinetic Text | Y (`video`) | Y (`video`) | Y (`video`) | Y (`video_tweet`) | Y (`reel`) | **GAP** |
| News Roundup | Y (`video`) | Y (`video`) | Y (`video`) | Y (`video_tweet`) | Y (`reel`) | **GAP** |

Validator: `video_status === 'completed' && !!video_url`

### Graphic

| Spec | Registry Key | YouTube | TikTok | Facebook | X | Instagram | LinkedIn |
|---|---|---|---|---|---|---|---|
| Carousel 5 | `graphic::Carousel 5` | -- | -- | Y (`multi_photo`) | -- | Y (`carousel`) | -- |
| Carousel 7 | `graphic::Carousel 7` | -- | -- | Y (`multi_photo`) | -- | Y (`carousel`) | -- |
| Carousel 10 | `graphic::Carousel 10` | -- | -- | Y (`multi_photo`) | -- | Y (`carousel`) | -- |
| Quote Card | `graphic::Quote Card` | -- | -- | Y (`single_photo`) | -- | Y (`single_image`) | -- |
| Single-page carousel | `graphic::Single-page carousel` | -- | -- | Y (`single_photo`) | -- | Y (`single_image`) | -- |
| Infographic | `graphic::Infographic` | -- | -- | Y (`single_photo`) | -- | Y (`single_image`) | -- |

Validators:
- Carousel 5/7/10: `generated_image_urls.length >= 2`
- Quote Card / Single-page carousel / Infographic: `infographic_image?.image_url` OR `generated_image_urls.length === 1`

### Text

| Spec | Registry Key | YouTube | TikTok | Facebook | X | Instagram | LinkedIn |
|---|---|---|---|---|---|---|---|
| Tweet Thread (3/5/8/12) | `text` (fallback) | -- | -- | -- | Y (`text_thread`) | -- | -- |
| LinkedIn Post | `text::LinkedIn Post` | -- | -- | -- | -- | -- | Y (`text`) or Y (`single_image_li` if hero image) |
| Blog Post Long | `text::Blog Post Long` | -- | -- | -- | -- | -- | -- |
| Blog Post Short | `text::Blog Post Short` | -- | -- | -- | -- | -- | -- |
| Newsletter | `text::Newsletter` | -- | -- | -- | -- | -- | -- |

Validators:
- Tweet Thread / LinkedIn Post: `extractBestText(output).trim().length > 0` (text), `hero_image?.status === 'completed'` (image variant)
- Blog Post Long/Short, Newsletter: Empty registry (`[]`) — no posting

### Audio

| Spec | Registry Key | YouTube | TikTok | Facebook | X | Instagram | LinkedIn |
|---|---|---|---|---|---|---|---|
| Audio Short | *(none)* | -- | -- | -- | -- | -- | -- |
| Audio Essay | *(none)* | -- | -- | -- | -- | -- | -- |
| Podcast (2-person) | *(none)* | -- | -- | -- | -- | -- | -- |
| News Roundup Podcast | *(none)* | -- | -- | -- | -- | -- | -- |

No registry entries. Audio formats have zero social posting support.

## Gap Summary

| Gap | Affected Specs | Platform Support | Notes |
|---|---|---|---|
| Video -> LinkedIn | All video specs | LinkedIn API supports native video | High value — LinkedIn is a primary A47 channel |
| Audio -> any | Audio Short, Audio Essay, Podcast, News Roundup Podcast | Could post as YouTube audio, audiogram, or podcast link | Depends on audio product strategy |
| Blog/Newsletter -> any | Blog Post Long/Short, Newsletter | Could cross-post to LinkedIn articles, Medium, etc. | Low — typically hosted content |

## Architecture Notes

- **Posting registry**: `src/lib/social/posting-registry.ts` — format+spec key lookup with validator functions
- **Key resolution**: `getRegistryEntries(format, specName)` tries `format::specName` then `format` fallback
- **Capability check**: `getPostablePlatforms(format, specName, output)` returns valid platforms for a given output
- **Priority dedup**: When multiple post types are valid for one platform, `POST_TYPE_PRIORITY` picks the best (video > image > text)
- **One post per platform**: `UNIQUE(content_output_id, platform)` constraint on `content_output_posts`
- **Post for Me**: 5 platforms (YouTube, TikTok, Facebook, X, Instagram) via managed OAuth
- **LinkedIn**: Direct OAuth integration (Post for Me LinkedIn currently broken)
