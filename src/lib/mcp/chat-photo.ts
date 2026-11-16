import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto'
import sharp from 'sharp'
import { z } from 'zod'
import { SEEDREAM_MODEL, STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { mcpOpenAiFileSchema, type McpOpenAiFile } from '@/lib/mcp/chat-photo-file'
import { safeFetch } from '@/lib/net/safe-fetch'
import { createServiceClient } from '@/lib/supabase/server'

export { mcpOpenAiFileSchema, type McpOpenAiFile } from '@/lib/mcp/chat-photo-file'

/** A chat photo is an image library row. Nothing is charged until a generation starts. */
export const CHAT_PHOTO_SOURCE = 'mcp-chat-photo'
export const CHAT_PHOTO_MAX_BYTES = 10 * 1024 * 1024
export const CHAT_PHOTO_TTL_MS = 10 * 60 * 1000
export const CHAT_PHOTO_RATE_MAX = 30
export const CHAT_PHOTO_RATE_WINDOW_MS = 60 * 60 * 1000

export const PHOTO_TYPE_ERROR = 'Use a JPEG, PNG, or WebP.'
export const PHOTO_SIZE_ERROR = 'Use a photo of 10 MB or smaller.'
export const PHOTO_EXPIRED_ERROR = 'That upload link expired. Ask again and drop the photo once more.'
export const PHOTO_SAVE_ERROR = 'That photo could not be saved. Try again.'
export const PHOTO_RATE_ERROR = 'Too many photo uploads. Try again in a moment.'
export const PHOTO_READ_ERROR = 'That photo could not be read.'
export const PHOTO_BOTH_FRAMES = 'Use the attached photo or a library frame, not both.'
export const PHOTO_WAITING = 'No photo is saved for this drop yet.'
export const PHOTO_BOTH_SOURCES = 'Use the attached photo or the dropped photo, not both.'
/** ENG-1987: a drop takes one photo. A second one would be orphaned while the first is used. */
export const PHOTO_ALREADY_SAVED = 'This drop already has a photo. Ask again to use a different one.'
/** ENG-1987: the most pixels a chat photo may have (8000 × 5000). Bigger ones are refused before any use. */
export const CHAT_PHOTO_MAX_PIXELS = 40_000_000
export const PHOTO_PIXELS_ERROR = 'Use a photo of 40 megapixels or fewer.'

const IMAGE_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const

type ImageMime = keyof typeof IMAGE_MIME
type ImageExt = (typeof IMAGE_MIME)[ImageMime]

const TOKEN_VERSION = 1

type TokenKind = 'upload' | 'link' | 'request'

type TokenBody = {
  v: 1
  kind: TokenKind
  publisherId: string
  exp: number
  path?: string
  photoId?: string
}

export type ChatPhotoStore = {
  signedUploadUrl: (path: string) => Promise<string | null>
  readObject: (path: string) => Promise<Uint8Array | null>
  writeObject: (path: string, bytes: Uint8Array, contentType: string) => Promise<boolean>
  removeObject: (path: string) => Promise<void>
  saveLibraryRow: (row: { id: string; publisherId: string; storagePath: string }) => Promise<'ok' | 'exists' | 'error'>
  findOwned: (publisherId: string, id: string) => Promise<boolean>
  /** ENG-1987: the storage path saved for this drop's photo, null when none is saved yet. */
  savedPath: (publisherId: string, id: string) => Promise<string | null | 'error'>
  /** ENG-1987: the stored file's size in bytes, read without downloading it. Null when unknown. */
  objectSize: (path: string) => Promise<number | null>
  /** ENG-1987: width × height from the image header, null when it cannot be read. */
  pixelCount?: (bytes: Uint8Array) => Promise<number | null>
}

export type ChatPhotoDeps = {
  store?: ChatPhotoStore
  secret?: string
  now?: number
  maxBytes?: number
  fetchBytes?: (url: string, maxBytes: number) => Promise<Uint8Array | 'too_big' | 'unreadable'>
}

type OkId = { ok: true; id: string }
type Failed = { ok: false; message: string }

const attempts = new Map<string, number[]>()

export function __resetChatPhotoLimitsForTests(): void {
  attempts.clear()
}

export function chatPhotoConnectOrigins(): string[] {
  const raw = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim()
  if (!raw) return []
  try {
    return [new URL(raw).origin]
  } catch {
    return []
  }
}

function photoSecret(explicit?: string): string | null {
  const value = explicit ?? process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!value || value.length < 16) return null
  return value
}

