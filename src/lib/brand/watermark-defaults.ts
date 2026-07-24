/**
 * Watermark defaults + config builder — the single source of truth for the per-client source-image
 * watermark ("Show watermark on source images", ported from NewsroomOS). Kept in a dependency-free
 * leaf module (no `sharp`, no server-only imports) so it can be shared by:
 *   - `hero-image.ts` (server, applies the bar via sharp/satori),
 *   - `watermark-settings.ts` (server, parse/serialize the persisted jsonb), and
 *   - `WatermarkSection.tsx` (`'use client'`, the Brand-tab form).
 *
 * Having ONE copy of the default values (white bar, 0.85 opacity, grey text) prevents the three call
 * sites from drifting apart.
 */

export interface WatermarkConfig {
  enabled: boolean
  /** Bar text — the masthead name or URL. Empty → the bar is skipped entirely (no empty bar). */
  text: string
  /** Bar fill hex (e.g. `#ffffff`). */
  barColor: string
  /** Bar opacity 0–1 (e.g. `0.85`) so the photo faintly shows through. */
  barOpacity: number
  /** Text hex (e.g. `#626060`). */
  textColor: string
}

/** Defaults mirror the NewsroomOS client-settings defaults (white bar, 0.85 opacity, grey text). */
export const DEFAULT_WATERMARK: Omit<WatermarkConfig, 'text'> = {
  enabled: true,
  barColor: '#FFFFFF',
  barOpacity: 0.85,
  textColor: '#626060',
}

/** Build a WatermarkConfig from a brand name + optional per-client overrides. */
export function watermarkConfigFor(
  brandName: string,
  overrides?: Partial<WatermarkConfig>,
): WatermarkConfig {
  return {
    ...DEFAULT_WATERMARK,
    text: brandName,
    ...overrides,
  }
}
