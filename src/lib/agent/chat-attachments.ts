/**
 * Chat attachments (plan 2026-07-22-004, U4; video added by ENG-566) — the shared validation half.
 *
 * An attachment is a TRANSIENT, workspace-scoped upload (`{bucket}/{workspaceId}/{uuid}.{ext}`)
 * that conditions the CURRENT generation (R12) and expires via the `chat-attachments-cleanup` cron.
 * This module holds the intake rules every writer enforces, so they cannot drift:
 *
 *   - IMAGES: raster only — SVG is REJECTED (scriptable markup is not a reference image; neither is
 *     a polyglot that sniffs as one format while declaring another). Content-Type is
 *     attacker-controlled, so the SNIFFED magic bytes decide, never the declared type.
 *   - VIDEO: the same posture, one bucket over. MP4/MOV (ISO base media) and WebM, sniffed from the
 *     first bytes, never from the declared type.
 *   - a per-file size cap (images: the studio reference ceiling; video: {@link MAX_CHAT_VIDEO_BYTES})
 *   - a per-turn count cap (each reference is fetch + conditioning time at render)
 */

import { MAX_REFERENCE_IMAGE_SIZE } from '@/lib/ai/ai-image-models'
// The LEAF bucket module, never `workspace-references` — that one reaches `node:crypto` through
// `mirror-images`, and this file is imported by the `'use client'` composer.
import { isDocumentAttachmentPath, isVideoAttachmentPath } from '@/lib/workspace/storage-buckets'
import { CHAT_DOCUMENT_MAX_PAGES, CHAT_DOCUMENT_MAX_TEXT_BYTES, CHAT_DOCUMENT_TEXT_LIMIT_LABEL } from './chat-document-limits'

/** Per-turn cap on chat attachments. Matches the Seedream reference ceiling. */
export const MAX_CHAT_ATTACHMENTS_PER_TURN = 4

/** Per-file size cap — reused from the studio reference path (R14). */
export const MAX_CHAT_ATTACHMENT_BYTES = MAX_REFERENCE_IMAGE_SIZE

/**
 * Per-file cap for an uploaded VIDEO (ENG-566 / plan D11).
 *
 * 200 MB is about fifteen minutes at a normal social export bitrate, which is the length the agent
 * will watch. It is a deliberate stop short of the 500 MB Andre asked about: a single-shot
 * `uploadToSignedUrl` PUT has no resume, and half a gigabyte over hotel wifi fails at minute nine
 * with nothing to show. Raising it means adding resumable uploads, which is its own change.
 *
 * The bucket's own `file_size_limit` is the cap that BINDS — this constant is what the client and
 * the route refuse against so the operator gets a sentence instead of a bare 413.
 */
export const MAX_CHAT_VIDEO_BYTES = 200 * 1024 * 1024

/**
 * The videos the chat takes, as browsers label them, and the extension each is stored under. It must
 * match the `agent-chat-video` bucket's `allowed_mime_types` on both environments: offering a type the
 * bucket refuses turns into a raw storage error at the upload. `video/quicktime` is an iPhone's
 * `.mov` (ENG-840); its bytes are ISO base media and are sniffed like an MP4 at finalize.
 */
export const CHAT_VIDEO_TYPES: Readonly<Record<string, 'mp4' | 'webm' | 'mov'>> = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
}
const CHAT_VIDEO_TYPE_BY_EXT = new Map<string, string>(Object.entries(CHAT_VIDEO_TYPES).map(([type, ext]) => [ext, type]))
/** The picker's `accept` list for videos, from the same table: types, then extensions for untyped files. */
export const CHAT_VIDEO_ACCEPT = [...Object.keys(CHAT_VIDEO_TYPES), ...[...CHAT_VIDEO_TYPE_BY_EXT.keys()].map((ext) => `.${ext}`)].join(',')

/** The stored extension for a declared chat video type, or null. Own keys only: never `constructor`. */
export function chatVideoExtension(type: string): 'mp4' | 'webm' | 'mov' | null {
  return Object.hasOwn(CHAT_VIDEO_TYPES, type) ? CHAT_VIDEO_TYPES[type] : null
}