function withinRate(publisherId: string, now: number): boolean {
  const cutoff = now - CHAT_PHOTO_RATE_WINDOW_MS
  const recent = (attempts.get(publisherId) ?? []).filter((timestamp) => timestamp > cutoff)
  if (recent.length >= CHAT_PHOTO_RATE_MAX) {
    attempts.set(publisherId, recent)
    return false
  }
  recent.push(now)
  attempts.set(publisherId, recent)
  return true
}

function signPayload(payload: string, secret: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url')
}

export function mintChatPhotoToken(
  body: { kind: TokenKind; publisherId: string; path?: string; photoId?: string },
  secret: string,
  now = Date.now(),
): string {
  const full: TokenBody = {
    v: TOKEN_VERSION,
    kind: body.kind,
    publisherId: body.publisherId,
    exp: now + CHAT_PHOTO_TTL_MS,
    ...(body.path ? { path: body.path } : {}),
    ...(body.photoId ? { photoId: body.photoId } : {}),
  }
  const payload = Buffer.from(JSON.stringify(full)).toString('base64url')
  return `${payload}.${signPayload(payload, secret)}`
}

function readToken(token: string, secret: string, now: number): TokenBody | null {
  const parts = token.split('.')
  if (parts.length !== 2) return null
  const [payload, mac] = parts
  if (!payload || !mac) return null
  const expected = signPayload(payload, secret)
  const given = Buffer.from(mac)
  const wanted = Buffer.from(expected)
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) return null
  let parsed: unknown
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'))
  } catch {
    return null
  }
  if (!parsed || typeof parsed !== 'object') return null
  const body = parsed as Partial<TokenBody>
  if (body.v !== TOKEN_VERSION) return null
  if (body.kind !== 'upload' && body.kind !== 'link' && body.kind !== 'request') return null
  if (typeof body.publisherId !== 'string' || !z.uuid().safeParse(body.publisherId).success) return null
  if (typeof body.exp !== 'number' || now > body.exp) return null
  if (body.kind === 'upload') {
    if (typeof body.path !== 'string' || !ownedChatPhotoPath(body.publisherId, body.path)) return null
    return { v: 1, kind: 'upload', publisherId: body.publisherId, exp: body.exp, path: body.path }
  }
  if (body.kind === 'request') {
    if (typeof body.photoId !== 'string' || !z.uuid().safeParse(body.photoId).success) return null
    return { v: 1, kind: 'request', publisherId: body.publisherId, exp: body.exp, photoId: body.photoId }
  }
  return { v: 1, kind: 'link', publisherId: body.publisherId, exp: body.exp }
}

export function readLinkToken(token: string, secret: string, now = Date.now()): { publisherId: string } | null {
  const body = readToken(token, secret, now)
  if (!body || body.kind !== 'link') return null
  return { publisherId: body.publisherId }
}

export function readRequestToken(
  token: string,
  secret: string,
  now = Date.now(),
): { publisherId: string; photoId: string } | null {
  const body = readToken(token, secret, now)
  if (!body || body.kind !== 'request' || !body.photoId) return null
  return { publisherId: body.publisherId, photoId: body.photoId }
}

export function readUploadToken(
  token: string,
  secret: string,
  now = Date.now(),
): { publisherId: string; path: string } | null {
  const body = readToken(token, secret, now)
  if (!body || body.kind !== 'upload' || !body.path) return null
  return { publisherId: body.publisherId, path: body.path }
}

