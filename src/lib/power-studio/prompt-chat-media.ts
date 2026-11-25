/**
 * Turn canvas references into something prompt chat can actually see.
 * Photos become image parts. Clips are described in text, because the coach
 * does not watch video itself.
 */

import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import type { OpenRouterTextPart } from '@/lib/ai/openrouter'
import { parseSupabaseVideoUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import { AI_VIDEO_BUCKET } from '@/lib/storage/studio-signed-playback'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

const MAX_IMAGES = 4
const MAX_VIDEOS = 2
const MAX_IMAGE_BYTES = 8_000_000
const MAX_VIDEO_BYTES = 12_000_000

export type PromptChatMediaRef = {
  token: string
  kind: 'image' | 'video'
  label: string
  previewUrl?: string | null
}

export type PromptChatImagePart = {
  token: string
  label: string
  dataUrl: string
}

export type PromptChatVideoNote = {
  token: string
  label: string
  note: string
}

/** This project's own Studio object, owned by the signed-in user. */
export function ownedStudioPreview(
  url: string,
  userId: string,
): { bucket: typeof AI_IMAGE_BUCKET | typeof AI_VIDEO_BUCKET; path: string } | null {
  if (!userId || userId.includes('/') || userId.includes('\\') || userId.includes('..')) return null
  let expectedOrigin: string
  try {
    expectedOrigin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').origin
  } catch {
    return null
  }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.origin !== expectedOrigin) {
    return null
  }
  const { bucket, path } = parseSupabaseVideoUrl(url)
  if (!path || path === url || path.includes('..') || path.includes('//') || path.includes('\\')) return null
  if (bucket !== AI_IMAGE_BUCKET && bucket !== AI_VIDEO_BUCKET) return null
  if (!ownedStoragePath(userId, path)) return null
  return { bucket, path }
}

export function imageDataUrl(bytes: Uint8Array): string | null {
  let mime: string | null = null
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) mime = 'image/jpeg'
  else if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) mime = 'image/png'
  else if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) mime = 'image/webp'
  if (!mime) return null
  return `data:${mime};base64,${Buffer.from(bytes).toString('base64')}`
}

export function videoMime(path: string): string {
  const lower = path.toLowerCase()
  if (lower.endsWith('.webm')) return 'video/webm'
  if (lower.endsWith('.mov')) return 'video/quicktime'
  return 'video/mp4'
}

export function promptChatTurnContent(input: {
  userText: string
  images: PromptChatImagePart[]
  videos: PromptChatVideoNote[]
}): string | OpenRouterTextPart[] {
  if (input.images.length === 0 && input.videos.length === 0) return input.userText
  const parts: OpenRouterTextPart[] = []
  for (const image of input.images) {
    parts.push({ type: 'text', text: `${image.token} (${image.label}):` })
    parts.push({ type: 'image_url', image_url: { url: image.dataUrl } })
  }
  for (const video of input.videos) {
    parts.push({ type: 'text', text: `${video.token} (${video.label}): ${video.note}` })
  }
  parts.push({ type: 'text', text: input.userText })
  return parts
}

export async function readPromptChatMedia(args: {
  userId: string
  references: PromptChatMediaRef[]
  download: (bucket: string, path: string) => Promise<Uint8Array | null>
  watchVideo: (bytes: Uint8Array, mime: string, token: string, label: string) => Promise<string | null>
}): Promise<{ images: PromptChatImagePart[]; videos: PromptChatVideoNote[] }> {
  const images: PromptChatImagePart[] = []
  const videos: PromptChatVideoNote[] = []
  let imageCount = 0
  let videoCount = 0

  for (const ref of args.references) {
    const url = ref.previewUrl?.trim() ?? ''
    const owned = url ? ownedStudioPreview(url, args.userId) : null
    if (ref.kind === 'image') {
      imageCount += 1
      if (imageCount > MAX_IMAGES) {
        videos.push({ token: ref.token, label: ref.label, note: 'This photo was not included.' })
        continue
      }
      if (!owned) {
        videos.push({ token: ref.token, label: ref.label, note: 'The photo could not be opened.' })
        continue
      }
      const bytes = await args.download(owned.bucket, owned.path)
      const dataUrl = bytes && bytes.byteLength <= MAX_IMAGE_BYTES ? imageDataUrl(bytes) : null
      if (!dataUrl) {
        videos.push({ token: ref.token, label: ref.label, note: 'The photo could not be opened.' })
        continue
      }
      images.push({ token: ref.token, label: ref.label, dataUrl })
      continue
    }

    videoCount += 1
    if (videoCount > MAX_VIDEOS) {
      videos.push({ token: ref.token, label: ref.label, note: 'This clip was not watched.' })
      continue
    }
    if (!owned || owned.bucket !== AI_VIDEO_BUCKET) {
      videos.push({ token: ref.token, label: ref.label, note: 'The clip could not be opened.' })
      continue
    }
    const bytes = await args.download(owned.bucket, owned.path)
    if (!bytes || bytes.byteLength > MAX_VIDEO_BYTES) {
      videos.push({ token: ref.token, label: ref.label, note: 'The clip could not be opened.' })
      continue
    }
    const description = await args.watchVideo(bytes, videoMime(owned.path), ref.token, ref.label)
    videos.push({
      token: ref.token,
      label: ref.label,
      note: description?.trim() || 'The clip could not be watched.',
    })
  }

  return {
    images: images.filter(image => image.dataUrl),
    videos,
  }
}
