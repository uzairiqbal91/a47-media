/**
 * ENG-808 — the carousel's brand/style references, prepared while the photo search runs.
 *
 * Measured on prod (26 Sep, 12 painted decks): loading context was half of render time, and the
 * references the story pictures and the painter need (fetch, face scan, describe) were prepared
 * only AFTER the ~29 s photo search had finished. None of that work depends on the photos, so the
 * context loader starts it as soon as it knows the brand, and the image calls later take the work
 * already running (`createReferencePrewarm`, `generate-graphic-image.ts`).
 *
 * This module holds the two pure pieces: which painter style references to warm, and the timing
 * record that shows the overlap on the render's metadata.
 */
import type { ReferencePrewarm } from '@/lib/ai/generate-graphic-image'
import type { CarouselAiReferenceMode } from '@/lib/content/carousel-ai-models'
import type { CarouselRenderInput } from '@/lib/content/carousel-render-contract'
import { buildRawCarouselReferenceManifests, type CarouselReferenceManifestEntry } from '@/lib/content/carousel-reference-manifest'

/**
 * The style references the whole-slide painter will send, as far as they are knowable before the
 * photos are chosen.
 *
 * Raw mode (the default) routes one style reference per slide by position/role alone, never by
 * the slide's picture, so the exact set is known now: it is read off the same routing function the
 * manifests use, and nothing else is warmed. Structured mode routes by the archetype a slide's
 * picture decides, which is not known yet, so every style reference is warmed — the brand's own
 * set, bounded by what the brand configured.
 */
export function painterStyleReferenceUrls(params: {
  input: CarouselRenderInput
  styleUrls: string[]
  mode: CarouselAiReferenceMode
}): string[] {
  if (params.mode !== 'raw') return Array.from(new Set(params.styleUrls.filter(Boolean)))
  const manifests = buildRawCarouselReferenceManifests({
    input: params.input,
    styleReferences: params.styleUrls.map((url) => ({ url })),
  })
  return Array.from(new Set(
    manifests.flatMap((manifest) =>
      manifest.entries.filter((entry) => entry.role === 'style').map((entry) => entry.url)),
  ))
}

/** When the photo search began and ended, epoch ms. Absent on a context that searched nothing. */
export interface CarouselPhotoSearchWindow {
  startedAt: number
  endedAt: number
}

/** ENG-848 (A1) — when the cited sources' photos began and finished resolving, epoch ms. */
export type CarouselSourcePhotosWindow = CarouselPhotoSearchWindow

/**
 * The overlap, in the record's own casing, for `render_metadata.timings`. Timing only.
 *
 * `*_vs_*` fields are the first moment minus the second: `references_prewarm_start_vs_photo_search
 * _start_ms` below zero means the references began before the photo search did, and
 * `references_prewarm_end_vs_photo_search_end_ms` at or below zero means every warmed reference was
 * ready before the photo search ended — its whole cost hidden. Null when a side never ran, or the
 * warm-up was still running when the record was written.
 */
export function referencePrewarmTimings(context: {
  referencePrewarm?: ReferencePrewarm
  photoSearch?: CarouselPhotoSearchWindow
  sourcePhotos?: CarouselSourcePhotosWindow
}): Record<string, number | null> {
  const prewarm = context.referencePrewarm?.snapshot()
  const photo = context.photoSearch
  const sources = context.sourcePhotos
  const startedAt = prewarm?.startedAt ?? null
  const finishedAt = prewarm?.finishedAt ?? null
  return {
    // ENG-848 (A1) — the cited sources' photos, started before the brand loads. `…_end_vs_photo
    // _search_start_ms` at or below zero: they were ready before the photo search needed them, so
    // none of their time was on the critical path; above zero, that many ms still were.
    source_photos_ms: sources ? sources.endedAt - sources.startedAt : null,
    source_photos_end_vs_photo_search_start_ms: sources && photo ? sources.endedAt - photo.startedAt : null,
    references_prewarm_count: prewarm?.references ?? 0,
    references_prewarm_ms: startedAt !== null && finishedAt !== null ? finishedAt - startedAt : null,
    photo_search_ms: photo ? photo.endedAt - photo.startedAt : null,
    references_prewarm_start_vs_photo_search_start_ms: startedAt !== null && photo ? startedAt - photo.startedAt : null,
    references_prewarm_end_vs_photo_search_end_ms: finishedAt !== null && photo ? finishedAt - photo.endedAt : null,
  }
}

/**
 * ENG-2244 — the smaller set a slide's painter retries with when its full reference set misses its
 * share of the budget (`reducedReferences` on `generateGraphicImage`), as positions in `entries`.
 *
 * Kept: the slide's own STYLE reference (its first one that is not the deck's), the DECK ANCHOR, and
 * every reference a slide never paints without (ENG-2060 review): its LAYOUT, the story picture and
 * the brand mark. Left out: the BODY TYPE slide and any further STYLE reference. The retry prepares
 * what it keeps without style descriptions, so it is lighter even when nothing is left out. PURE.
 */
export function reducedReferenceIndexes(entries: ReadonlyArray<Pick<CarouselReferenceManifestEntry, 'role' | 'deckAnchor' | 'bodyType'>>): number[] {
  const ownStyle = entries.findIndex((entry) => entry.role === 'style' && !entry.deckAnchor && !entry.bodyType)
  return entries.flatMap((entry, index) => (entry.role !== 'style' || entry.deckAnchor || index === ownStyle ? [index] : []))
}

/**
 * ENG-2244 staging test switch (real staging renders rarely run out of time on their references): the
 * full reference set of a painted slide's first paints starts late, so the reduced retry and the
 * per-step timings can be seen on a real render. Only when ALL hold:
 * - `A47_FORCE_SLOW_REFERENCES_WORKSPACE` names this render's workspace (one test workspace, never all of staging);
 * - the deployment is a Vercel preview (staging). Production, local runs and scripts (VERCEL_ENV unset) never honour it.
 * The same pattern as `likenessRefusalForcedForTests`.
 */
export function slowReferencesForcedForTests(workspaceId: string | null | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
  const target = env.A47_FORCE_SLOW_REFERENCES_WORKSPACE?.trim()
  return Boolean(target && workspaceId && target === workspaceId && env.VERCEL_ENV === 'preview')
}