/**
 * The type to declare for a video the operator picked: the browser's own when it is one of ours, or
 * the one its extension names — a `.mov` often arrives untyped (Windows) or oddly typed (Android and
 * cloud drives: `application/octet-stream`, `video/x-quicktime`). Null when it is not a chat video.
 * The bytes are sniffed at finalize either way, so a name alone never makes a file a video.
 */
export function chatVideoContentType(name: string, type: string): string | null {
  const declared = type.split(';')[0].trim().toLowerCase()
  if (chatVideoExtension(declared)) return declared
  const dot = name.lastIndexOf('.')
  return dot > 0 ? CHAT_VIDEO_TYPE_BY_EXT.get(name.slice(dot + 1).toLowerCase()) ?? null : null
}

/**
 * ENG-978 — a PDF or Word report the operator attaches. Client-safe half: the types, the caps and the
 * picker's accept list. Sniffing and text extraction are server-only (`chat-documents.ts`), so no
 * parser reaches the composer's bundle.
 */
export type ChatDocumentKind = 'pdf' | 'docx'

/** The documents the chat takes, as browsers label them. Must match the `agent-chat-documents` bucket. */
export const CHAT_DOCUMENT_TYPES: Readonly<Record<string, ChatDocumentKind>> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
}
const CHAT_DOCUMENT_TYPE_BY_EXT = new Map<string, string>(Object.entries(CHAT_DOCUMENT_TYPES).map(([type, ext]) => [ext, type]))
/** The picker's `accept` list for documents: types, then extensions for untyped files. */
export const CHAT_DOCUMENT_ACCEPT = [...Object.keys(CHAT_DOCUMENT_TYPES), '.pdf', '.docx'].join(',')

/**
 * Per-file cap for an attached document. A report with photos runs to a few MB; 20 MB covers a long
 * annual report while staying a single upload. The bucket's own `file_size_limit` is what binds.
 */
export const MAX_CHAT_DOCUMENT_BYTES = 20 * 1024 * 1024
export { CHAT_DOCUMENT_MAX_PAGES, CHAT_DOCUMENT_MAX_TEXT_BYTES, CHAT_DOCUMENT_TEXT_LIMIT_LABEL }

/**
 * The type to declare for a document the operator picked: the browser's own when it is one of ours, or
 * the one its extension names (a file from a cloud drive often arrives untyped). Null when it is not a
 * chat document. The bytes are sniffed at finalize either way.
 */
export function chatDocumentContentType(name: string, type: string): string | null {
  const declared = type.split(';')[0].trim().toLowerCase()
  if (Object.hasOwn(CHAT_DOCUMENT_TYPES, declared)) return declared
  const dot = name.lastIndexOf('.')
  return dot > 0 ? CHAT_DOCUMENT_TYPE_BY_EXT.get(name.slice(dot + 1).toLowerCase()) ?? null : null
}

/** The stored extension for a declared chat document type, or null. Own keys only. */
export function chatDocumentExtension(type: string): ChatDocumentKind | null {
  return Object.hasOwn(CHAT_DOCUMENT_TYPES, type) ? CHAT_DOCUMENT_TYPES[type] : null
}

/** What the attach button and a refused file both say the chat takes. */
export const CHAT_ACCEPTED_FILES_SENTENCE =
  'a PNG, JPEG, WebP or GIF image, an MP4, MOV or WebM video, or a PDF or Word (.docx) report'

/**
 * What the operator reads when storage refuses the browser's direct video upload: a refused TYPE is
 * named plainly (the bucket and the picker have drifted apart, and a retry would repeat it); anything
 * else — too big, an expired upload link — is storage's own words, which already say what to do.
 */
export function directUploadFailureMessage(raw: string): string {
  return /mime type \S+ is not supported|invalid_mime_type/i.test(raw) ? uploadFailureMessage(raw) : raw
}

export interface SniffedVideo {
  ext: 'mp4' | 'webm'
  mime: 'video/mp4' | 'video/webm'
}

/**
 * What a phone or a desktop editor actually produces. Sniffed, never taken from the header.
 *
 * Moved here from the ENG-534 footage route (it was the only copy, and this is now the second
 * caller). MOV and M4V are ISO base media too, so they sniff as the MP4 family — the container is
 * what ffmpeg and Gemini read, not the extension the operator's file had. (The chat stores a `.mov`
 * under its own name and type since ENG-840; the sniff only proves it is a video.)
 */
