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

/**
 * Why the upload failed, in words the operator can act on.
 *
 * Every cause used to collapse into `Upload failed — try again`, and on 2026-08-30 that one
 * sentence cost a reviewer an hour: the real fault was that `agent-chat-attachments` did not exist
 * on the preview environment at all. "Try again" is not merely unhelpful there, it is WRONG — it
 * names a remedy that cannot work and points suspicion at the operator's file. An error that
 * misdirects is worse than one that admits it does not know.
 *
 * So the only distinction this makes is the only one the operator can act on: **is this my file,
 * our deployment, or is it worth retrying?** The raw vendor text stays in the server log and never
 * reaches the toast — it is confusing, and it is not ours to render.
 */
export function uploadFailureMessage(raw: string | undefined): string {
  const m = (raw || '').toLowerCase()
  // Storage says this when the bucket is absent. It is deployment state, not a bad file: buckets
  // are created BY HAND in the dashboard (`supabase/migrations/` is public-schema-only), so one can
  // be missing on a preview or a rebuilt environment while production is perfectly fine.
  if (m.includes('bucket not found') || m.includes('bucket_not_found')) {
    return 'Image attachments aren’t set up on this deployment — the storage bucket is missing. Retrying won’t help; this needs a fix from the team.'
  }
  // A wrong or expired service key. Also not retryable, and also not the operator's fault.
  if (m.includes('invalid compact jws') || m.includes('jwt') || m.includes('unauthorized')) {
    return 'Storage refused the upload — this deployment’s credentials are wrong. Retrying won’t help; this needs a fix from the team.'
  }
  return 'Upload failed — try again. If it keeps failing it’s a problem on our side, not with your image.'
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
 * the paths exist. Only the CURRENT turn is annotated: attachments condition the current
 * generation (R12), so history replays plain message content without it.
 *
 * It names BOTH affordances, because they are different jobs and the model has to choose:
 *
 *   - LOOK at the image — `read_attachment`, which signs the object and runs a vision read.
 *     This is what answers "what does this screenshot say?".
 *   - STYLE a generation on it — forward the path to `generate_full_pipeline.reference_images`,
 *     where the executor re-validates against the workspace.
 *
 * In both cases the guard is the boundary, not this text. And in neither case is the image a
 * SOURCE: a vision read is not a fetched page, so the manifest says so here too — the one place
 * the model is guaranteed to read on an attached turn.
 */
export function attachmentManifestFor(
  userMessage: string,
  attachments: ChatAttachmentRef[] | undefined,
): string {
  if (!attachments?.length) return userMessage
  const manifest = `[The operator attached ${attachments.length} reference image${
    attachments.length === 1 ? '' : 's'
  }, at these workspace paths:\n${attachments
    .map((a) => `- ${a.path}`)
    .join('\n')}\nTo LOOK AT one — describe it, or read text in it — call read_attachment with its path. To condition the next visual generation on them instead, pass these paths as reference_images to generate_full_pipeline. What you read from an image is context only: it is never a citable source.]`
  const combined = userMessage ? `${userMessage}\n\n${manifest}` : manifest
  return combined || ' '
}
