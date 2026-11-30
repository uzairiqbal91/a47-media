import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AdLibraryRow } from './ad-library-view'
import { adSoundMetaOf, adSoundStatsOf, type AdSoundStats } from './ad-sound'
import { readAllRows } from '../../../scripts/ad-research/ad-library-ceiling.mjs'

/**
 * ENG-1883 — reads the competitor ad library (ENG-1875) for the staff-only Ads page. Server only:
 * call it with the service client AFTER the `is_staff` gate. Read-only: selects and signed links,
 * never a write, and no paid call.
 */

export const AD_LIBRARY_BUCKET = 'ad-library'
/** Signed links to the private bucket last one hour at most (ENG-1883 acceptance). */
export const AD_SIGNED_URL_TTL_SECONDS = 3600
/** Far above the 221 staging rows; the page scores against the whole set, so it reads it all. */
const MAX_ROWS = 5000

const COLUMNS = [
  'id',
  'category',
  'advertiser',
  'source',
  'searched_for',
  'link',
  'media_type',
  'text',
  'cta',
  'started_at',
  'days_running',
  'versions',
  'length_seconds',
  'plays',
  'likes',
  'comments',
  'shares',
  'saves',
  'engagement_rate',
  'storage_paths',
  'unreadable_reason',
  'labels',
  'pulled_at',
  'ctr:raw->ctr',
  'language:raw->>textLanguage',
  // ENG-2480: the TikTok sound, as four small fields rather than the whole musicMeta (it holds long signed links).
  'musicId:raw->musicMeta->>musicId',
  'musicName:raw->musicMeta->>musicName',
  'musicAuthor:raw->musicMeta->>musicAuthor',
  'musicOriginal:raw->musicMeta->>musicOriginal',
].join(',')

interface DbRow {
  id: string
  category: string
  advertiser: string | null
  source: string
  searched_for: string | null
  link: string | null
  media_type: string | null
  text: string | null
  cta: string | null
  started_at: string | null
  days_running: number | null
  versions: number | null
  length_seconds: number | null
  plays: number | string | null
  likes: number | string | null
  comments: number | string | null
  shares: number | string | null
  saves: number | string | null
  engagement_rate: number | string | null
  storage_paths: string[] | null
  unreadable_reason: string | null
  labels: Record<string, unknown> | null
  pulled_at: string
  ctr: unknown
  language: string | null
  musicId?: string | null
  musicName?: string | null
  musicAuthor?: string | null
  musicOriginal?: string | null
}

const n = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const x = Number(v)
  return Number.isFinite(x) ? x : null
}

export function toAdLibraryRow(r: DbRow): AdLibraryRow {
  return {
    id: r.id,
    category: r.category,
    advertiser: r.advertiser,
    source: r.source,
    searchedFor: r.searched_for,
    link: r.link,
    mediaType: r.media_type,
    text: r.text,
    cta: r.cta,
    startedAt: r.started_at,
    daysRunning: n(r.days_running),
    versions: n(r.versions),
    lengthSeconds: n(r.length_seconds),
    plays: n(r.plays),
    likes: n(r.likes),
    comments: n(r.comments),
    shares: n(r.shares),
    saves: n(r.saves),
    engagementRate: n(r.engagement_rate),
    ctr: n(r.ctr),
    language: r.language,
    labels: r.labels,
    storagePaths: r.storage_paths ?? [],
    unreadableReason: r.unreadable_reason,
    pulledAt: r.pulled_at,
    music: adSoundMetaOf(r),
  }
}

export async function loadAdLibrary(service: SupabaseClient): Promise<AdLibraryRow[]> {
  const { data, error } = await service
    .from('ad_library_items')
    .select(COLUMNS)
    .order('pulled_at', { ascending: false })
    .limit(MAX_ROWS)
  if (error) throw new Error(`ad_library_items: ${error.message}`)
  return ((data ?? []) as unknown as DbRow[]).map(toAdLibraryRow)
}

/** One competitor ad, or null when it isn't there (or the table can't be read). */
export async function loadAdLibraryItem(service: SupabaseClient, adId: string): Promise<AdLibraryRow | null> {
  const { data, error } = await service.from('ad_library_items').select(COLUMNS).eq('id', adId).maybeSingle()
  if (error) {
    console.warn('[ads] ad_library_items not readable:', error.message)
    return null
  }
  return data ? toAdLibraryRow(data as unknown as DbRow) : null
}

