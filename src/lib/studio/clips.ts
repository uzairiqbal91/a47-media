/**
 * ENG-831 — video and sound clips someone adds as Seedance 2.5 references.
 *
 * A clip goes from the browser straight to storage, because a function's request body caps at
 * 4.5 MB. It lands under `incoming/`, never beside a saved asset, so the finalize step can only ever
 * read, convert or delete a file this person has just uploaded. There it is converted once:
 * Higgsfield's file store takes MP4 video and WAV sound only.
 *
 * A picture over 4 MB takes the same way (ENG-838): it is not converted, only checked and kept as
 * any uploaded picture is.
 *
 * Pure rules here, with no server imports (the browser uses them too), so they can be tested
 * without storage or ffmpeg; the work, including the byte sniff, is in `storage.ts`.
 */

import type { StudioAssetKind } from './types'

export type ClipKind = Extract<StudioAssetKind, 'video' | 'audio'>

const MB = 1024 * 1024

/** What a phone or an editor makes, as the browser labels it. The bytes are sniffed and probed anyway. */
const CLIP_TYPES: Record<string, { kind: ClipKind; ext: string }> = {
  'video/mp4': { kind: 'video', ext: 'mp4' },
  'video/quicktime': { kind: 'video', ext: 'mov' },
  'video/x-m4v': { kind: 'video', ext: 'm4v' },
  'video/webm': { kind: 'video', ext: 'webm' },
  'audio/mpeg': { kind: 'audio', ext: 'mp3' },
  'audio/mp3': { kind: 'audio', ext: 'mp3' },
  'audio/wav': { kind: 'audio', ext: 'wav' },
  'audio/x-wav': { kind: 'audio', ext: 'wav' },
  'audio/wave': { kind: 'audio', ext: 'wav' },
  'audio/mp4': { kind: 'audio', ext: 'm4a' },
  'audio/x-m4a': { kind: 'audio', ext: 'm4a' },
}

/** Before converting: a 30 s phone clip at a high bitrate is well under 50 MB. */
export const CLIP_MAX_BYTES: Record<ClipKind, number> = { video: 50 * MB, audio: 25 * MB }
/** Higgsfield uses up to 30 s of each kind of reference in total, so one clip can use all of it. */
export const CLIP_MAX_SECONDS = 30
export const CLIP_MIN_SECONDS = 1

/** The file picker's `accept` list for one kind of clip, from the same table the server checks. */
export function clipAcceptTypes(kind: ClipKind): string {
  const entries = Object.entries(CLIP_TYPES).filter(([, t]) => t.kind === kind)
  return [...entries.map(([mime]) => mime), ...new Set(entries.map(([, t]) => `.${t.ext}`))].join(',')
}

export function clipUploadType(contentType: unknown): { kind: ClipKind; ext: string } | null {
  if (typeof contentType !== 'string') return null
  return CLIP_TYPES[contentType.split(';')[0].trim().toLowerCase()] ?? null
}

const TYPE_BY_EXT: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/x-m4v',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  m4a: 'audio/x-m4a',
}

/**
 * The type to declare for a clip: the browser's, or, when it left it blank (common on Windows for
 * M4V and M4A), the one its extension names. Null when neither is a clip type.
 */
export function clipContentType(name: string, type: string): string | null {
  if (clipUploadType(type)) return type
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  return TYPE_BY_EXT[ext] ?? null
}

/**
 * The pictures Studio keeps, as browsers label them (older ones say image/jpg or image/pjpeg); the
 * bytes are sniffed by sharp anyway, so a label only picks the path, never the verdict.
 */
const PICTURE_TYPES: Record<string, string> = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/pjpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' }
const PICTURE_TYPE_BY_EXT: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
/** Picture kinds Studio never keeps, named so a blank browser type is still refused before the upload. */
const REFUSED_PICTURE_TYPE_BY_EXT: Record<string, string> = { heic: 'image/heic', heif: 'image/heif', gif: 'image/gif', avif: 'image/avif' }
const PICTURE_EXTS = [...new Set(Object.values(PICTURE_TYPES))]
export const PICTURE_MAX_BYTES = 25 * MB
/** A picture bigger than this goes straight to storage: the upload route's body caps at 4.5 MB, form included. */
export const DIRECT_PICTURE_ABOVE_BYTES = 4 * MB

export function pictureUploadType(contentType: unknown): { ext: string } | null {
  if (typeof contentType !== 'string') return null
  const ext = PICTURE_TYPES[contentType.split(';')[0].trim().toLowerCase()]
  return ext ? { ext } : null
}

/**
 * The type to declare for a picture sent straight to storage: the browser's, the one its extension
 * names, or JPEG when the browser gave none, since the finalize step sniffs the bytes either way.
 * Only a picture type Studio never keeps (HEIC, GIF) is declared as it is, to be refused plainly.
 */
export function pictureContentType(name: string, type: string): string {
  // The bucket takes image/jpeg, not image/jpg or image/pjpeg: always declare the plain type.
  const known = pictureUploadType(type)
  if (known) return PICTURE_TYPE_BY_EXT[known.ext]
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  const byName = PICTURE_TYPE_BY_EXT[ext] ?? REFUSED_PICTURE_TYPE_BY_EXT[ext]
  if (byName) return byName
  return /^image\//.test(type) ? type : 'image/jpeg'
}

export function incomingClipPath(userId: string, ext: string, id: string = crypto.randomUUID()): string {
  return `incoming/${userId}/${id}.${ext}`
}

const INCOMING_EXTS = [...new Set([...Object.values(CLIP_TYPES).map((t) => t.ext), ...PICTURE_EXTS])]
const INCOMING_PATH = new RegExp(`^incoming/([0-9a-f-]{36})/([0-9a-f-]{36})\\.(${INCOMING_EXTS.join('|')})$`)

/** Whether an upload the person sent straight to storage is a picture rather than a clip (ENG-838). */
export function isIncomingPicture(path: string): boolean {
  return PICTURE_EXTS.includes(path.split('.').pop() ?? '')
}

/** Where a finalized upload with this id can have been saved: a clip as MP4 or WAV, a picture as JPEG or WebP. */
export function savedUploadPaths(userId: string, id: string): string[] {
  return ['mp4', 'wav', ...PICTURE_EXTS].map((ext) => `uploads/${userId}/${id}.${ext}`)
}

/**
 * The clip this person may finalize: exactly the shape the sign route minted, in their own folder.
 * The caller supplies the string and a failed finalize DELETES it, so nothing else is accepted: not
 * a saved asset under `uploads/`, not another person's upload, not a traversal.
 */
export function parseIncomingClipPath(raw: unknown, userId: string): { path: string; id: string } | null {
  if (typeof raw !== 'string') return null
  const match = INCOMING_PATH.exec(raw.trim().toLowerCase())
  if (!match || match[1] !== userId.toLowerCase()) return null
  return { path: match[0], id: match[2] }
}

/** Why a clip was refused, in the words the person sees. Anything else is our failure, not theirs. */
export class ClipRefused extends Error {
  constructor(
    message: string,
    readonly status: 400 | 413 = 400,
  ) {
    super(message)
    this.name = 'ClipRefused'
  }
}
