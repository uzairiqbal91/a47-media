/**
 * ENG-1883 — the "worth copying" score for the competitor ad
 * library (ENG-1875 `ad_library_items`). Pure: no I/O, no clock unless passed in, so the
 * Mission Control Ads page, the ENG-1880 MCP tool and the research scripts share one answer.
 *
 * The score is 0–100 and only compares ads with their own kind of evidence:
 *   - Meta Ad Library: days running against the advertiser's median, versions, and how many other
 *     ads carry the same text (near-copies). Advertisers keep spending on what works.
 *   - TikTok posts: plays against the median for the same account (or the same search for trending
 *     posts), strong at 3x; engagement rate against the category median; (shares + saves) / plays,
 *     strong at 1.5%.
 *   - TikTok Creative Center: CTR rank among the Creative Center ads in the same category.
 * An ad with none of its signals measured gets a null score, never a guess.
 *
 * ENG-1892 adds what each row is: its type (from the source), whether it is an ad at all, and any
 * famous people or known characters (from `scripts/ad-research/classify.mjs`, saved in `labels`).
 */

export type AdSource =
  | 'meta_ad_library'
  | 'tiktok_creative_center'
  | 'tiktok_competitor_profile'
  | 'tiktok_trending_post'

/** What a row is, from where it was found. */
export type AdType = 'paid_ad' | 'brand_post' | 'trend_post'
/** Also the "Paid ads first" order. */
export const AD_TYPES: readonly AdType[] = ['paid_ad', 'brand_post', 'trend_post']

const TYPE_BY_SOURCE: Record<string, AdType> = {
  meta_ad_library: 'paid_ad',
  tiktok_creative_center: 'paid_ad',
  tiktok_competitor_profile: 'brand_post',
  tiktok_trending_post: 'trend_post',
}

export function adTypeOf(source: string): AdType | null {
  return TYPE_BY_SOURCE[source] ?? null
}

export interface AdKind {
  /** false = no product, brand, offer or call to action. null = not classified yet. */
  isAd: boolean | null
  reason: string | null
  /** Famous people or known characters. null = not classified yet. */
  famous: boolean | null
  famousNames: string[]
}

/** The ENG-1892 classification saved in `labels`, read defensively. */
export function adKindOf(labels: Record<string, unknown> | null | undefined): AdKind {
  const l = labels ?? {}
  const famous = typeof l.famousPeople === 'boolean' ? l.famousPeople : null
  return {
    isAd: typeof l.isAd === 'boolean' ? l.isAd : null,
    reason: typeof l.isAdReason === 'string' && l.isAdReason.trim() ? l.isAdReason.trim() : null,
    famous,
    famousNames:
      famous && Array.isArray(l.famousNames)
        ? l.famousNames.filter((n): n is string => typeof n === 'string' && n.trim() !== '').map((n) => n.trim())
        : [],
  }
}

export interface AdScoreInput {
  id: string
  source: AdSource | string
  category: string
  advertiser: string | null
  /** For trending posts: the hashtag or search the post was found under. */
  searchedFor?: string | null
  mediaType: string | null
  text: string | null
  cta: string | null
  startedAt: string | null
  daysRunning: number | null
  versions: number | null
  lengthSeconds: number | null
  plays: number | null
  shares: number | null
  saves: number | null
  engagementRate: number | null
  /** Creative Center click-through rate (0–1), from the pulled row. */
  ctr?: number | null
  /** The language the source reports for the caption (TikTok `textLanguage`), e.g. "en". */
  language?: string | null
  /** The ENG-1829 detector's labels (hook, format, trend…). */
  labels?: Record<string, unknown> | null
}

export interface Signal {
  key: string
  label: string
  /** Shown as-is, e.g. "3.2x", "41 days", "1.8%". */
  value: string
  strong: boolean
}

export interface AdScore {
  /** 0–100, or null when none of this source's signals could be measured. */
  score: number | null
  signals: Signal[]
}

/** Plays at 3x the account's (or search's) median count as strong. */
export const STRONG_PLAYS_RATIO = 3
/** (shares + saves) / plays at 1.5% counts as strong. */
export const STRONG_SHARE_SAVE_RATE = 0.015
/** Engagement rate at 1.5x the category median counts as strong. */
export const STRONG_ENGAGEMENT_RATIO = 1.5
/** Running 2x as long as the advertiser's median ad counts as strong. */
export const STRONG_DAYS_RATIO = 2


const TIKTOK_POSTS = new Set(['tiktok_competitor_profile', 'tiktok_trending_post'])

