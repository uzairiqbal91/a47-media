/**
 * Supabase query result utilities.
 *
 * Supabase relations may return arrays or single objects depending on
 * relationship type (1:1 vs 1:many) and PostgREST behavior.
 * These utilities normalize the result shape.
 */

/** Normalize Supabase relation result — returns single item or null. */
export function firstOrSelf<T>(val: T | T[] | null | undefined): T | null {
  if (val == null) return null
  return Array.isArray(val) ? val[0] ?? null : val
}

// ─── Typed interfaces for common Supabase join shapes ───

export interface LensVersionRow {
  id: string
  version_number: number
  json_payload: Record<string, unknown> | null
  /** `is_current` is scoped per (lens_id, lens_type), so one lens can carry up to three
   *  `is_current = true` rows (qa/sample/master) — a pure `is_current` filter is non-unique. */
  is_current?: boolean | null
  /** Only ever true for master lenses; used to pick the definitive-current version deterministically. */
  is_definitive?: boolean | null
}

export interface LensWithVersions {
  id: string
  name: string
  lens_versions: LensVersionRow | LensVersionRow[]
}

export interface BrandKitRow {
  id: string
  colors: Record<string, string> | null
  color_overrides?: Record<string, string> | null
  guidelines: string | null
  avatar_url: string | null
}

export interface FormatSpecRow {
  name: string
  spec_name: string
}

export interface NewsRow {
  title: string
  summary: string | null
  image_scrape_url: string | null
}

/** OpenRouter chat completion response (non-streaming). */
export interface OpenRouterChatResponse {
  choices?: Array<{
    message?: {
      content?: string
      tool_calls?: Array<{
        id: string
        type: 'function'
        function: { name: string; arguments: string }
      }>
    }
  }>
}
