import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import {
  AD_LIBRARY_BUCKET,
  AD_SIGNED_URL_TTL_SECONDS,
  loadAdLibrary,
  loadAdSoundStats,
  loadRecipeSoundHeard,
  signAdFiles,
} from '@/lib/ads/ad-library-data'
import { AD_SOUND_FILTERS, fmtAdSound, type AdSoundStats } from '@/lib/ads/ad-sound'
import { loadAdDeepSummaries, type AdDeepSummary } from '@/lib/ads/ad-deep-breakdown'
import { AD_TYPES, scoreAdLibrary, type AdScore } from '@/lib/ads/ad-library-score'
import {
  AD_SORTS,
  DEFAULT_AD_SORT,
  viewAdLibrary,
  withAdSounds,
  type AdLibraryRow,
  type AdSort,
} from '@/lib/ads/ad-library-view'
import {
  assertToolAllowed,
  McpToolAccessError,
  type McpToolActor,
} from '@/lib/mcp/tool-access'
import { createServiceClient } from '@/lib/supabase/server'

/**
 * ENG-1880 — staff-only MCP reader for the competitor ad library (ENG-1875).
 * Reuses Mission Control load / score / filter / signed-link helpers. Read-only:
 * never writes to the library or to any brand Knowledge / own-copy grounding.
 * ENG-2480: each hit carries its TikTok sound (song, videos using it, trending), with a `sound` filter,
 * and the deep breakdown's short version (ad type, why it works, what to keep, an AI-found song).
 */

export const SEARCH_AD_LIBRARY_EMPTY = 'No competitor ads matched those filters.'
export const SEARCH_AD_LIBRARY_UNAVAILABLE =
  'The competitor ad library is not available right now. Try again in a moment.'
export const SEARCH_AD_LIBRARY_PAGE_SIZE = 10

export const searchAdLibraryInputSchema = z.object({
  category: z.string().trim().min(1).max(80).optional(),
  source: z.string().trim().min(1).max(80).optional(),
  media: z.string().trim().min(1).max(40).optional(),
  advertiser: z.string().trim().min(1).max(120).optional(),
  type: z.enum(AD_TYPES).optional(),
  format: z.string().trim().min(1).max(80).optional(),
  hook: z.string().trim().min(1).max(120).optional(),
  offer: z.string().trim().min(1).max(120).optional(),
  trend: z.string().trim().min(1).max(120).optional(),
  sound: z.enum(AD_SOUND_FILTERS).optional(),
  q: z.string().trim().min(1).max(200).optional(),
  sort: z.enum(AD_SORTS).optional(),
  page: z.number().int().min(1).max(100).optional(),
})

export type SearchAdLibraryInput = z.infer<typeof searchAdLibraryInputSchema>

export type SearchAdLibraryHit = {
  id: string
  advertiser: string | null
  category: string
  source: string
  mediaType: string | null
  text: string | null
  cta: string | null
  originalLink: string | null
  daysRunning: number | null
  versions: number | null
  plays: number | null
  engagementRate: number | null
  score: number | null
  labels: {
    hook: string | null
    format: string | null
    pace: string | null
    offer: string | null
    trend: string | null
  }
  /** ENG-2480: the TikTok sound; null when the ad has none (paid and Meta ads). */
  sound: {
    name: string | null
    author: string | null
    original: boolean | null
    videos: number | null
    trending: boolean
  } | null
  /** ENG-2480: the deep breakdown's short version; null when the ad has none yet. */
  deep: AdDeepSummary | null
  fileUrl: string | null
  fileExpiresInSec: number | null
}

export type SearchAdLibraryOutcome =
  | { ok: true; text: string; hits: SearchAdLibraryHit[]; total: number; page: number; pageCount: number }
  | { ok: false; text: string }

function labelString(labels: Record<string, unknown> | null | undefined, key: string): string | null {
  const value = labels?.[key]
  if (typeof value === 'string' && value.trim()) return value.trim()
  return null
}

function hookDescription(labels: Record<string, unknown> | null | undefined): string | null {
  const hook = labels?.hook
  if (typeof hook === 'string' && hook.trim()) return hook.trim()
  if (hook && typeof hook === 'object') {
    const description = (hook as { description?: unknown }).description
    if (typeof description === 'string' && description.trim()) return description.trim()
  }
  return null
}

function includesCi(haystack: string | null | undefined, needle: string): boolean {
  return (haystack ?? '').toLowerCase().includes(needle.toLowerCase())
}

