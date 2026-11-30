/**
 * ENG-1883 — the Mission Control Ads page's list logic: read the URL's filters, then filter, sort and
 * page the library. Pure, so it is unit tested without Supabase. Scores come from `ad-library-score`.
 * ENG-1892: a Type filter, "Paid ads first" as the default order, and rows marked "Not an ad" sink
 * to the bottom of both score orders.
 * ENG-2008: angle and tone filters, and a minimum engagement rate or days running. With a minimum set
 * and no sort chosen, the list is ordered by that number, best first.
 * ENG-2480: a Sound filter (trending sound, licensed music, original sound, voiceover), and the deep
 * breakdown's ad type, "has humour" and "has a cultural reference". Search also reads its music mood.
 */
import { AD_TYPES, adKindOf, adTypeOf, type AdScore, type AdScoreInput, type AdType } from './ad-library-score'
import { adAngleToneOf, isAdAngle, isAdTone, type AdAngle, type AdTone } from './ad-angle-tone'
import { adDeepTagsOf, isAdKind, type AdKind } from './ad-deep-breakdown'
import { adRowSound, adSoundMatches, isAdSoundFilter, type AdRowSound, type AdSoundFilter, type AdSoundMeta, type AdSoundStats } from './ad-sound'

export interface AdLibraryRow extends AdScoreInput {
  link: string | null
  storagePaths: string[]
  unreadableReason: string | null
  likes: number | null
  comments: number | null
  pulledAt: string
  /** ENG-2480: the TikTok sound from `raw.musicMeta`; null when the row has none. */
  music?: AdSoundMeta | null
  /** ENG-2480: filled by {@link withAdSounds}. */
  sound?: AdRowSound | null
}

export const AD_SORTS = ['type', 'score', 'plays', 'engagement', 'days', 'versions', 'newest'] as const
export type AdSort = (typeof AD_SORTS)[number]
export const DEFAULT_AD_SORT: AdSort = 'type'
export const AD_SORT_LABELS: Record<AdSort, string> = {
  type: 'Paid ads first',
  score: 'Worth-copying score',
  plays: 'Plays',
  engagement: 'Engagement',
  days: 'Days running',
  versions: 'Versions',
  newest: 'Newest',
}

export const AD_SOURCE_LABELS: Record<string, string> = {
  meta_ad_library: 'Meta Ad Library',
  tiktok_creative_center: 'TikTok Creative Center',
  tiktok_competitor_profile: 'Competitor TikTok',
  tiktok_trending_post: 'Trending TikTok',
}

export const AD_TYPE_LABELS: Record<AdType, string> = {
  paid_ad: 'Paid ad',
  brand_post: 'Brand post',
  trend_post: 'Trend post',
}

/** Plain-word meaning of every tag on the page, for hover text and the key. */
export const AD_TAG_HELP = {
  paid_ad: 'A brand paid to show this. From the Meta Ad Library or TikTok Creative Center.',
  brand_post: "A competitor's own TikTok post. Not paid for.",
  trend_post: "Anyone's popular TikTok post, found under one of our trend hashtags.",
  not_ad: 'No product, brand, offer or call to action. Sinks to the bottom of the list.',
  famous: 'Shows a famous person or a known character.',
  trending_sound: 'Its TikTok sound gained at least 500 videos and 25% in the last weekly check.',
} as const

export const AD_MEDIA_LABELS: Record<string, string> = {
  VIDEO: 'Video',
  IMAGE: 'Image',
  'PHOTO SLIDESHOW': 'Slideshow',
}

export const AD_PAGE_SIZE = 24

/**
 * ENG-2008: which numbers each source makes public. Meta and TikTok Creative Center are paid ads:
 * nobody outside the advertiser sees their views or clicks, and Meta shows no likes either.
 */
export const AD_PAID_METRICS_NOTE: Record<string, string> = {
  meta_ad_library: 'Views, likes and clicks aren’t public for paid Meta ads. Shown instead: days running and versions.',
  tiktok_creative_center:
    'Views and click counts aren’t public for TikTok Creative Center ads, and TikTok gives no days running or versions for them. Shown instead: likes and the CTR TikTok publishes.',
}