export function ownedChatPhotoPath(publisherId: string, path: string): string | null {
  if (!z.uuid().safeParse(publisherId).success) return null
  // ENG-1987: `<photoId>-<attempt>.<ext>` (one file per upload attempt); `<photoId>.<ext>` from before still reads.
  const match = /^([0-9a-f-]{36})\/chat-photos\/([0-9a-f-]{36})(-[0-9a-f]{12})?\.(jpg|png|webp)$/i.exec(path)
  if (!match) return null
  if (match[1]?.toLowerCase() !== publisherId.toLowerCase()) return null
  const id = match[2]
  const attempt = match[3]?.toLowerCase() ?? ''
  const ext = match[4]?.toLowerCase()
  if (!id || !ext || !z.uuid().safeParse(id).success) return null
  return `${publisherId}/${'chat-photos'}/${id}${attempt}.${ext}`
}

export function chatPhotoIdFromPath(path: string): string | null {
  // The drop's photo id is the first 36 characters of the file name, with or without an attempt suffix.
  const id = path.split('/')[2]?.split('.')[0]?.slice(0, 36)
  if (!id || !z.uuid().safeParse(id).success) return null
  return id
}

/** Magic bytes only. A declared type that does not match the bytes is refused. */
export function acceptChatPhotoBytes(
  bytes: Uint8Array,
  maxBytes = CHAT_PHOTO_MAX_BYTES,
): { contentType: ImageMime; ext: ImageExt } | { error: string } {
  if (bytes.byteLength <= 0 || bytes.byteLength > maxBytes) {
    return { error: maxBytes === CHAT_PHOTO_MAX_BYTES ? PHOTO_SIZE_ERROR : 'Use a smaller photo.' }
  }
  const contentType = detectImageType(bytes)
  if (!contentType) return { error: PHOTO_TYPE_ERROR }
  return { contentType, ext: IMAGE_MIME[contentType] }
}

function detectImageType(bytes: Uint8Array): ImageMime | null {
  if (bytes.length < 12) return null
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png'
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) return 'image/webp'
  return null
}

