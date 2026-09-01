import type { ContentClass } from '@/lib/content/content-class'
import type { ArticleRequirementsCheckRecord } from '@/lib/content/article-requirements'
import type { ArticleRequirementsStatus } from '@/lib/content/article-requirements-flag'
import type { WritingRuleCheck, WritingRuleStatus } from '@/lib/content/writing-rule-flag'
import type { GuidelineCheckRecord, GuidelineVerdict } from '@/lib/content/guideline-verdict'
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
   * §15 compliance verdict (U5 / R12) — server-managed, written by the generation pipeline.
   *
   * `violated` and `stale_after_violation` REFUSE at every publish surface. A missing field on a
   * gate-read select arrives as `undefined`, reads as NULL, and PUBLISHES — behind the double cast
   * in `verify-ownership.ts` that makes the omission invisible to `tsc` and to every test. Every
   * gate-read select MUST name `guideline_verdict`, `guideline_verdict_body_hash` and
   * `created_at`. This is the same warning `content_class` carries, for the same reason, on the
   * same rows.
   */
  guideline_verdict?: GuidelineVerdict | null
  /**
   * sha256 over `<id>\n<judged body>` (KTD13). The gate honours `guideline_verdict` only while
   * this still matches the current body, which is what stops an owner swapping the text over
   * PostgREST and keeping a `compliant` verdict. MUST be on every gate-read select.
   */
  guideline_verdict_body_hash?: string | null
  /** The diagnostic record behind the verdict. Read by the counts surface, never by the gate. */
  guideline_check?: GuidelineCheckRecord | null
  /**
   * ENG-326 — what the article-requirements arm concluded about this piece. Server-managed.
   *
   * ⚠ THE OPPOSITE INSTRUCTION TO ITS NEIGHBOURS ABOVE. `content_class` and `guideline_verdict` must
   * be on EVERY gate-read select, because a missing field reads as NULL and fails open at a publish
   * gate. This field must be on NONE of them: `repair_failed` says a piece shipped with a known
   * structure violation and asks a human to look (R8, KD3). No publish surface may read it — there
   * is no clearance path, so a refusal here could never be cleared.
   *
   * Selected by `/api/content-feed` for the badge and its filter, and by
   * `/api/content-feed/[id]/detail` for the attention panel (ENG-370). Both are DISPLAY reads and
   * both are named in the allowlist test; neither decides anything.
   */
  article_requirements_status?: ArticleRequirementsStatus | null
  /** The record behind the status: violations, which arm refused, and the refused candidate text. */
  article_requirements_check?: ArticleRequirementsCheckRecord | null
  /**
   * ENG-371 — what the writing-rule counter measured on the body that shipped. Server-managed.
   *
   * ⚠ THE SAME OPPOSITE INSTRUCTION as the two fields above, and for the same reason. `flagged`
   * says a piece shipped breaching a cap or source minimum its client confirmed, and asks a human
   * to look (R4). No publish surface may read it: there is no clearance path, so a refusal here
   * could never be cleared, and the ENG-326 incident is the standing evidence for what a refusing
   * length arm costs — three destroyed client articles in thirteen minutes.
   *
   * A SECOND pair rather than more values on `article_requirements_status`: that arm counts
   * paragraph words for the few workspaces holding a five-control confirmation, this one counts
   * words per sentence, sentences per paragraph and independent sources for every workspace that
   * confirmed them. Selected by `/api/content-feed` alone.
   */
  writing_rule_status?: WritingRuleStatus | null
  /** The record behind it: each breach with its measured value, the confirmed limit and the text. */
  writing_rule_check?: WritingRuleCheck | null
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