const VIDEO_SIGNATURES: { ext: SniffedVideo['ext']; mime: SniffedVideo['mime']; test: (b: Buffer) => boolean }[] = [
  {
    // ISO base media (MP4 / MOV / M4V): `....ftyp` at offset 4 — or, for an older QuickTime `.mov`
    // with no `ftyp`, another first atom, whose size must then be a real box size so a text file
    // that happens to say "wide" or "free" there is not taken for a video (ENG-840).
    ext: 'mp4',
    mime: 'video/mp4',
    test: (b) => b.length > 12 && (b.subarray(4, 8).toString('latin1') === 'ftyp' || isQuickTimeFirstAtom(b)),
  },
  {
    ext: 'webm',
    mime: 'video/webm',
    test: (b) => b.length > 4 && b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  },
]

/** QuickTime's other first atoms, for a `.mov` with no `ftyp`. */
const QUICKTIME_FIRST_ATOMS = new Set(['moov', 'mdat', 'wide', 'free', 'skip', 'pnot'])
/** Larger than any chat video; four printable ASCII bytes read as a size are always above this. */
const MAX_FIRST_ATOM_BYTES = 256 * 1024 * 1024

function isQuickTimeFirstAtom(b: Buffer): boolean {
  if (!QUICKTIME_FIRST_ATOMS.has(b.subarray(4, 8).toString('latin1'))) return false
  const size = b.readUInt32BE(0)
  // 0 = runs to the end of the file, 1 = a 64-bit size follows; otherwise a header's own bytes at least.
  return size === 0 || size === 1 || (size >= 8 && size <= MAX_FIRST_ATOM_BYTES)
}

/** Identify a video container by its magic bytes. Null for anything else, including every image. */
export function sniffVideo(buffer: Buffer): SniffedVideo | null {
  for (const signature of VIDEO_SIGNATURES) {
    if (signature.test(buffer)) return { ext: signature.ext, mime: signature.mime }
  }
  return null
}

/**
 * Identify a WAV or MP3 by its magic bytes (moved from the dashboard's audio upload route for
 * ENG-831, its second caller). An M4A is an MP4 box, so it sniffs as a video: only probing its
 * streams can tell the two apart.
 */
export function sniffAudio(buf: Uint8Array): 'audio/wav' | 'audio/mpeg' | null {
  if (buf.length < 12) return null
  // WAV: RIFF....WAVE
  if (buf[0] === 0x52 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x46 &&
      buf[8] === 0x57 && buf[9] === 0x41 && buf[10] === 0x56 && buf[11] === 0x45) return 'audio/wav'
  // MP3: ID3 tag
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return 'audio/mpeg'
  // MP3: sync word (0xFF followed by 0xE0+ mask)
  if (buf[0] === 0xFF && (buf[1] & 0xE0) === 0xE0) return 'audio/mpeg'
  return null
}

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
    return 'Attachments aren’t set up on this deployment — the storage bucket is missing. Retrying won’t help; this needs a fix from the team.'
  }
  // A wrong or expired service key. Also not retryable, and also not the operator's fault.
  if (m.includes('invalid compact jws') || m.includes('jwt') || m.includes('unauthorized')) {
    return 'Storage refused the upload — this deployment’s credentials are wrong. Retrying won’t help; this needs a fix from the team.'
  }
  // The bucket's type list refused the file (it and the picker have drifted apart). Saying so is
  // what makes the drift visible; "try again" would only repeat it (ENG-840).
  if (/mime type \S+ is not supported|invalid_mime_type/.test(m)) {
    return 'Storage on this deployment doesn’t accept this type of file yet. Retrying won’t help; this needs a fix from the team.'
  }
  return 'Upload failed — try again. If it keeps failing it’s a problem on our side, not with your file.'
}

/** One validated attachment as it travels: route → agent loop → message metadata. */
export interface ChatAttachmentRef {
  /** Normalized `{bucket}/{path}` — already through the workspace reference guard. */
  path: string
  /** Original filename, for the UI chip only. */
  name?: string
}

/**
 * ENG-841 — the words an attachment-only message is sent and stored with. The composer's bubble and
 * the chat route's instruction must match (the end-of-turn refetch pairs rows by text), so both read
 * them here. A picture-only message keeps its original wording, so older history still pairs.
 */