function declaredMime(value: string | undefined): ImageMime | null | 'rejected' {
  if (!value) return null
  const mime = value.split(';')[0]?.trim().toLowerCase()
  if (mime === 'image/jpg') return 'image/jpeg'
  if (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp') return mime
  return 'rejected'
}

async function storeOf(deps: ChatPhotoDeps): Promise<ChatPhotoStore> {
  if (deps.store) return deps.store
  return storeFromClient(await createServiceClient())
}

function storeFromClient(client: Awaited<ReturnType<typeof createServiceClient>>): ChatPhotoStore {
  return {
    async signedUploadUrl(path) {
      const { data, error } = await client.storage.from(AI_IMAGE_BUCKET).createSignedUploadUrl(path)
      if (error || !data?.signedUrl) return null
      return data.signedUrl
    },
    async readObject(path) {
      const { data, error } = await client.storage.from(AI_IMAGE_BUCKET).download(path)
      if (error || !data) return null
      return new Uint8Array(await data.arrayBuffer())
    },
    async writeObject(path, bytes, contentType) {
      const { error } = await client.storage.from(AI_IMAGE_BUCKET).upload(path, Buffer.from(bytes), {
        contentType,
        upsert: false,
      })
      return !error
    },
    async removeObject(path) {
      await client.storage.from(AI_IMAGE_BUCKET).remove([path])
    },
    async saveLibraryRow(row) {
      const { error } = await client.from('ai_image_generations').insert({
        id: row.id,
        publisher_id: row.publisherId,
        prompt: 'Chat photo',
        model: SEEDREAM_MODEL,
        size: '1:1',
        status: 'completed',
        source: CHAT_PHOTO_SOURCE,
        storage_path: row.storagePath,
      })
      if (!error) return 'ok'
      if (error.code === '23505') return 'exists'
      return 'error'
    },
    async findOwned(publisherId, id) {
      const { data, error } = await client
        .from('ai_image_generations')
        .select('id')
        .eq('id', id)
        .eq('publisher_id', publisherId)
        .eq('source', CHAT_PHOTO_SOURCE)
        .eq('status', 'completed')
        .is('deleted_at', null)
        .maybeSingle()
      return !error && typeof data?.id === 'string'
    },
    async savedPath(publisherId, id) {
      const { data, error } = await client
        .from('ai_image_generations')
        .select('storage_path')
        .eq('id', id)
        .eq('publisher_id', publisherId)
        .eq('source', CHAT_PHOTO_SOURCE)
        .maybeSingle()
      if (error) return 'error'
      const path = (data as { storage_path?: unknown } | null)?.storage_path
      return typeof path === 'string' ? path : null
    },
    async objectSize(path) {
      // Unknown is fine: the downloaded bytes are size-checked again.
      try {
        const slash = path.lastIndexOf('/')
        const { data, error } = await client.storage
          .from(AI_IMAGE_BUCKET)
          .list(path.slice(0, slash), { search: path.slice(slash + 1), limit: 1 })
        if (error) return null
        const size = (data?.[0]?.metadata as { size?: unknown } | undefined)?.size
        return typeof size === 'number' ? size : null
      } catch {
        return null
      }
    },
  }
}

/** Width × height from the header only. Null when the header cannot be read. */
async function headerPixelCount(bytes: Uint8Array): Promise<number | null> {
  try {
    const meta = await sharp(bytes, { limitInputPixels: false }).metadata()
    return meta.width && meta.height ? meta.width * meta.height : null
  } catch {
    return null
  }
}

/**
 * ENG-1987: a photo with too many pixels is refused. The bytes already passed the type check, so a header that
 * cannot be read is not refused here; every later reader still applies its own pixel limit.
 */
async function pixelsRefusal(store: ChatPhotoStore, bytes: Uint8Array): Promise<string | null> {
  const pixels = await (store.pixelCount ?? headerPixelCount)(bytes)
  return pixels !== null && pixels > CHAT_PHOTO_MAX_PIXELS ? PHOTO_PIXELS_ERROR : null
}

async function rememberBytes(
  publisherId: string,
  bytes: Uint8Array,
  deps: ChatPhotoDeps,
): Promise<OkId | Failed> {
  const accepted = acceptChatPhotoBytes(bytes, deps.maxBytes ?? CHAT_PHOTO_MAX_BYTES)
  if ('error' in accepted) return { ok: false, message: accepted.error }
  const store = await storeOf(deps)
  const pixelsWrong = await pixelsRefusal(store, bytes)
  if (pixelsWrong) return { ok: false, message: pixelsWrong }
  const id = randomUUID()
  const path = `${publisherId}/chat-photos/${id}.${accepted.ext}`
  const written = await store.writeObject(path, bytes, accepted.contentType)
  if (!written) return { ok: false, message: PHOTO_SAVE_ERROR }
  const saved = await store.saveLibraryRow({ id, publisherId, storagePath: path })
  if (saved === 'error') {
    await store.removeObject(path)
    return { ok: false, message: PHOTO_SAVE_ERROR }
  }
  return { ok: true, id }
}

export async function prepareChatPhotoUpload(
  publisherId: string,
  input: { contentType: string; fileSize: number; photoId: string },
  deps: ChatPhotoDeps = {},
): Promise<{ ok: true; signedUrl: string; token: string; contentType: ImageMime } | Failed> {
  const now = deps.now ?? Date.now()
  if (!z.uuid().safeParse(publisherId).success || !z.uuid().safeParse(input.photoId).success) {
    return { ok: false, message: PHOTO_SAVE_ERROR }
  }
  const mime = declaredMime(input.contentType)
  if (mime === 'rejected' || mime === null) return { ok: false, message: PHOTO_TYPE_ERROR }
  const maxBytes = deps.maxBytes ?? CHAT_PHOTO_MAX_BYTES
  if (!Number.isFinite(input.fileSize) || input.fileSize <= 0 || input.fileSize > maxBytes) {
    return { ok: false, message: maxBytes === CHAT_PHOTO_MAX_BYTES ? PHOTO_SIZE_ERROR : 'Use a smaller photo.' }
  }
  const secret = photoSecret(deps.secret)
  if (!secret) return { ok: false, message: PHOTO_SAVE_ERROR }
  if (!withinRate(publisherId, now)) return { ok: false, message: PHOTO_RATE_ERROR }
  // ENG-1987: one file per upload attempt, so a re-drop (say after a failed finish) never hits "already exists"
  // and nothing is ever deleted under a racing finish. The first attempt to finish becomes the drop's photo.
  const attempt = randomUUID().replace(/-/g, '').slice(0, 12)
  const path = `${publisherId}/chat-photos/${input.photoId}-${attempt}.${IMAGE_MIME[mime]}`
  const store = await storeOf(deps)
  // Once the drop has a saved photo, a second drop is refused.
  const saved = await store.savedPath(publisherId, input.photoId)
  if (saved === 'error') return { ok: false, message: PHOTO_SAVE_ERROR }
  if (saved) return { ok: false, message: PHOTO_ALREADY_SAVED }
  const signedUrl = await store.signedUploadUrl(path)
  if (!signedUrl) return { ok: false, message: PHOTO_SAVE_ERROR }
  return {
    ok: true,
    signedUrl,
    token: mintChatPhotoToken({ kind: 'upload', publisherId, path }, secret, now),
    contentType: mime,
  }
}

export async function finishChatPhotoUpload(
  expectedPublisherId: string | null,
  token: string,
  deps: ChatPhotoDeps = {},
): Promise<OkId | Failed> {
  const now = deps.now ?? Date.now()
  const secret = photoSecret(deps.secret)
  if (!secret) return { ok: false, message: PHOTO_SAVE_ERROR }
  const upload = readUploadToken(token, secret, now)
  if (!upload) return { ok: false, message: PHOTO_EXPIRED_ERROR }
  if (expectedPublisherId && expectedPublisherId !== upload.publisherId) {
    return { ok: false, message: PHOTO_SAVE_ERROR }
  }
  const store = await storeOf(deps)
  const maxBytes = deps.maxBytes ?? CHAT_PHOTO_MAX_BYTES
  // ENG-1987: an oversized upload is refused from its stored size, before it is downloaded.
  const size = await store.objectSize(upload.path)
  if (size !== null && size > maxBytes) {
    await store.removeObject(upload.path)
    return { ok: false, message: maxBytes === CHAT_PHOTO_MAX_BYTES ? PHOTO_SIZE_ERROR : 'Use a smaller photo.' }
  }
  const bytes = await store.readObject(upload.path)
  if (!bytes) return { ok: false, message: PHOTO_SAVE_ERROR }
  const accepted = acceptChatPhotoBytes(bytes, maxBytes)
  if ('error' in accepted) {
    await store.removeObject(upload.path)
    return { ok: false, message: accepted.error }
  }
  const pathExt = upload.path.split('.').pop()?.toLowerCase()
  if (pathExt !== accepted.ext) {
    await store.removeObject(upload.path)
    return { ok: false, message: PHOTO_TYPE_ERROR }
  }
  const pixelsWrong = await pixelsRefusal(store, bytes)
  if (pixelsWrong) {
    await store.removeObject(upload.path)
    return { ok: false, message: pixelsWrong }
  }
  const id = chatPhotoIdFromPath(upload.path)
  if (!id) return { ok: false, message: PHOTO_SAVE_ERROR }
  const saved = await store.saveLibraryRow({
    id,
    publisherId: upload.publisherId,
    storagePath: upload.path,
  })
  if (saved === 'error') {
    await store.removeObject(upload.path)
    return { ok: false, message: PHOTO_SAVE_ERROR }
  }
  if (saved === 'exists') {
    // ENG-1987: this drop already saved a photo. Only the same file finishing again is fine; a second file
    // (another type) would be orphaned while the drop keeps pointing at the first.
    const first = await store.savedPath(upload.publisherId, id)
    if (first !== upload.path) {
      if (first !== 'error') await store.removeObject(upload.path)
      return { ok: false, message: first === 'error' ? PHOTO_SAVE_ERROR : PHOTO_ALREADY_SAVED }
    }
  }
  return { ok: true, id }
}

/** The photo saved for this drop. Never the newest library image. */
export async function chatPhotoForRequest(
  publisherId: string,
  token: string,
  deps: ChatPhotoDeps = {},
): Promise<OkId | Failed> {
  if (!z.uuid().safeParse(publisherId).success) return { ok: false, message: PHOTO_SAVE_ERROR }
  const secret = photoSecret(deps.secret)
  if (!secret) return { ok: false, message: PHOTO_SAVE_ERROR }
  const request = readRequestToken(token, secret, deps.now ?? Date.now())
  if (!request || request.publisherId !== publisherId) {
    return { ok: false, message: PHOTO_EXPIRED_ERROR }
  }
  const owned = await (await storeOf(deps)).findOwned(publisherId, request.photoId)
  if (!owned) return { ok: false, message: PHOTO_WAITING }
  return { ok: true, id: request.photoId }
}

async function fetchHostBytes(url: string, maxBytes: number): Promise<Uint8Array | 'too_big' | 'unreadable'> {
  try {
    const response = await safeFetch(url, {
      method: 'GET',
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
      headers: { accept: 'image/jpeg,image/png,image/webp' },
    }, { connectTimeIpCheck: true, maxRedirects: 2 })
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      return 'unreadable'
    }
    const declared = Number(response.headers.get('content-length'))
    if (Number.isFinite(declared) && declared > maxBytes) {
      await response.body?.cancel().catch(() => undefined)
      return 'too_big'
    }
    if (!response.body) {
      const bytes = new Uint8Array(await response.arrayBuffer())
      if (bytes.byteLength > maxBytes) return 'too_big'
      return bytes
    }
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    while (true) {
      const step = await reader.read()
      if (step.done) break
      total += step.value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        return 'too_big'
      }
      chunks.push(step.value)
    }
    const bytes = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      bytes.set(chunk, offset)
      offset += chunk.byteLength
    }
    return bytes
  } catch {
    return 'unreadable'
  }
}

