/**
 * ENG-831 — video and sound clips someone adds as Seedance 2.5 references.
 *
 * A clip goes from the browser straight to storage, because a function's request body caps at
 * 4.5 MB. It lands under `incoming/`, never beside a saved asset, so the finalize step can only ever
 * read, convert or delete a file this person has just uploaded. There it is converted once:
 * Higgsfield's file store takes MP4 video and WAV sound only.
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

export function incomingClipPath(userId: string, ext: string, id: string = crypto.randomUUID()): string {
  return `incoming/${userId}/${id}.${ext}`
}

const INCOMING_PATH = /^incoming\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.(mp4|mov|m4v|webm|mp3|wav|m4a)$/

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
