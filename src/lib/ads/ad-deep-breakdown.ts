import type { SupabaseClient } from '@supabase/supabase-js'
import { AD_KINDS, AD_KIND_LABELS, HOOK_PATTERN_LABELS } from '../../../scripts/ad-research/deep-breakdown-schema.mjs'

/**
 * ENG-2480 parts 5–6 — the deep breakdown of a competitor ad, as scripts/ad-research/deep-breakdown.mjs
 * saves it in `ad_deep_breakdowns`, and the small filter tags it copies into `labels.deep`. The page
 * reads the saved JSON defensively: every field may be missing on an older or partial row.
 *
 * Web text in it (meanings, sources) came from outside: shown as text and plain links, never acted on.
 */

export { AD_KINDS, AD_KIND_LABELS, HOOK_PATTERN_LABELS }
export type AdKind = (typeof AD_KINDS)[number]

export interface AdDeepTags {
  kind: AdKind | null
  mood: string | null
  humour: boolean
  musicMood: string | null
  culturalRef: boolean
}

export function isAdKind(value: string | null | undefined): value is AdKind {
  return (AD_KINDS as readonly string[]).includes(value ?? '')
}

/** The filter tags in `labels.deep`, or null when the ad has no deep breakdown yet. */
export function adDeepTagsOf(labels: Record<string, unknown> | null | undefined): AdDeepTags | null {
  const d = labels?.deep
  if (!d || typeof d !== 'object') return null
  const r = d as Record<string, unknown>
  return {
    kind: typeof r.kind === 'string' && isAdKind(r.kind) ? r.kind : null,
    mood: typeof r.mood === 'string' ? r.mood : null,
    humour: r.humour === true,
    musicMood: typeof r.musicMood === 'string' ? r.musicMood : null,
    culturalRef: r.culturalRef === true,
  }
}

export interface AdDeepSource {
  title: string | null
  url: string
}

/** The saved breakdown, loosely typed: the page reads each part with the helpers below. */
export type AdDeepBreakdown = Record<string, unknown>

export const asText = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null)
export const asNum = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)
export const asObj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {})
export const asList = (v: unknown): Array<Record<string, unknown>> =>
  Array.isArray(v) ? v.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object') : []
export const asStrings = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.trim() !== '') : [])

/** Only http(s) links, so a saved source can never be a script or data link. */
export function sourcesOf(v: unknown): AdDeepSource[] {
  return asList(v).flatMap((s) => {
    try {
      const url = new URL(String(s.url))
      return url.protocol === 'https:' || url.protocol === 'http:' ? [{ title: asText(s.title), url: url.toString() }] : []
    } catch {
      return []
    }
  })
}

/** "Unboxing · 0.98" style line for a judgement with a confidence. */
export function withConfidence(text: string | null, confidence: unknown): string | null {
  if (!text) return null
  const c = asNum(confidence)
  return c == null ? text : `${text} · ${c.toFixed(2)}`
}

export interface AdDeepRow {
  version: number
  breakdown: AdDeepBreakdown
  costUsd: number | null
  updatedAt: string
}

/** One ad's deep breakdown, or null (none yet, or the table isn't there yet: code can reach production first). */
export async function loadAdDeepBreakdown(service: SupabaseClient, adId: string): Promise<AdDeepRow | null> {
  const { data, error } = await service
    .from('ad_deep_breakdowns')
    .select('version, breakdown, cost_usd, updated_at')
    .eq('ad_item_id', adId)
    .maybeSingle()
  if (error) {
    console.warn('[ads] ad_deep_breakdowns not readable, showing no deep breakdown:', error.message)
    return null
  }
  if (!data) return null
  return {
    version: Number(data.version),
    breakdown: asObj(data.breakdown),
    costUsd: data.cost_usd == null ? null : Number(data.cost_usd),
    updatedAt: data.updated_at,
  }
}

export interface AdDeepSummary {
  kind: string | null
  whyItWorks: string | null
  whatToKeep: string[]
  song: string | null
}

/** The short version for `search_ad_library`, by ad. Empty when the table isn't there yet. */
export async function loadAdDeepSummaries(service: SupabaseClient, adIds: string[]): Promise<Map<string, AdDeepSummary>> {
  if (adIds.length === 0) return new Map()
  const { data, error } = await service
    .from('ad_deep_breakdowns')
    .select('ad_item_id, kind:breakdown->kind->>main, why:breakdown->>whyItWorks, keep:breakdown->whatToKeep, song:breakdown->sound->song')
    .in('ad_item_id', adIds)
  if (error) {
    console.warn('[ads] ad_deep_breakdowns not readable, searching without it:', error.message)
    return new Map()
  }
  return new Map(
    ((data ?? []) as Array<Record<string, unknown>>).map((r) => {
      const song = asObj(r.song)
      const title = asText(song.title)
      const kind = asText(r.kind)
      return [
        String(r.ad_item_id),
        {
          kind: kind ? (AD_KIND_LABELS as Record<string, string>)[kind] ?? kind : null,
          whyItWorks: asText(r.why),
          whatToKeep: asStrings(r.keep).slice(0, 5),
          song: title ? `${title}${asText(song.artist) ? ` by ${asText(song.artist)}` : ''} (AI-found, not confirmed)` : null,
        },
      ]
    }),
  )
}
