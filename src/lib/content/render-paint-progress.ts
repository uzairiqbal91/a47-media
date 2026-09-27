import type { SupabaseClient } from '@supabase/supabase-js'

import { updateCarouselRenderVariantMetadataIf } from '@/lib/content/carousel-render-variants'
import {
  PAINT_PROGRESS_KEY,
  paintProgressFrom,
  type PaintProgress,
} from '@/lib/content/feed-image-status'

/**
 * ENG-848 (C3) — "Painting 3 of 5" needs a number the server already holds.
 *
 * A render variant's `image_urls` is written once, when the whole deck is done, so while the slides
 * are being painted every reader saw 0 of N — the feed chip froze at "Drawing 0/5" and the chat had
 * nothing to say for the longest step of the pipeline. This records how many slides have finished
 * on the variant itself, under `render_metadata.paint_progress`, as each one lands.
 *
 * Cheap and harmless by construction:
 *   - one small merge-write per finished slide, coalesced so a burst becomes one write with the
 *     latest count, and never two writes at once from this render;
 *   - a MERGE (read, patch one key, compare-and-set on `updated_at`), never a wholesale write, so
 *     nothing else in `render_metadata` can be dropped;
 *   - written only while the variant is still `rendering` — a finished row is left alone;
 *   - fail-soft: a progress write that fails is logged and forgotten; it can never fail a render.
 *
 * `completeCarouselRenderVariant` replaces `render_metadata` when the render ends, so the key
 * disappears with the render it described.
 */
export { PAINT_PROGRESS_KEY, paintProgressFrom, type PaintProgress }

export type PaintProgressWrite = (progress: PaintProgress) => Promise<void>

export function createPaintProgressReporter(params: {
  client: SupabaseClient
  variantId: string
  total: number
  /** Test seam; defaults to the merge-write on `content_render_variants`. */
  write?: PaintProgressWrite
}) {
  const write: PaintProgressWrite = params.write ?? (async (progress) => {
    await updateCarouselRenderVariantMetadataIf({
      client: params.client,
      variantId: params.variantId,
      buildPatch: (current) => current.status === 'rendering'
        ? { [PAINT_PROGRESS_KEY]: progress }
        : null,
    })
  })
  let done = 0
  let written = 0
  let closed = false
  let inFlight: Promise<void> | null = null

  const drain = async () => {
    while (!closed && written < done) {
      const target = done
      try {
        await write({ done: target, total: params.total })
      } catch (error) {
        console.warn('[render-paint-progress] progress write failed; the render continues', {
          variantId: params.variantId,
          error: error instanceof Error ? error.message : String(error),
        })
      }
      written = target
    }
  }

  return {
    /** Call once per slide that has finished, whatever it finished as. */
    slideFinished(): void {
      if (closed) return
      done = Math.min(done + 1, params.total)
      if (!inFlight) inFlight = drain().finally(() => { inFlight = null })
    },
    /** Stops further writes and waits for the one in flight, so it cannot land after completion. */
    async close(): Promise<void> {
      closed = true
      await inFlight
    },
  }
}
