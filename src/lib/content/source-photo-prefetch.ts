/**
 * ENG-848 (A1) — the carousel's source photos, resolved while the pipeline writes its angles.
 *
 * The render's photo search (~25–29 s on prod, 26 Sep) is almost all slide-copy work — the matcher
 * scores photos against each slide's words, the web search is sized by the matcher's shortfall and
 * aimed at the slides' people and events — so it cannot start before the copy exists without
 * changing what it finds. One part needs only the article: which photo each cited source page
 * offers (a page fetch and a photo download per source). That part runs here, beside the angles
 * call, and is stored per page URL (`render_prep_cache`); the render reads it back and resolves
 * any page not stored exactly as before.
 *
 * Bounded: one prefetch per run, only for a carousel (a Graphic and every other format search no
 * photos), no paid call, and at most `SOURCE_PHOTO_PREFETCH_DEADLINE_MS` of the angles step — past
 * it the step stops waiting and the render resolves what was not stored. Never throws: a failure
 * here is a render that resolves its own photos, which is today.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

import { GRAPHIC_SPEC_NAME, isCarouselRenderedModality, readFormatIntent } from '@/lib/content/format-intent'
import { prefetchSourcePhotos } from '@/lib/content/source-image'
import { normalizeSources } from '@/lib/content/sources'
import { CAROUSEL_FORMATS } from '@/lib/wizard/format-config'

/** The most the prefetch may hold the angles step open after the angles are written. */
export const SOURCE_PHOTO_PREFETCH_DEADLINE_MS = 20_000

export type SourcePhotoPrefetchOutcome =
  | { status: 'skipped'; reason: 'not_carousel' | 'no_sources' | 'run_unreadable' }
  | { status: 'stored'; pages: number; ms: number }
  | { status: 'timed_out'; ms: number }
  | { status: 'failed'; error: string }

type RunRow = {
  metadata?: unknown
  format_specs?: { spec_name?: string | null } | Array<{ spec_name?: string | null }> | null
  news?: { sources?: unknown } | Array<{ sources?: unknown }> | null
}

const one = <T>(value: T | T[] | null | undefined): T | undefined => (Array.isArray(value) ? value[0] : value ?? undefined)

/**
 * The pipeline's own carousel decision (`generateContentForRun`): the agent's modality when it gave
 * one, else the format spec's name. A Graphic is not a carousel here — it searches no photos.
 */
export function runSearchesCarouselPhotos(run: RunRow): boolean {
  const modality = readFormatIntent(run.metadata)?.modality
  const specName = one(run.format_specs)?.spec_name ?? ''
  const isGraphic = modality ? modality === 'image' : specName === GRAPHIC_SPEC_NAME
  return modality
    ? isCarouselRenderedModality(modality) && !isGraphic
    : CAROUSEL_FORMATS.includes(specName) && !isGraphic
}

export async function prefetchCarouselSourcePhotosForRun(
  runId: string,
  client: SupabaseClient,
  deps: { prefetch?: typeof prefetchSourcePhotos; deadlineMs?: number } = {},
): Promise<SourcePhotoPrefetchOutcome> {
  const startedAt = Date.now()
  try {
    const { data, error } = await client
      .from('runs')
      .select(`
        metadata,
        format_specs!runs_format_spec_id_fkey ( spec_name ),
        news!runs_news_id_fkey ( sources )
      `)
      .eq('id', runId)
      .single()
    if (error || !data) return { status: 'skipped', reason: 'run_unreadable' }
    const run = data as RunRow
    if (!runSearchesCarouselPhotos(run)) return { status: 'skipped', reason: 'not_carousel' }
    const sources = normalizeSources(one(run.news)?.sources)
    if (sources.length === 0) return { status: 'skipped', reason: 'no_sources' }

    let timer: ReturnType<typeof setTimeout> | undefined
    const deadline = new Promise<'timed_out'>((resolve) => {
      timer = setTimeout(() => resolve('timed_out'), deps.deadlineMs ?? SOURCE_PHOTO_PREFETCH_DEADLINE_MS)
    })
    const prefetch = (deps.prefetch ?? prefetchSourcePhotos)(sources)
    prefetch.catch(() => {})
    const outcome = await Promise.race([prefetch, deadline]).finally(() => clearTimeout(timer))
    const ms = Date.now() - startedAt
    const result: SourcePhotoPrefetchOutcome = outcome === 'timed_out'
      ? { status: 'timed_out', ms }
      : { status: 'stored', pages: outcome, ms }
    console.log('[source-photo-prefetch]', { runId, ...result })
    return result
  } catch (error) {
    return { status: 'failed', error: error instanceof Error ? error.message : String(error) }
  }
}