export function median(values: Array<number | null | undefined>): number | null {
  const v = values.filter((n): n is number => typeof n === 'number' && Number.isFinite(n)).sort((a, b) => a - b)
  if (v.length === 0) return null
  const mid = Math.floor(v.length / 2)
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2
}

const clamp01 = (n: number) => Math.max(0, Math.min(1, n))
const ratio = (value: number | null, base: number | null) =>
  value != null && base != null && base > 0 ? value / base : null
const fmtRatio = (r: number) => `${r >= 10 ? Math.round(r) : r.toFixed(1)}x`
const fmtPct = (r: number) => `${(r * 100).toFixed(r < 0.1 ? 1 : 0)}%`

/** Text reduced so that near-identical ads (case, spacing, punctuation, links) compare equal. */
export function normaliseAdText(text: string | null | undefined): string | null {
  const t = String(text ?? '')
    .toLowerCase()
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
  return t.length >= 12 ? t : null
}

/** Who a TikTok post is compared with: its account, or for trending posts the search it came from. */
function playsGroupOf(ad: AdScoreInput): string | null {
  if (ad.source === 'tiktok_competitor_profile') return ad.advertiser ? `acct:${ad.advertiser.toLowerCase()}` : null
  if (ad.source === 'tiktok_trending_post') {
    const q = ad.searchedFor ?? ad.advertiser
    return q ? `search:${ad.category}:${q.toLowerCase()}` : null
  }
  return null
}

interface Context {
  metaDaysMedianByAdvertiser: Map<string, number | null>
  textCount: Map<string, number>
  playsMedianByGroup: Map<string, number | null>
  engagementMedianByCategory: Map<string, number | null>
  ctrRankByCategory: Map<string, string[]>
}

function groupMedian<T>(items: T[], keyOf: (t: T) => string | null, valueOf: (t: T) => number | null) {
  const groups = new Map<string, number[]>()
  for (const item of items) {
    const key = keyOf(item)
    const value = valueOf(item)
    if (key == null || value == null) continue
    const list = groups.get(key) ?? []
    list.push(value)
    groups.set(key, list)
  }
  return new Map([...groups].map(([k, v]) => [k, median(v)]))
}

function buildContext(ads: AdScoreInput[]): Context {
  const meta = ads.filter((a) => a.source === 'meta_ad_library')
  const posts = ads.filter((a) => TIKTOK_POSTS.has(a.source))
  const cc = ads.filter((a) => a.source === 'tiktok_creative_center')

  const textCount = new Map<string, number>()
  for (const a of meta) {
    const t = normaliseAdText(a.text)
    if (t) textCount.set(t, (textCount.get(t) ?? 0) + 1)
  }

  const ctrRankByCategory = new Map<string, string[]>()
  for (const a of cc) {
    if (a.ctr == null) continue
    const list = ctrRankByCategory.get(a.category) ?? []
    list.push(a.id)
    ctrRankByCategory.set(a.category, list)
  }
  const ctrOf = new Map(cc.map((a) => [a.id, a.ctr ?? 0]))
  for (const list of ctrRankByCategory.values()) list.sort((x, y) => (ctrOf.get(y) ?? 0) - (ctrOf.get(x) ?? 0))

  return {
    metaDaysMedianByAdvertiser: groupMedian(meta, (a) => a.advertiser?.toLowerCase() ?? null, (a) => a.daysRunning),
    textCount,
    playsMedianByGroup: groupMedian(posts, playsGroupOf, (a) => a.plays),
    engagementMedianByCategory: groupMedian(posts, (a) => a.category, (a) => a.engagementRate),
    ctrRankByCategory,
  }
}

/** Weighted mean of the parts that were measured, as 0–100. Null when none were. */
function combine(parts: Array<[number | null, number]>): number | null {
  const measured = parts.filter((p): p is [number, number] => p[0] != null)
  if (measured.length === 0) return null
  const weight = measured.reduce((n, [, w]) => n + w, 0)
  return Math.round((measured.reduce((n, [v, w]) => n + clamp01(v) * w, 0) / weight) * 100)
}