export interface AdLibraryParams {
  type: AdType | null
  category: string | null
  source: string | null
  media: string | null
  advertiser: string | null
  angle: AdAngle | null
  tone: AdTone | null
  /** ENG-2480: trending sound, licensed music, original sound or voiceover. */
  sound: AdSoundFilter | null
  /** ENG-2480: the deep breakdown's ad type, and "has humour" / "has a cultural reference". */
  kind: AdKind | null
  humour: boolean
  refs: boolean
  /** Minimum engagement rate, in percent (5 = 5%). TikTok posts only: paid ads have none. */
  minEngagement: number | null
  /** Minimum days running. */
  minDays: number | null
  q: string | null
  sort: AdSort
  page: number
}

type Raw = Record<string, string | string[] | undefined>

const one = (v: string | string[] | undefined): string | null => {
  const s = (Array.isArray(v) ? v[0] : v)?.trim()
  return s ? s.slice(0, 200) : null
}

/** A positive number from the URL ("5", "5%", "2.5"), or null. Zero means no minimum. */
function minOf(v: string | null): number | null {
  if (!v) return null
  const x = Number.parseFloat(v.replace('%', ''))
  return Number.isFinite(x) && x > 0 ? Math.min(x, 100_000) : null
}

/**
 * The order used when none is chosen: by the minimum set ("ordered by performance"), engagement
 * first, else paid ads first.
 */
export function autoAdSort(params: Pick<AdLibraryParams, 'minEngagement' | 'minDays'>): AdSort {
  return params.minEngagement != null ? 'engagement' : params.minDays != null ? 'days' : DEFAULT_AD_SORT
}

export function parseAdLibraryParams(raw: Raw): AdLibraryParams {
  const sort = one(raw.sort)
  const type = one(raw.type)
  const angle = one(raw.angle)
  const tone = one(raw.tone)
  const sound = one(raw.sound)
  const kind = one(raw.kind)
  const minEngagement = minOf(one(raw.minEng))
  const minDays = minOf(one(raw.minDays))
  const page = Number.parseInt(one(raw.page) ?? '1', 10)
  const chosen = (AD_SORTS as readonly string[]).includes(sort ?? '') ? (sort as AdSort) : null
  return {
    type: (AD_TYPES as readonly string[]).includes(type ?? '') ? (type as AdType) : null,
    category: one(raw.category),
    source: one(raw.source),
    media: one(raw.media),
    advertiser: one(raw.advertiser),
    angle: isAdAngle(angle) ? angle : null,
    tone: isAdTone(tone) ? tone : null,
    sound: isAdSoundFilter(sound) ? sound : null,
    kind: isAdKind(kind) ? kind : null,
    humour: one(raw.humour) === '1',
    refs: one(raw.refs) === '1',
    minEngagement,
    minDays,
    q: one(raw.q),
    sort: chosen ?? autoAdSort({ minEngagement, minDays }),
    page: Number.isFinite(page) && page >= 1 ? page : 1,
  }
}

/** The URL for the same view with some params changed (page resets unless given). */
export function adLibraryHref(params: AdLibraryParams, change: Partial<AdLibraryParams> = {}): string {
  const next = { ...params, page: 1, ...change }
  const qs = new URLSearchParams()
  for (const key of ['type', 'category', 'source', 'media', 'advertiser', 'angle', 'tone', 'sound', 'kind', 'q'] as const) {
    const v = next[key]
    if (v) qs.set(key, v)
  }
  if (next.humour) qs.set('humour', '1')
  if (next.refs) qs.set('refs', '1')
  if (next.minEngagement != null) qs.set('minEng', String(next.minEngagement))
  if (next.minDays != null) qs.set('minDays', String(next.minDays))
  if (next.sort !== autoAdSort(next)) qs.set('sort', next.sort)
  if (next.page > 1) qs.set('page', String(next.page))
  const s = qs.toString()
  return s ? `/mission-control/ads?${s}` : '/mission-control/ads'
}

function hookOf(row: AdLibraryRow): string {
  const hook = row.labels?.hook as { description?: unknown } | undefined
  return typeof hook?.description === 'string' ? hook.description : ''
}

function sortValue(row: AdLibraryRow, score: AdScore | undefined, sort: AdSort): number | null {
  switch (sort) {
    case 'type':
    case 'score':
      return score?.score ?? null
    case 'plays':
      return row.plays
    case 'engagement':
      return row.engagementRate
    case 'days':
      return row.daysRunning
    case 'versions':
      return row.versions
    case 'newest':
      return row.startedAt ? new Date(row.startedAt).getTime() : null
  }
}

