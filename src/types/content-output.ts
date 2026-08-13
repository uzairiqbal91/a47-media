import type { ContentClass } from '@/lib/content/content-class'
import type { CarouselQaSnapshot } from '@/lib/content/carousel-qa-snapshot'
import type { CarouselStyleContract } from '@/lib/content/carousel-style-contract'
import type { CarouselRenderVariant } from '@/lib/content/carousel-render-variants'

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
  carousel_copy?: {
    slides?: Array<{
      content?: Record<string, unknown>
      source_content?: Record<string, unknown>
      copy_policy?: Record<string, unknown>
    }>
    caption?: string
    style_contract?: CarouselStyleContract
    render_metadata?: ({ qa_snapshot?: CarouselQaSnapshot } & Record<string, unknown>)
  } | null
  carousel_structure?: Record<string, unknown> | null
  /** `caption` is the graphic's post text (ENG-179 R9) — `extractBestText` reads it, because
   *  `content` is only the `'INFOGRAPHIC_FORMAT'` discriminator. Deliberately a narrow structural
   *  subset of `InfographicImageMetadata` rather than that type itself: this shape is what publish
   *  surfaces actually consume, and requiring its `news_id` / `artifact_id` here would force every
   *  caller and fixture to supply fields none of them read. */
  infographic_image?: { image_url?: string; caption?: string | null } | null
  generated_image_urls?: string[] | null
  render_variants?: CarouselRenderVariant[]
  hero_image?: { status?: string; image_url?: string } | null
  audio_file?: { file_url?: string; storage_path?: string; mime_type?: string } | null
  /** Research provenance (#provenance): sources copied from the backing article at generation. */
  sources?: Array<{ url: string; title?: string; source_name?: string; published_date?: string }> | null
  /** True when the piece is backed by cited research → publish gate requires sources in the caption. */
  research_derived?: boolean | null
  /**
   * Internal content classification (U5 / R14, R21) — what the piece EXPECTS, from server-side state.
   * Read by the Phase-2 publish gate; NEVER rendered to the reader (R15). A missing field on a
   * gate-read select arrives as `undefined` and reads as NULL → the gate must not fail open, so every
   * gate-read select MUST include `content_class`.
   */
  content_class?: ContentClass | null
  /**
   * Row creation time — the Phase-2 publish gate's NULL-class grandfather (KTD6) reads it: a NULL
   * class before the migration ts keeps old behavior, at/after it (or a missing `created_at`) fails
   * closed. Every gate-read select MUST include `created_at` so the grandfather never fails open.
   */
  created_at?: string | null
  /**
   * Editorial review state (`draft` | `approved` | `rejected` | `published`).
   * The workspace/Mission Control publish path gates on it so a staff operator
   * cannot post a client's unapproved piece live — `/api/content-feed/[id]/publish`
   * already enforces the same rule. Only selected on workspace-scoped reads.
   */
  review_status?: string | null
  /**
   * Owning client workspace, or NULL for a self-serve piece. Server-owned, so
   * the publish approval gate keys on THIS rather than on a request field a
   * caller could omit to route around the check.
   */
  client_workspace_id?: string | null
}
