// Render wait-time estimate for Story Studio shots. The estimate is a comfort
// signal for the user ("~6 min left"), NOT an SLA — numbers are deliberately
// rounded. Shots render two at a time (shared with AI Videos), so the wait is
// driven by queue depth, the per-shot model speed, and that concurrency of 2.
import type { StoryRenderModel } from './model-routing'

// Per-shot wall-clock estimate by model, grounded in our measurements:
// BytePlus Seedance 720p ≈ 90s avg; DashScope (HappyHorse / Wan) R2V/I2V are
// poll-only (no webhook) and run slower ≈ 150–180s.
const RENDER_SECONDS_BY_MODEL: Partial<Record<StoryRenderModel, number>> = {
  'seedance-2-0': 90,
  'wan2.7-r2v': 150,
  'happyhorse-1.1-r2v': 180,
  'happyhorse-1.0-r2v': 180,
}
// Blended fallback when the per-shot model isn't known yet (auto-route).
const DEFAULT_RENDER_SECONDS = 150
const CONCURRENCY = 2

export function perShotRenderSeconds(model?: StoryRenderModel | null): number {
  return (model && RENDER_SECONDS_BY_MODEL[model]) || DEFAULT_RENDER_SECONDS
}

/**
 * Rough wall-clock seconds until all queued + in-flight shots finish.
 * A `rendering` shot is assumed ~half done; queued shots cost a full render;
 * both lanes run in parallel (÷ concurrency). Coarse by design.
 */
export function estimateRenderSeconds(queued: number, rendering: number, secondsPerShot: number): number {
  const workSeconds = (rendering * 0.5 + queued) * secondsPerShot
  return Math.ceil(workSeconds / CONCURRENCY)
}

/** Friendly label: "~6 min", "~1 min", "under a minute". Empty when nothing is pending. */
export function formatRenderEta(seconds: number): string {
  if (seconds <= 0) return ''
  if (seconds < 60) return 'under a minute'
  return `~${Math.round(seconds / 60)} min`
}
