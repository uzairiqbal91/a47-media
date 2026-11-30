/**
 * ENG-2480 part 4 — the sound of each competitor ad: the TikTok song (`raw.musicMeta`), how many
 * TikTok videos use it (`ad_library_sounds`, checked weekly by /api/cron/ad-sound-check), whether it
 * is trending, and what the recipe heard (`ad_breakdowns.recipe.sound.source`). Pure, so the Ads
 * page, its filters, `search_ad_library` and the tests share one reading.
 *
 * Trending is never stored. It is worked out here from the latest weekly count and the one before.
 */

export interface AdSoundMeta {
  musicId: string
  name: string | null
  author: string | null
  /** true: the poster's own "original sound". false: a track from TikTok's music library. */
  original: boolean | null
}

export interface AdSoundStats {
  videoCount: number | null
  checkedAt: string | null
  videoCountPrev: number | null
  checkedAtPrev: string | null
}

export interface AdSoundGrowth {
  /** Videos added between the two checks. */
  added: number
  /** As a share of the earlier count (0.25 = 25%). null when the earlier count was 0. */
  share: number | null
  days: number
}

/** Everything the page shows about one ad's sound. */
export interface AdRowSound {
  meta: AdSoundMeta | null
  stats: AdSoundStats | null
  growth: AdSoundGrowth | null
  trending: boolean
  /** What the recipe's video pass heard: "voiceover", "licensed music", "original sound"… null without a recipe. */
  heard: string | null
}

export const AD_SOUND_FILTERS = ['trending', 'licensed', 'original', 'voiceover'] as const
export type AdSoundFilter = (typeof AD_SOUND_FILTERS)[number]

export const AD_SOUND_FILTER_LABELS: Record<AdSoundFilter, string> = {
  trending: 'Trending sound',
  licensed: 'Licensed music (TikTok library)',
  original: 'Original sound',
  voiceover: 'Voiceover',
}

export const AD_SOUND_HELP =
  'TikTok posts only: the song TikTok names, and how many TikTok videos use it (checked weekly). ' +
  'Trending: at least 500 more videos and 25% more than the week before. For ads with no TikTok sound, and for Voiceover, ' +
  'the sound comes from what the recipe heard, so only ads with a recipe have it.'

/** The weekly check counts a sound as trending when it grew this much since the check before. */
export const TRENDING_MIN_ADDED = 500
export const TRENDING_MIN_SHARE = 0.25
/** The two checks must be about a week apart for the growth to mean "this week". */
const GROWTH_MIN_DAYS = 5
const GROWTH_MAX_DAYS = 10
/** A count older than this is too stale to call trending now. */
const TRENDING_FRESH_DAYS = 14
const DAY_MS = 24 * 60 * 60 * 1000

const num = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const x = Number(v)
  return Number.isFinite(x) ? x : null
}

/** The sound fields the loader selects from `raw.musicMeta`, read defensively. null without a sound id. */
export function adSoundMetaOf(raw: { musicId?: unknown; musicName?: unknown; musicAuthor?: unknown; musicOriginal?: unknown }): AdSoundMeta | null {
  const musicId = typeof raw.musicId === 'string' && /^\d{5,}$/.test(raw.musicId.trim()) ? raw.musicId.trim() : null
  if (!musicId) return null
  const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null)
  const original = raw.musicOriginal === true || raw.musicOriginal === 'true' ? true : raw.musicOriginal === false || raw.musicOriginal === 'false' ? false : null
  return { musicId, name: text(raw.musicName), author: text(raw.musicAuthor), original }
}

/** Growth between the two checks, when they are about a week apart. */
export function soundGrowth(stats: AdSoundStats | null): AdSoundGrowth | null {
  if (!stats || stats.videoCount == null || stats.videoCountPrev == null || !stats.checkedAt || !stats.checkedAtPrev) return null
  const days = (Date.parse(stats.checkedAt) - Date.parse(stats.checkedAtPrev)) / DAY_MS
  if (!Number.isFinite(days) || days < GROWTH_MIN_DAYS || days > GROWTH_MAX_DAYS) return null
  const added = stats.videoCount - stats.videoCountPrev
  return { added, share: stats.videoCountPrev > 0 ? added / stats.videoCountPrev : null, days: Math.round(days) }
}

