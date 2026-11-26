/**
 * ENG-1316: the Manual Video Upload sends the file straight to Supabase Storage. A server action's
 * request body caps at about 4.5 MB on Vercel, so a file sent through one failed. The browser asks
 * `/api/showcase/uploads` for a one-time slot, uploads to it, then names the slot to the publish
 * action. Shared by the browser and the server, so it imports nothing.
 */

export const SHOWCASE_UPLOAD_BUCKET = 'ai_videos'
export const SHOWCASE_UPLOAD_MAX_BYTES = 50 * 1024 * 1024
export const SHOWCASE_UPLOAD_ACCEPT = 'video/mp4,video/quicktime,.mp4,.mov'

const TYPES: Record<string, 'mp4' | 'mov'> = { 'video/mp4': 'mp4', 'video/quicktime': 'mov' }

/** The file's type, from the browser's answer or else its extension. Empty when it isn't MP4 or MOV. */
export function showcaseUploadContentType(file: { type: string; name: string }): string {
  if (TYPES[file.type]) return file.type
  const ext = file.name.split('.').pop()?.toLowerCase()
  if (!file.type || file.type === 'application/octet-stream') {
    if (ext === 'mp4') return 'video/mp4'
    if (ext === 'mov') return 'video/quicktime'
  }
  return ''
}

export function showcaseUploadExtension(contentType: unknown): 'mp4' | 'mov' | null {
  return typeof contentType === 'string' ? TYPES[contentType] ?? null : null
}

/** The message for a file that can't go up, or null when it can. Same words in the browser and on the server. */
export function showcaseUploadProblem(file: { contentType: string; bytes: number }): string | null {
  if (!showcaseUploadExtension(file.contentType)) return 'Add an MP4 or MOV video.'
  if (!Number.isFinite(file.bytes) || file.bytes < 1_000) return 'That file is too small.'
  if (file.bytes > SHOWCASE_UPLOAD_MAX_BYTES) {
    // Rounded up: a file just over the limit must not read as the limit itself.
    return `That video is ${Math.ceil(file.bytes / 1048576)} MB. Videos can be up to 50 MB.`
  }
  return null
}

export function showcaseIncomingPath(userId: string, id: string, ext: 'mp4' | 'mov'): string {
  return `showcase/incoming/${userId}/${id}.${ext}`
}

const INCOMING = /^showcase\/incoming\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.(mp4|mov)$/

/** The upload's folder and file name, only when the path is a slot this person was given. */
export function parseShowcaseIncomingPath(
  path: unknown,
  userId: string,
): { path: string; folder: string; name: string } | null {
  if (typeof path !== 'string') return null
  const match = INCOMING.exec(path)
  if (!match || match[1] !== userId) return null
  return { path, folder: `showcase/incoming/${match[1]}`, name: `${match[2]}.${match[3]}` }
}
