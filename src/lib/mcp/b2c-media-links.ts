import { headers } from 'next/headers'
import { readPublisherMediaJob } from '@/lib/api/v1/desk-reads'
import { readPublisherGeneration } from '@/lib/api/v1/generation-status'
import { readPublisherMediaLibrary } from '@/lib/api/v1/read-publisher-media-library'
import { AI_VOICE_BUCKET } from '@/lib/ai/ai-voice-models'
import type { MediaType } from '@/lib/media-library/types'
import {
  fetchOwnedAudioPreview,
  type McpAudioBlock,
} from '@/lib/mcp/audio-preview'
import {
  fetchOwnedImagePreview,
  type McpImageBlock,
} from '@/lib/mcp/image-preview'
import { getRequestHost } from '@/lib/net/request-host'
import { createServiceClient } from '@/lib/supabase/server'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'

export const LINK_NOT_FOUND = 'Not found. This account has no item with that id.'
export const LINK_NOT_READY = 'Not ready. The file is not available yet.'
export const LINK_NONE = 'No ready files.'

/**
 * MCP tool payload. Text is always present.
 * `image` is a ready owned image (or, later, a video poster).
 * `audio` is a ready owned voice or sound scene.
 */
export type MediaLinkResult = {
  text: string
  image?: McpImageBlock
  audio?: McpAudioBlock
}

type McpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'audio'; data: string; mimeType: string }

/** Text plus any image and audio blocks. No structuredContent. */
export function mcpMediaContent(result: MediaLinkResult): McpContentBlock[] {
  const content: McpContentBlock[] = [{ type: 'text', text: result.text }]
  if (result.image) {
    content.push({ type: 'image', data: result.image.data, mimeType: result.image.mimeType })
  }
  if (result.audio) {
    content.push({ type: 'audio', data: result.audio.data, mimeType: result.audio.mimeType })
  }
  return content
}

function textOnly(text: string): MediaLinkResult {
  return { text }
}

/** Shown to the calling agent in every tool description. */
export const MCP_REPLY_GUIDE = [
  'How to answer the person:',
  'Lead with one plain sentence.',
  'Show each file as a clickable link, with its type (Image, Video, or Voice) as the label.',
  'Put the id on the next line.',
  'If a picture appears in the tool result, leave it visible; still show the link and id.',
  'If audio appears in the tool result, leave it playable; still show the link and id.',
  'If the text says "Not ready", say the file is still being made and do not invent a link.',
  'If the text says "Not found", say this account does not have that item.',
  'If the text says "No ready files", say that in one sentence.',
  'If the text has a Check link, show that link so the person can open the job in the app.',
  'Do not paste the tool text as a code block.',
].join(' ')

export class MediaLinkUnavailable extends Error {
  constructor() {
    super('media link read failed')
    this.name = 'MediaLinkUnavailable'
  }
}

function listLimit(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) return 10
  return Math.min(10, Math.max(1, Math.floor(value)))
}

function typeLabel(type: string): string {
  switch (type) {
    case 'image':
      return 'Image'
    case 'video':
      return 'Video'
    case 'voice':
      return 'Voice'
    default:
      return 'File'
  }
}

const ITEM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

/** App page for this job. Opens the library with that item when the person is signed in. */
export function libraryCheckUrl(headerStore: Headers, id: string): string | null {
  if (!ITEM_ID.test(id)) return null
  const host = getRequestHost(headerStore)
  if (!host || host.includes(',') || /[\s\\/]/.test(host)) return null
  const forwarded = headerStore.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const proto = forwarded === 'http' || forwarded === 'https'
    ? forwarded
    : host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https'
  return `${proto}://${host}/dashboard/library?item=${id}`
}

export async function withCheckLink(text: string, id: string): Promise<string> {
  try {
    const url = libraryCheckUrl(await headers(), id)
    return url ? `${text}\nCheck: ${url}` : text
  } catch {
    return text
  }
}

function formatFile(type: string, id: string, url: string, readyWord: boolean): string {
  const title = readyWord ? `${typeLabel(type)} ready` : typeLabel(type)
  return `${title}\n${url}\nid: ${id}`
}

async function openable(url: string): Promise<string> {
  try {
    return await studioUrlForVendorFetch(url)
  } catch {
    return url
  }
}