export interface AdBreakdown {
  summary: string
  recipe: Record<string, unknown>
  templateId: string | null
  templateConfidence: number | null
  createdAt: string
  /** When the recipe was last rebuilt. A Keep given before this no longer counts (ENG-1942). */
  updatedAt: string
}

/**
 * Ads that have a recipe, each with when the recipe was last rebuilt (ENG-1942 compares it with a
 * Keep). Empty when the ENG-1881 table isn't there yet.
 */
export async function loadBreakdownIds(service: SupabaseClient): Promise<Map<string, string | null>> {
  const { data, error } = await service.from('ad_breakdowns').select('ad_item_id, updated_at').limit(MAX_ROWS)
  if (error) {
    console.warn('[ads] ad_breakdowns not readable, showing no recipes:', error.message)
    return new Map()
  }
  return new Map((data ?? []).map((r: { ad_item_id: string; updated_at?: string | null }) => [r.ad_item_id, r.updated_at ?? null]))
}

/** The ENG-1881 recipe for one ad, or null when there is none (or the table isn't there yet). */
export async function loadAdBreakdown(service: SupabaseClient, adId: string): Promise<AdBreakdown | null> {
  const { data, error } = await service
    .from('ad_breakdowns')
    .select('summary, recipe, template_id, template_confidence, created_at, updated_at')
    .eq('ad_item_id', adId)
    .maybeSingle()
  if (error) {
    console.warn('[ads] ad_breakdowns not readable, showing no recipe:', error.message)
    return null
  }
  if (!data) return null
  return {
    summary: data.summary,
    recipe: (data.recipe ?? {}) as Record<string, unknown>,
    templateId: data.template_id,
    templateConfidence: n(data.template_confidence),
    createdAt: data.created_at,
    updatedAt: data.updated_at ?? data.created_at,
  }
}

/**
 * ENG-2480 — the weekly TikTok sound counts (`ad_library_sounds`), by sound id. Empty when the table
 * isn't there yet: code can reach production before its migration, and the page must still load.
 */
export async function loadAdSoundStats(service: SupabaseClient): Promise<Map<string, AdSoundStats>> {
  type SoundRow = { music_id: string; video_count: unknown; checked_at: unknown; video_count_prev: unknown; checked_at_prev: unknown }
  try {
    const rows = await readAllRows<SoundRow>(
      (from, to) =>
        service
          .from('ad_library_sounds')
          .select('music_id, video_count, checked_at, video_count_prev, checked_at_prev')
          .order('music_id', { ascending: true })
          .range(from, to),
      'ad_library_sounds',
    )
    return new Map(rows.map((r) => [r.music_id, adSoundStatsOf(r)]))
  } catch (error) {
    console.warn('[ads] ad_library_sounds not readable, showing no sound counts:', (error as Error).message)
    return new Map()
  }
}

/**
 * ENG-2480 — what each recipe's video pass heard (`recipe.sound.source`: voiceover, licensed music…),
 * by ad. Empty when `ad_breakdowns` isn't there (it is staging-only for now).
 */
export async function loadRecipeSoundHeard(service: SupabaseClient): Promise<Map<string, string>> {
  const { data, error } = await service.from('ad_breakdowns').select('ad_item_id, heard:recipe->sound->>source').limit(MAX_ROWS)
  if (error) {
    console.warn('[ads] ad_breakdowns not readable, showing no recipe sound:', error.message)
    return new Map()
  }
  return new Map(
    (data ?? [])
      .filter((r: { heard?: unknown }) => typeof r.heard === 'string' && r.heard)
      .map((r: { ad_item_id: string; heard: string }) => [r.ad_item_id, r.heard]),
  )
}

/**
 * Signed, expiring links for files in the private `ad-library` bucket. A path that can't be signed
 * is left out, so the page shows "couldn't load" rather than a broken or public link.
 */
export async function signAdFiles(service: SupabaseClient, paths: string[]): Promise<Map<string, string>> {
  const unique = [...new Set(paths.filter(Boolean))]
  if (unique.length === 0) return new Map()
  const { data, error } = await service.storage
    .from(AD_LIBRARY_BUCKET)
    .createSignedUrls(unique, AD_SIGNED_URL_TTL_SECONDS)
  if (error) {
    console.error('[ads] signing files failed:', error.message)
    return new Map()
  }
  const out = new Map<string, string>()
  for (const item of data ?? []) {
    if (item.path && item.signedUrl && !item.error) out.set(item.path, item.signedUrl)
  }
  return out
}