export function attachmentOnlyMessage(attachments: ReadonlyArray<{ path?: string }>): string {
  const videos = attachments.filter((a) => isVideoAttachmentPath(a.path ?? '')).length
  const documents = attachments.filter((a) => isDocumentAttachmentPath(a.path ?? '')).length
  const images = attachments.length - videos - documents
  const parts = [
    ...(documents ? [`${documents} document${documents === 1 ? '' : 's'}`] : []),
    ...(videos ? [`${videos} video${videos === 1 ? '' : 's'}`] : []),
    ...(images || (!videos && !documents) ? [`${images} reference image${images === 1 ? '' : 's'}`] : []),
  ]
  return `Attached ${parts.join(' and ')}.`
}

/**
 * How long a chat attachment stays usable: the `chat-attachments-cleanup` cron deletes the object
 * about 24h after upload, so an older reference is a path to nothing. Carrying one forward would
 * hand the model a dead path and turn a stale attachment into a failed generation.
 */
export const CHAT_ATTACHMENT_CARRY_TTL_MS = 24 * 60 * 60 * 1000

/**
 * The model-facing annotation for an attached turn (U4, then the conversation-carry fix).
 *
 * WHY THE CARRY EXISTS. Attachments used to be annotated on the CURRENT turn only, and the stored
 * history row is the operator's plain text — the path was never written anywhere the next turn
 * could read. So the natural two-step ("what does this say?" … "now make a carousel in this
 * style") left the model with no path on the second turn, and it INVENTED one. The guard rejected
 * the invention, `generate_full_pipeline` threw, and the agent then quietly regenerated without the
 * reference and described the result as being in that style. Verified on prod 2026-08-30, workspace
 * Myco Sports, conversation 0d1ef204: turn one carried the attachment, turn two carried none, and
 * no stored message in the workspace contained the real path.
 *
 * The two affordances the manifest names — `read_attachment` to LOOK, `reference_images` to STYLE —
 * are unchanged. What is new is `carried`: the same paths, marked as coming from earlier in the
 * conversation rather than from this message. The wording matters, because the model must not tell
 * the operator they just attached something they did not.
 *
 * In neither case is an image a SOURCE: a vision read is not a fetched page.
 */
