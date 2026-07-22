/**
 * Chat image attachments (plan 2026-07-22-004, U4) — the shared validation half.
 *
 * An attachment is a TRANSIENT, workspace-scoped upload (`agent-chat-attachments/{workspaceId}/
 * {uuid}.{ext}`) that conditions the CURRENT generation (R12) and expires via the
 * `chat-attachments-cleanup` cron. This module holds the intake rules both the upload Server
 * Action and the chat route enforce, so they cannot drift:
 *
 *   - raster only — SVG is REJECTED (scriptable markup is not a reference image; neither is a
 *     polyglot that sniffs as one format while declaring another). Content-Type is
 *     attacker-controlled, so the SNIFFED magic bytes decide, never the declared type.
 *   - a per-file size cap (the same `MAX_REFERENCE_IMAGE_SIZE` the studio reference path uses)
 *   - a per-turn count cap (each reference is fetch + conditioning time at render)
 */

import { MAX_REFERENCE_IMAGE_SIZE } from '@/lib/ai/ai-image-models'

/** Per-turn cap on chat attachments. Matches the Seedream reference ceiling. */
export const MAX_CHAT_ATTACHMENTS_PER_TURN = 4

/** Per-file size cap — reused from the studio reference path (R14). */
export const MAX_CHAT_ATTACHMENT_BYTES = MAX_REFERENCE_IMAGE_SIZE

export interface SniffedRaster {
  ext: 'png' | 'jpg' | 'gif' | 'webp'
  mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp'
}

/**
 * Identify a raster image by its magic bytes. Returns null for anything else — including SVG,
 * HEIC, AVIF, and every non-image payload. (HEIC/AVIF are rejected on purpose: Seedream's
 * reference fetch does not reliably decode them, and the brand-kit upload path rejects HEIC for
 * the same reason.)
 */
export function sniffRasterImage(buffer: Buffer): SniffedRaster | null {
  if (buffer.length < 12) return null
  const isPNG = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
  if (isPNG) return { ext: 'png', mime: 'image/png' }
  const isJPEG = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff
  if (isJPEG) return { ext: 'jpg', mime: 'image/jpeg' }
  const isGIF = buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x38
  if (isGIF) return { ext: 'gif', mime: 'image/gif' }
  const isWebP =
    buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46 &&
    buffer[8] === 0x57 && buffer[9] === 0x45 && buffer[10] === 0x42 && buffer[11] === 0x50
  if (isWebP) return { ext: 'webp', mime: 'image/webp' }
  return null
}

/** One validated attachment as it travels: route → agent loop → message metadata. */
export interface ChatAttachmentRef {
  /** Normalized `{bucket}/{path}` — already through the workspace reference guard. */
  path: string
  /** Original filename, for the UI chip only. */
  name?: string
}

/**
 * The model-facing annotation for an attached turn (U4). The manifest is how the model learns
 * the paths exist — it forwards them to `generate_full_pipeline.reference_images`, where the
 * executor re-validates against the workspace (the guard is the boundary, not this text). Only
 * the CURRENT turn is annotated: attachments condition the current generation (R12), so history
 * replays plain message content without it.
 */
export function attachmentManifestFor(
  userMessage: string,
  attachments: ChatAttachmentRef[] | undefined,
): string {
  if (!attachments?.length) return userMessage
  const manifest = `[The operator attached ${attachments.length} reference image${
    attachments.length === 1 ? '' : 's'
  }. To condition the next visual generation on them, pass these paths as reference_images to generate_full_pipeline:\n${attachments
    .map((a) => `- ${a.path}`)
    .join('\n')}]`
  const combined = userMessage ? `${userMessage}\n\n${manifest}` : manifest
  return combined || ' '
}