function metaSignals(ad: AdScoreInput, ctx: Context) {
  const signals: Signal[] = []
  const base = ad.advertiser ? (ctx.metaDaysMedianByAdvertiser.get(ad.advertiser.toLowerCase()) ?? null) : null
  const daysRatio = ratio(ad.daysRunning, base)
  if (ad.daysRunning != null) {
    signals.push({
      key: 'days',
      label: base != null ? `Days running (brand median ${Math.round(base)})` : 'Days running',
      value: daysRatio != null ? `${ad.daysRunning} days · ${fmtRatio(daysRatio)}` : `${ad.daysRunning} days`,
      strong: daysRatio != null && daysRatio >= STRONG_DAYS_RATIO,
    })
  }
  if (ad.versions != null) {
    signals.push({ key: 'versions', label: 'Versions', value: String(ad.versions), strong: ad.versions >= 3 })
  }
  const t = normaliseAdText(ad.text)
  const copies = t ? (ctx.textCount.get(t) ?? 1) - 1 : null
  if (copies != null) {
    signals.push({ key: 'near_copies', label: 'Near-copies with the same text', value: String(copies), strong: copies >= 2 })
  }
  const score = combine([
    [daysRatio != null ? daysRatio / STRONG_DAYS_RATIO : null, 0.5],
    [ad.versions != null ? (ad.versions - 1) / 4 : null, 0.25],
    [copies != null ? copies / 2 : null, 0.25],
  ])
  return { score, signals }
}

function tiktokPostSignals(ad: AdScoreInput, ctx: Context) {
  const signals: Signal[] = []
  const group = playsGroupOf(ad)
  const playsBase = group ? (ctx.playsMedianByGroup.get(group) ?? null) : null
  const playsRatio = ratio(ad.plays, playsBase)
  if (playsRatio != null) {
    signals.push({
      key: 'plays_ratio',
      label: ad.source === 'tiktok_competitor_profile' ? "Plays vs the account's median" : "Plays vs the search's median",
      value: fmtRatio(playsRatio),
      strong: playsRatio >= STRONG_PLAYS_RATIO,
    })
  }
  const engBase = ctx.engagementMedianByCategory.get(ad.category) ?? null
  const engRatio = ratio(ad.engagementRate, engBase)
  if (ad.engagementRate != null) {
    signals.push({
      key: 'engagement',
      label: 'Engagement rate vs category median',
      value: engRatio != null ? `${fmtPct(ad.engagementRate)} · ${fmtRatio(engRatio)}` : fmtPct(ad.engagementRate),
      strong: engRatio != null && engRatio >= STRONG_ENGAGEMENT_RATIO,
    })
  }
  const shareSave =
    ad.plays && ad.plays > 0 && (ad.shares != null || ad.saves != null)
      ? ((ad.shares ?? 0) + (ad.saves ?? 0)) / ad.plays
      : null
  if (shareSave != null) {
    signals.push({
      key: 'share_save',
      label: '(Shares + saves) ÷ plays',
      value: fmtPct(shareSave),
      strong: shareSave >= STRONG_SHARE_SAVE_RATE,
    })
  }
  const score = combine([
    [playsRatio != null ? playsRatio / STRONG_PLAYS_RATIO : null, 0.4],
    [engRatio != null ? engRatio / STRONG_ENGAGEMENT_RATIO : null, 0.3],
    [shareSave != null ? shareSave / STRONG_SHARE_SAVE_RATE : null, 0.3],
  ])
  return { score, signals }
}

function creativeCenterSignals(ad: AdScoreInput, ctx: Context) {
  const ranked = ctx.ctrRankByCategory.get(ad.category) ?? []
  const rank = ranked.indexOf(ad.id)
  if (rank < 0 || ad.ctr == null) return { score: null, signals: [] as Signal[] }
  const n = ranked.length
  return {
    score: combine([[n === 1 ? 1 : 1 - rank / (n - 1), 1]]),
    signals: [
      {
        key: 'ctr_rank',
        label: 'CTR rank in Creative Center',
        value: `#${rank + 1} of ${n} · ${fmtPct(ad.ctr)} CTR`,
        strong: rank === 0 || rank < Math.ceil(n / 3),
      },
    ],
  }
}

/**
 * Scores every ad against the others in the same set: medians come from `ads` itself, so pass
 * the whole library (or a whole category), not one page of it.
 */
export function scoreAdLibrary(ads: AdScoreInput[]): Map<string, AdScore> {
  const ctx = buildContext(ads)
  const out = new Map<string, AdScore>()
  for (const ad of ads) {
    const { score, signals } =
      ad.source === 'meta_ad_library'
        ? metaSignals(ad, ctx)
        : TIKTOK_POSTS.has(ad.source)
          ? tiktokPostSignals(ad, ctx)
          : ad.source === 'tiktok_creative_center'
            ? creativeCenterSignals(ad, ctx)
            : { score: null, signals: [] }
    out.set(ad.id, { score, signals })
  }
  return out
}