/** Extra label filters ENG-1880 asks for; Mission Control URL params do not cover these yet. */
export function filterAdLibraryByLabels(
  rows: AdLibraryRow[],
  filters: Pick<SearchAdLibraryInput, 'format' | 'hook' | 'offer' | 'trend'>,
): AdLibraryRow[] {
  const format = filters.format?.toLowerCase()
  const hook = filters.hook?.toLowerCase()
  const offer = filters.offer?.toLowerCase()
  const trend = filters.trend?.toLowerCase()
  if (!format && !hook && !offer && !trend) return rows
  return rows.filter((row) => {
    if (format && !includesCi(labelString(row.labels, 'format'), format)) return false
    if (hook && !includesCi(hookDescription(row.labels), hook)) return false
    if (offer && !includesCi(labelString(row.labels, 'offer'), offer)) return false
    if (trend && !includesCi(labelString(row.labels, 'trend'), trend)) return false
    return true
  })
}

function firstFilePath(row: AdLibraryRow): string | null {
  return row.storagePaths.find((path) => Boolean(path)) ?? null
}

export function toSearchAdLibraryHit(
  row: AdLibraryRow,
  score: AdScore | undefined,
  signedByPath: Map<string, string>,
  deep: AdDeepSummary | null = null,
): SearchAdLibraryHit {
  const path = firstFilePath(row)
  const fileUrl = path ? signedByPath.get(path) ?? null : null
  return {
    id: row.id,
    advertiser: row.advertiser,
    category: row.category,
    source: row.source,
    mediaType: row.mediaType,
    text: row.text,
    cta: row.cta,
    originalLink: row.link,
    daysRunning: row.daysRunning,
    versions: row.versions,
    plays: row.plays,
    engagementRate: row.engagementRate,
    score: score?.score ?? null,
    labels: {
      hook: hookDescription(row.labels),
      format: labelString(row.labels, 'format'),
      pace: labelString(row.labels, 'pace'),
      offer: labelString(row.labels, 'offer'),
      trend: labelString(row.labels, 'trend'),
    },
    sound: row.sound?.meta
      ? {
          name: row.sound.meta.name,
          author: row.sound.meta.author,
          original: row.sound.meta.original,
          videos: row.sound.stats?.videoCount ?? null,
          trending: row.sound.trending,
        }
      : null,
    deep,
    fileUrl,
    fileExpiresInSec: fileUrl ? AD_SIGNED_URL_TTL_SECONDS : null,
  }
}

function soundLine(sound: SearchAdLibraryHit['sound']): string | null {
  if (!sound) return null
  return fmtAdSound({
    meta: { musicId: '0', name: sound.name, author: sound.author, original: sound.original },
    stats: { videoCount: sound.videos, checkedAt: null, videoCountPrev: null, checkedAtPrev: null },
    growth: null,
    trending: sound.trending,
    heard: null,
  })
}

function hitLine(hit: SearchAdLibraryHit, index: number): string {
  const who = hit.advertiser ?? 'Unknown advertiser'
  const media = hit.mediaType ?? 'unknown media'
  const hook = hit.labels.hook ? ` Hook: ${hit.labels.hook}.` : ''
  const format = hit.labels.format ? ` Format: ${hit.labels.format}.` : ''
  const song = soundLine(hit.sound) ?? hit.deep?.song ?? null
  const sound = song ? ` Sound: ${song}.` : ''
  const deep = hit.deep
    ? [
        hit.deep.kind ? ` Type: ${hit.deep.kind}.` : '',
        hit.deep.whyItWorks ? ` Why it works: ${hit.deep.whyItWorks}` : '',
        hit.deep.whatToKeep.length ? ` Keep in a remake: ${hit.deep.whatToKeep.join('; ')}.` : '',
      ].join('')
    : ''
  const signals = [
    hit.plays != null ? `plays ${hit.plays}` : null,
    hit.engagementRate != null ? `engagement ${hit.engagementRate}` : null,
    hit.daysRunning != null ? `days ${hit.daysRunning}` : null,
    hit.versions != null ? `versions ${hit.versions}` : null,
    hit.score != null ? `score ${hit.score}` : null,
  ]
    .filter(Boolean)
    .join(', ')
  const file = hit.fileUrl
    ? ` File (expires in ${hit.fileExpiresInSec}s): ${hit.fileUrl}`
    : ' No stored file link.'
  const original = hit.originalLink ? ` Original: ${hit.originalLink}` : ''
  return `${index + 1}. ${who} · ${hit.category} · ${media}.${format}${hook}${sound}${deep} ${signals ? `Signals: ${signals}.` : ''}${original}${file}`
}