export function attachmentManifestFor(
  userMessage: string,
  attachments: ChatAttachmentRef[] | undefined,
  /** True when these paths came from an EARLIER turn in this conversation, not this message. */
  carried = false,
): string {
  if (!attachments?.length) return userMessage
  // ENG-566 — a video is named as a video and routed to `watch_video`. Kept as a SPLIT rather than a
  // widened wording because the two affordances differ: an image can style a generation, a video
  // cannot, and a manifest that calls an MP4 a "reference image" is how one ends up in
  // `reference_images` and fails at the image model with nothing saying why.
  const videos = attachments.filter((a) => isVideoAttachmentPath(a.path))
  const documents = attachments.filter((a) => isDocumentAttachmentPath(a.path))
  const images = attachments.filter((a) => !isVideoAttachmentPath(a.path) && !isDocumentAttachmentPath(a.path))
  const pathList = (list: ChatAttachmentRef[]) => list.map((a) => `- ${a.path}`).join('\n')

  const blocks: string[] = []
  if (images.length > 0) {
    const count = images.length
    const noun = `image${count === 1 ? '' : 's'}`
    const lead = carried
      ? `[Still in play from earlier in this conversation: ${count} reference ${noun} the operator attached before. They did NOT attach anything to this message — do not say they did.`
      : `[The operator attached ${count} reference ${noun} to this message.`
    blocks.push(`${lead} These are the workspace paths:\n${pathList(images)}
To LOOK AT one — describe it, or read text in it — call read_attachment with its path. To condition a visual generation on them, pass these paths as reference_images to generate_full_pipeline. When the operator says one is the LOGO to show on the piece, pass that path as logo_image instead (never as reference_images or slide_photos).
USE THESE EXACT PATHS. Never invent, guess, shorten or reconstruct a path, and never pass a filename, a URL or a description in their place — a path that is not on this list is refused and the generation fails. If you need a reference and none is listed, ask the operator to attach one.
What you read from an image is context only: it is never a citable source.]`)
  }
  if (videos.length > 0) {
    const count = videos.length
    const noun = `video${count === 1 ? '' : 's'}`
    const lead = carried
      ? `[Still in play from earlier in this conversation: ${count} ${noun} the operator attached before. They did NOT attach anything to this message — do not say they did.`
      : `[The operator attached ${count} ${noun} to this message.`
    blocks.push(`${lead} These are the workspace paths:\n${pathList(videos)}
To WATCH one — transcript, what is on screen, how it is cut — call watch_video with its path (not its url). A video is NEVER passed as reference_images and cannot be read with read_attachment.
USE THESE EXACT PATHS. Never invent, guess, shorten or reconstruct a path. What you watch is context only: it is never a citable source.]`)
  }

  if (documents.length > 0) {
    // ENG-978 — a report is the operator's own material: read with read_attachment, made into content
    // through operator_copy (the own-copy path), never researched over and never cited.
    const count = documents.length
    const noun = `document${count === 1 ? '' : 's'} (a PDF or Word report)`
    const lead = carried
      ? `[Still in play from earlier in this conversation: ${count} ${noun} the operator attached before. They did NOT attach anything to this message — do not say they did.`
      : `[The operator attached ${count} ${noun} to this message.`
    const named = documents
      .map((a) => `- ${a.path}${a.name ? ` (${a.name.replace(/[\n\r\[\]]/g, ' ').slice(0, 120)})` : ''}`)
      .join('\n')
    blocks.push(`${lead} These are the workspace paths:\n${named}
To READ one — what it says, its figures — call read_attachment with its path (free). It returns the text page by page: the first ${CHAT_DOCUMENT_MAX_PAGES} pages at most, up to ${CHAT_DOCUMENT_TEXT_LIMIT_LABEL}, and it says when it stopped short — then tell the operator which part you read. Never claim to have read a part it did not return.
The document is the OPERATOR'S OWN MATERIAL, like copy they pasted. To make a CAROUSEL from it, read it first, then call generate_full_pipeline (modality "carousel") with operator_copy set to the passage the piece is built from, copied VERBATIM from what read_attachment returned (up to 6,000 characters; never summarised, reworded or stitched together with your own words) — straight away: do NOT call research_topic or search the web for it unless the operator asks you to research it. Its figures are the piece's figures. Only a carousel can be made straight from a report today: for any other format (an article, a script, an image), say so and ask the operator whether to make a carousel instead or to research the topic — never research it without asking.
USE THESE EXACT PATHS. A document is never passed as reference_images, slide_photos or logo_image, and what you read from it is the operator's material, not a fetched page: never list it as a source.]`)
  }

  const manifest = blocks.join('\n\n')
  const combined = userMessage ? `${userMessage}\n\n${manifest}` : manifest
  return combined || ' '
}

/**
 * Which attachments this turn should see: the ones on THIS message if there are any, otherwise the
 * most recent set from earlier in the conversation — "the rest of that chat", until a different
 * image is attached, which is what re-attaching does by taking precedence here.
 *
 * `priorUploadedAt` gates the carry on the cleanup cron's TTL rather than probing storage: a
 * per-turn existence check would cost a round trip on every message to prevent a failure the
 * generation path already reports clearly.
 */
export function attachmentsForTurn(input: {
  current: ChatAttachmentRef[] | undefined
  prior: ChatAttachmentRef[] | undefined
  priorUploadedAt?: string | number | Date | null
  now?: number
}): { attachments: ChatAttachmentRef[]; carried: boolean } {
  if (input.current?.length) return { attachments: input.current, carried: false }
  if (!input.prior?.length || input.priorUploadedAt == null) {
    return { attachments: [], carried: false }
  }
  const uploadedAt = new Date(input.priorUploadedAt).getTime()
  if (!Number.isFinite(uploadedAt)) return { attachments: [], carried: false }
  const age = (input.now ?? Date.now()) - uploadedAt
  // A negative age (clock skew between the API and the database) is not a reason to drop a
  // reference the operator can plainly see in the scrollback.
  if (age > CHAT_ATTACHMENT_CARRY_TTL_MS) return { attachments: [], carried: false }
  return { attachments: input.prior, carried: true }
}