/**
 * Saves a host file param. Only `download_url` is fetched.
 * A bad type or an oversized file is refused before any library row.
 */
export async function saveChatPhotoFromHost(
  publisherId: string,
  file: McpOpenAiFile,
  deps: ChatPhotoDeps = {},
): Promise<OkId | Failed> {
  const now = deps.now ?? Date.now()
  if (!z.uuid().safeParse(publisherId).success) return { ok: false, message: PHOTO_SAVE_ERROR }
  const parsed = mcpOpenAiFileSchema.safeParse(file)
  if (!parsed.success) return { ok: false, message: PHOTO_READ_ERROR }
  const mime = declaredMime(parsed.data.mime_type)
  if (mime === 'rejected') return { ok: false, message: PHOTO_TYPE_ERROR }
  let url: URL
  try {
    url = new URL(parsed.data.download_url)
  } catch {
    return { ok: false, message: PHOTO_READ_ERROR }
  }
  if (url.protocol !== 'https:' || url.username || url.password) {
    return { ok: false, message: PHOTO_READ_ERROR }
  }
  if (!withinRate(publisherId, now)) return { ok: false, message: PHOTO_RATE_ERROR }
  const maxBytes = deps.maxBytes ?? CHAT_PHOTO_MAX_BYTES
  const fetchBytes = deps.fetchBytes ?? fetchHostBytes
  const bytes = await fetchBytes(url.toString(), maxBytes)
  if (bytes === 'too_big') {
    return { ok: false, message: maxBytes === CHAT_PHOTO_MAX_BYTES ? PHOTO_SIZE_ERROR : 'Use a smaller photo.' }
  }
  if (bytes === 'unreadable') return { ok: false, message: PHOTO_READ_ERROR }
  if (mime) {
    const actual = detectImageType(bytes)
    if (actual !== mime) return { ok: false, message: PHOTO_TYPE_ERROR }
  }
  return rememberBytes(publisherId, bytes, deps)
}

export function fallbackLinkForToken(token: string, origin: string): string {
  const base = origin.replace(/\/$/, '')
  return `${base}/api/mcp/chat-photo?token=${encodeURIComponent(token)}`
}