export function isTrendingSound(stats: AdSoundStats | null, now: Date): boolean {
  const growth = soundGrowth(stats)
  if (!growth || !stats?.checkedAt) return false
  if (now.getTime() - Date.parse(stats.checkedAt) > TRENDING_FRESH_DAYS * DAY_MS) return false
  return growth.added >= TRENDING_MIN_ADDED && (growth.share == null || growth.share >= TRENDING_MIN_SHARE)
}

export function adRowSound(meta: AdSoundMeta | null, stats: AdSoundStats | null, heard: string | null, now: Date): AdRowSound | null {
  if (!meta && !heard) return null
  return { meta, stats, growth: soundGrowth(stats), trending: isTrendingSound(stats, now), heard }
}

/** Which sound filters a row matches. */
export function adSoundMatches(sound: AdRowSound | null | undefined, filter: AdSoundFilter): boolean {
  if (!sound) return false
  switch (filter) {
    case 'trending':
      return sound.trending
    // TikTok's own word first; for ads with no TikTok sound (paid and Meta ads), what the recipe heard.
    case 'licensed':
      return sound.meta ? sound.meta.original === false : sound.heard === 'licensed music'
    case 'original':
      return sound.meta ? sound.meta.original === true : sound.heard === 'original sound'
    case 'voiceover':
      return sound.heard === 'voiceover'
  }
}

export function isAdSoundFilter(value: string | null | undefined): value is AdSoundFilter {
  return (AD_SOUND_FILTERS as readonly string[]).includes(value ?? '')
}

/** TikTok's page for a sound. The slug before the id is only for people; TikTok reads the id. */
export function tiktokMusicUrl(meta: Pick<AdSoundMeta, 'musicId' | 'name'>): string {
  const slug = (meta.name ?? 'sound').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'sound'
  return `https://www.tiktok.com/music/${encodeURIComponent(slug)}-${meta.musicId}`
}

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })

/** "Restless by untitled" / "Original sound by Nike". */
export function fmtSongName(meta: AdSoundMeta): string {
  const name = meta.original && (!meta.name || /^original sound/i.test(meta.name)) ? 'Original sound' : meta.name ?? 'Unnamed sound'
  return meta.author ? `${name} by ${meta.author}` : name
}

/** "19.7K videos", "+3.2K this week (+25%)". */
export function fmtSoundVideos(stats: AdSoundStats | null): string | null {
  return stats?.videoCount != null ? `${compact.format(stats.videoCount)} videos` : null
}

export function fmtSoundGrowth(growth: AdSoundGrowth | null): string | null {
  if (!growth) return null
  const sign = growth.added >= 0 ? '+' : '−'
  const share = growth.share == null ? '' : ` (${sign}${Math.round(Math.abs(growth.share) * 100)}%)`
  return `${sign}${compact.format(Math.abs(growth.added))} videos in ${growth.days} days${share}`
}

/** One line for a list row or a search hit: "Restless by untitled · 19.7K videos · Trending". */
export function fmtAdSound(sound: AdRowSound | null | undefined): string | null {
  if (!sound) return null
  const parts: string[] = []
  if (sound.meta) {
    parts.push(fmtSongName(sound.meta))
    if (sound.meta.original === false) parts.push('licensed music')
    const videos = fmtSoundVideos(sound.stats)
    if (videos) parts.push(videos)
    if (sound.trending) parts.push('Trending')
  } else if (sound.heard) {
    // Only the measured count says "Trending"; the recipe's word is its own guess, and reads as one.
    parts.push(sound.heard === 'none' ? 'No sound (the recipe heard)' : `${sound.heard[0].toUpperCase()}${sound.heard.slice(1)} (the recipe heard)`)
  }
  return parts.length ? parts.join(' · ') : null
}

export function adSoundStatsOf(row: { video_count?: unknown; checked_at?: unknown; video_count_prev?: unknown; checked_at_prev?: unknown }): AdSoundStats {
  const time = (v: unknown) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null)
  return {
    videoCount: num(row.video_count),
    checkedAt: time(row.checked_at),
    videoCountPrev: num(row.video_count_prev),
    checkedAtPrev: time(row.checked_at_prev),
  }
}
