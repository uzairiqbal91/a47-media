/**
 * Canonical shape for a content_output row used across social posting,
 * the publish modal, and ownership verification.
 *
 * All fields are optional except `id` — consumers should use Pick<> or
 * just access the fields they need.
 */
export interface ContentOutputDetails {
  id: string
  run_id?: string | null
  video_url?: string | null
  video_status?: "processing" | "completed" | "failed" | null
  content?: unknown
  carousel_copy?: { slides?: Array<{ content?: Record<string, unknown> }>; caption?: string } | null
  carousel_structure?: Record<string, unknown> | null
  infographic_image?: { image_url?: string } | null
  generated_image_urls?: string[] | null
  hero_image?: { status?: string; image_url?: string } | null
  audio_file?: { file_url?: string; storage_path?: string; mime_type?: string } | null
  /** Research provenance (#provenance): sources copied from the backing article at generation. */
  sources?: Array<{ url: string; title?: string; source_name?: string; published_date?: string }> | null
  /** True when the piece is backed by cited research → publish gate requires sources in the caption. */
  research_derived?: boolean | null
}