/** Paid ads, then brand posts, then trend posts, then anything unknown. */
function typeRank(source: string): number {
  const type = adTypeOf(source)
  return type ? AD_TYPES.indexOf(type) : AD_TYPES.length
}

export interface AdLibraryPage {
  rows: AdLibraryRow[]
  total: number
  page: number
  pageCount: number
}

/** Filters, searches, sorts (missing values last) and pages the library. */
export function viewAdLibrary(
  rows: AdLibraryRow[],
  scores: Map<string, AdScore>,
  params: AdLibraryParams,
  pageSize = AD_PAGE_SIZE,
): AdLibraryPage {
  const q = params.q?.toLowerCase() ?? null
  const filtered = rows.filter((row) => {
    if (params.type && adTypeOf(row.source) !== params.type) return false
    if (params.category && row.category !== params.category) return false
    if (params.source && row.source !== params.source) return false
    if (params.media && row.mediaType !== params.media) return false
    if (params.advertiser && (row.advertiser ?? '').toLowerCase() !== params.advertiser.toLowerCase()) return false
    if (params.angle || params.tone) {
      const { angle, tone } = adAngleToneOf(row.labels)
      if (params.angle && angle?.value !== params.angle) return false
      if (params.tone && tone?.value !== params.tone) return false
    }
    if (params.sound && !adSoundMatches(row.sound, params.sound)) return false
    if (params.kind || params.humour || params.refs) {
      const deep = adDeepTagsOf(row.labels)
      if (params.kind && deep?.kind !== params.kind) return false
      if (params.humour && !deep?.humour) return false
      if (params.refs && !deep?.culturalRef) return false
    }
    // engagement_rate is a fraction (0.05); the filter is in percent (5).
    if (params.minEngagement != null && !(row.engagementRate != null && row.engagementRate * 100 >= params.minEngagement)) return false
    if (params.minDays != null && !(row.daysRunning != null && row.daysRunning >= params.minDays)) return false
    if (q) {
      const haystack = [row.advertiser, row.text, row.cta, hookOf(row), row.labels?.trend, row.labels?.format, adDeepTagsOf(row.labels)?.musicMood]
        .filter((v) => typeof v === 'string')
        .join(' ')
        .toLowerCase()
      if (!haystack.includes(q)) return false
    }
    return true
  })
  const desc = (a: number | null, b: number | null) => (a == null ? (b == null ? 0 : 1) : b == null ? -1 : b - a)
  const byScore = params.sort === 'type' || params.sort === 'score'
  // Score orders: "Not an ad" rows last; "Paid ads first" then groups paid ads, brand posts, trend
  // posts. Equal scores (several strong posts cap at 100) fall back to plays, then days running.
  const sorted = filtered
    .map((row) => ({
      row,
      v: sortValue(row, scores.get(row.id), params.sort),
      notAd: adKindOf(row.labels).isAd === false ? 1 : 0,
      type: typeRank(row.source),
    }))
    .sort(
      (a, b) =>
        (byScore ? a.notAd - b.notAd : 0) ||
        (params.sort === 'type' ? a.type - b.type : 0) ||
        desc(a.v, b.v) ||
        (byScore ? desc(a.row.plays, b.row.plays) || desc(a.row.daysRunning, b.row.daysRunning) : 0),
    )
    .map((x) => x.row)
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize))
  const page = Math.min(params.page, pageCount)
  return {
    rows: sorted.slice((page - 1) * pageSize, page * pageSize),
    total: sorted.length,
    page,
    pageCount,
  }
}

/**
 * ENG-2480 — each row with its sound: the TikTok song, the weekly video counts for it, and what the
 * recipe heard. Rows are copied, not changed.
 */
export function withAdSounds(
  rows: AdLibraryRow[],
  stats: Map<string, AdSoundStats>,
  heard: Map<string, string>,
  now: Date = new Date(),
): AdLibraryRow[] {
  return rows.map((row) => {
    const meta = row.music ?? null
    return { ...row, sound: adRowSound(meta, meta ? stats.get(meta.musicId) ?? null : null, heard.get(row.id) ?? null, now) }
  })
}

/** Distinct, sorted values for a filter menu. */
export function distinctValues(rows: AdLibraryRow[], pick: (row: AdLibraryRow) => string | null): string[] {
  return [...new Set(rows.map(pick).filter((v): v is string => Boolean(v)))].sort((a, b) => a.localeCompare(b))
}
