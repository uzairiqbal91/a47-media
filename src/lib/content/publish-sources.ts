/**
 * Publish-time research-source emission + gate.
 *
 * A piece produced from research (content_outputs.research_derived) MUST carry its sources when it
 * publishes: text formats get a full `Sources` footnote appended to the body; non-text
 * (video/graphic/audio) get a compact `Sources:` block fitted to the platform's caption limit. When
 * a research-derived piece has no attachable sources this reports `blocked` and the caller refuses
 * the publish (the hard gate). Source-less creative/user-fact content (research_derived=false)
 * passes through untouched.
 *
 * See docs/plans/2026-07-21-001-feat-research-source-provenance-plan.md.
 */

import {
  normalizeSources,
  formatSourceFootnote,
  formatSourceCaption,
  hasStructuredSourcesBlock,
  platformCaptionLimit,
} from './sources'

export interface SourcedOutput {
  sources?: unknown
  research_derived?: boolean | null
  // Positive media signals used to tell a text output from a video/graphic/audio one.
  carousel_copy?: unknown
  infographic_image?: unknown
  generated_image_urls?: unknown
  audio_file?: unknown
  video_url?: unknown
  video_status?: unknown
}

/** A video/graphic/audio output → caption gets the compact source block; else it's text → footnote. */
function isNonTextOutput(o: SourcedOutput): boolean {
  return !!(
    o.carousel_copy ||
    o.infographic_image ||
    o.audio_file ||
    o.video_url ||
    o.video_status ||
    (Array.isArray(o.generated_image_urls) && o.generated_image_urls.length > 0)
  )
}

export interface CaptionSourcesResult {
  /** The caption to actually publish (base + appended sources, when applicable). */
  caption: string
  /** True when a research-derived piece could not carry its sources — the caller MUST refuse. */
  blocked: boolean
  reason?: string
}

/**
 * Compute the caption that ships, with research sources appended, and the gate decision.
 * `platform` sizes the compact fallback for non-text outputs (X ~280 vs LinkedIn 3000).
 */
export function applyCaptionSources(
  output: SourcedOutput,
  baseCaption: string,
  platform: string | null | undefined
): CaptionSourcesResult {
  // Not research-derived → strict no-op (source-less creative/user-fact content publishes freely).
  if (!output.research_derived) return { caption: baseCaption, blocked: false }

  const sources = normalizeSources(output.sources)
  if (sources.length === 0) {
    // research_derived but no attachable sources — a persistence bug; refuse rather than ship
    // uncited "research" content.
    return { caption: baseCaption, blocked: true, reason: 'this piece is research-derived but has no attachable sources' }
  }

  if (isNonTextOutput(output)) {
    const maxChars = platformCaptionLimit(platform) - baseCaption.length
    const block = formatSourceCaption(sources, { maxChars })
    // Idempotent re-publish: OUR exact rendered block is already present → ship as-is (never
    // double-append). Deduping on the EXACT emitted block — NOT a bare "Sources:" substring — means
    // a fabricated "Sources:" line in the client caption can no longer suppress the real verified
    // block (the bypass that let a research-derived piece ship uncited).
    if (block && baseCaption.includes(block)) return { caption: baseCaption, blocked: false }
    if (!block) {
      return {
        caption: baseCaption,
        blocked: true,
        reason: 'no room in the caption for the required research sources — shorten the caption and retry',
      }
    }
    return { caption: baseCaption + block, blocked: false }
  }

  // Text: full footnote (generous platforms; X's thread splitter carries a long tail). Dedupe on
  // OUR structural `---\nSources:` marker (what the footnote / appendFootnoteToTextContent emit), NOT
  // a bare "Sources:" substring — a fabricated bare "Sources:" line must not suppress the real
  // verified footnote. Matches the WordPress route's structural dedupe.
  if (hasStructuredSourcesBlock(baseCaption)) return { caption: baseCaption, blocked: false }
  return { caption: baseCaption + formatSourceFootnote(sources), blocked: false }
}

/**
 * Existence gate for publish paths that don't build a per-platform caption (the agent's
 * executePublishContent, which only queues posts). Returns a reason string when the piece is
 * research-derived but has no sources persisted; null when publishing may proceed.
 */
export function sourcesGateReason(output: SourcedOutput): string | null {
  if (!output.research_derived) return null
  if (normalizeSources(output.sources).length === 0) {
    return 'this piece is research-derived but has no sources attached — regenerate it so its research sources are captured before publishing'
  }
  return null
}