async function voiceStorageUrl(
  supabase: Awaited<ReturnType<typeof createServiceClient>>,
  publisherId: string,
  id: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('ai_voice_generations')
    .select('publisher_id, storage_path')
    .eq('id', id)
    .maybeSingle()
  if (error || !data || data.publisher_id !== publisherId) return null
  const path = typeof data.storage_path === 'string' ? data.storage_path.trim() : ''
  if (!path) return null
  const { data: signed } = await supabase.storage.from(AI_VOICE_BUCKET).createSignedUrls([path], 3600)
  const item = signed?.[0]
  if (!item?.signedUrl || item.error) return null
  return item.signedUrl
}

async function withOwnedImagePreview(text: string, url: string): Promise<MediaLinkResult> {
  const preview = await fetchOwnedImagePreview(url)
  const body = preview.note ? `${text}\n${preview.note}` : text
  if (!preview.image) return textOnly(body)
  return { text: body, image: preview.image }
}

async function withOwnedAudioPreview(text: string, url: string): Promise<MediaLinkResult> {
  const preview = await fetchOwnedAudioPreview(url)
  const body = preview.note ? `${text}\n${preview.note}` : text
  if (!preview.audio) return textOnly(body)
  return { text: body, audio: preview.audio }
}

export async function listLibraryLinks(
  publisherId: string,
  input: { type?: MediaType; limit?: number },
): Promise<MediaLinkResult> {
  const limit = listLimit(input.limit)
  const params = new URLSearchParams()
  if (input.type) params.set('type', input.type)
  params.set('limit', String(limit))

  const supabase = await createServiceClient()
  const result = await readPublisherMediaLibrary(supabase, publisherId, params)
  if (!result.ok) {
    if (result.reason === 'server_error') throw new MediaLinkUnavailable()
    return textOnly(LINK_NOT_FOUND)
  }

  const ready = result.data.items.filter(
    (item) => typeof item.mediaUrl === 'string' && item.mediaUrl.trim().length > 0,
  )
  if (!ready.length) return textOnly(LINK_NONE)
  const urls = await Promise.all(ready.map(async (item) => ({
    item,
    url: await openable(item.mediaUrl as string),
  })))
  const blocks = urls.map(({ item, url }) => formatFile(item.type, item.id, url, false))
  const text = `Ready files: ${blocks.length}\n\n${blocks.join('\n\n')}`

  // One owned file only. Never fan out base64 for a multi-item list.
  if (limit === 1 && urls.length === 1 && urls[0].item.type === 'image' && input.type === 'image') {
    return withOwnedImagePreview(text, urls[0].url)
  }
  if (limit === 1 && urls.length === 1 && urls[0].item.type === 'voice' && input.type === 'voice') {
    return withOwnedAudioPreview(text, urls[0].url)
  }
  return textOnly(text)
}

export async function getGenerationLink(
  publisherId: string,
  input: { kind: string; id: string },
): Promise<MediaLinkResult> {
  const supabase = await createServiceClient()
  const result = await readPublisherGeneration(supabase, input.kind, input.id)
  if (!result.ok) {
    if (result.reason === 'server_error') throw new MediaLinkUnavailable()
    return textOnly(LINK_NOT_FOUND)
  }
  if (result.data.publisher_id !== publisherId) return textOnly(LINK_NOT_FOUND)
  let url = result.data.output_url?.trim() ?? ''
  if (!url && input.kind === 'voice') {
    url = (await voiceStorageUrl(supabase, publisherId, input.id)) ?? ''
  }
  if (!url) return textOnly(await withCheckLink(LINK_NOT_READY, input.id))
  const openUrl = await openable(url)
  const text = await withCheckLink(formatFile(input.kind, input.id, openUrl, true), input.id)
  if (input.kind === 'image') return withOwnedImagePreview(text, openUrl)
  if (input.kind === 'voice') return withOwnedAudioPreview(text, openUrl)
  return textOnly(text)
}

export async function getVideoJobLink(publisherId: string, id: string): Promise<MediaLinkResult> {
  const supabase = await createServiceClient()
  const result = await readPublisherMediaJob(supabase, id)
  if (!result.ok) {
    if (result.reason === 'server_error') throw new MediaLinkUnavailable()
    return textOnly(LINK_NOT_FOUND)
  }
  if (result.data.publisher_id !== publisherId) return textOnly(LINK_NOT_FOUND)
  const url = result.data.video_url?.trim() ?? ''
  if (!url) return textOnly(await withCheckLink(LINK_NOT_READY, id))
  return textOnly(await withCheckLink(formatFile('video', id, await openable(url), true), id))
}