export function searchAdLibraryText(
  hits: SearchAdLibraryHit[],
  total: number,
  page: number,
  pageCount: number,
): string {
  if (hits.length === 0) return SEARCH_AD_LIBRARY_EMPTY
  const header = `Competitor ads ${hits.length} of ${total} (page ${page} of ${pageCount}). Signed file links last ${AD_SIGNED_URL_TTL_SECONDS} seconds. These are other brands' ads — do not save the text into any brand Knowledge or own-copy grounding.`
  return [header, ...hits.map(hitLine)].join('\n')
}

export async function searchAdLibrary(
  actor: McpToolActor,
  input: SearchAdLibraryInput,
  deps?: {
    service?: SupabaseClient
    load?: typeof loadAdLibrary
    sign?: typeof signAdFiles
    loadSounds?: (service: SupabaseClient) => Promise<{ stats: Map<string, AdSoundStats>; heard: Map<string, string> }>
    loadDeep?: typeof loadAdDeepSummaries
  },
): Promise<SearchAdLibraryOutcome> {
  try {
    assertToolAllowed('search_ad_library', actor)
  } catch (error) {
    if (error instanceof McpToolAccessError) return { ok: false, text: error.message }
    throw error
  }

  const service = deps?.service ?? (await createServiceClient())
  const load = deps?.load ?? loadAdLibrary
  const sign = deps?.sign ?? signAdFiles

  const loadSounds = deps?.loadSounds ?? (async (s: SupabaseClient) => {
    const [stats, heard] = await Promise.all([loadAdSoundStats(s), loadRecipeSoundHeard(s)])
    return { stats, heard }
  })

  let rows: AdLibraryRow[]
  try {
    const [library, sounds] = await Promise.all([
      load(service),
      // Sound is extra: when it can't be read the search still answers, without it.
      loadSounds(service).catch(() => ({ stats: new Map<string, AdSoundStats>(), heard: new Map<string, string>() })),
    ])
    rows = withAdSounds(library, sounds.stats, sounds.heard)
  } catch (error) {
    console.error(
      '[mcp/search_ad_library] load failed',
      error instanceof Error ? error.message : 'unknown',
    )
    return { ok: false, text: SEARCH_AD_LIBRARY_UNAVAILABLE }
  }

  const filtered = filterAdLibraryByLabels(rows, input)
  const scores = scoreAdLibrary(filtered)
  const sort = (input.sort ?? DEFAULT_AD_SORT) as AdSort
  const page = viewAdLibrary(
    filtered,
    scores,
    {
      type: input.type ?? null,
      category: input.category ?? null,
      source: input.source ?? null,
      media: input.media ?? null,
      advertiser: input.advertiser ?? null,
      // ENG-2008's angle, tone and minimum filters are on the Ads page only for now.
      angle: null,
      tone: null,
      sound: input.sound ?? null,
      kind: null,
      humour: false,
      refs: false,
      minEngagement: null,
      minDays: null,
      q: input.q ?? null,
      sort,
      page: input.page ?? 1,
    },
    SEARCH_AD_LIBRARY_PAGE_SIZE,
  )

  const paths = page.rows.flatMap((row) => {
    const path = firstFilePath(row)
    return path ? [path] : []
  })
  let signed = new Map<string, string>()
  try {
    signed = await sign(service, paths)
  } catch (error) {
    console.error(
      '[mcp/search_ad_library] sign failed',
      error instanceof Error ? error.message : 'unknown',
    )
  }

  const loadDeep = deps?.loadDeep ?? loadAdDeepSummaries
  const deepByAd = await loadDeep(service, page.rows.map((row) => row.id)).catch(() => new Map<string, AdDeepSummary>())
  const hits = page.rows.map((row) => toSearchAdLibraryHit(row, scores.get(row.id), signed, deepByAd.get(row.id) ?? null))
  return {
    ok: true,
    text: searchAdLibraryText(hits, page.total, page.page, page.pageCount),
    hits,
    total: page.total,
    page: page.page,
    pageCount: page.pageCount,
  }
}

/** Exported for tests that assert the private bucket name stays locked. */
export const SEARCH_AD_LIBRARY_BUCKET = AD_LIBRARY_BUCKET
