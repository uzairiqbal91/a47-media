import 'server-only'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { AdLibraryRow } from './ad-library-view'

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
