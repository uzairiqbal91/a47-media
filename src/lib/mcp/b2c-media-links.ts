import { headers } from 'next/headers'
import { autoCheckLineFor } from '@/lib/ads/auto-check-ad'
import { readPublisherMediaJob } from '@/lib/api/v1/desk-reads'
import { readPublisherGeneration } from '@/lib/api/v1/generation-status'
import { readPublisherMediaLibrary } from '@/lib/api/v1/read-publisher-media-library'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { isAllowedVideoUrl } from '@/lib/ai/ai-video-providers'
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
import {
  fetchOwnedVideoPosterPreview,
  resolveVideoPosterUrl,
} from '@/lib/mcp/video-preview'
import { getRequestHost } from '@/lib/net/request-host'
import { captionStorageTarget, closeCaptionsForFailedVideo, CAPTIONS_PENDING_NOTE } from '@/lib/ads/burn-ad-captions'
import { buildTosPublicUrl } from '@/lib/storage/tos-client'
import { createServiceClient } from '@/lib/supabase/server'
import { ITEM_META_KEY, MEDIA_ITEM_URI } from '@/lib/mcp/gallery/constants'
import { isAllowedMediaPreviewUrl } from '@/lib/mcp/preview-fetch'
import { libraryCheckPath } from '@/lib/mcp/library-check-path'
import { requestCaptionBurn } from '@/lib/storage/kick-owned-video'
import { persistProviderVideo, SOURCE_EXPIRED } from '@/lib/storage/persist-provider-video'
import {
  AI_VIDEO_BUCKET,
  MCP_VIDEO_LINK_TTL_SECONDS,
  studioSignedResponseUrl,
  studioUrlForVendorFetch,
  videoObjectPathForSign,
} from '@/lib/storage/studio-signed-playback'
import { namesForeignObject } from '@/lib/storage/owned-media-url'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

export const LINK_NOT_FOUND = 'Not found. This account has no item with that id.'
export const LINK_NOT_READY = 'Not ready. The file is not available yet.'
export const LINK_STILL_COPYING = 'Still copying. Retry in a moment.'
export const LINK_SOURCE_EXPIRED = "This clip's source link has expired and it could not be saved."
export const LINK_COPY_FAILED = 'The video could not be saved.'
export const LINK_OPEN_FAILED = 'Could not open this clip right now. Try again in a moment.'
export const LINK_FILE_EXPIRES = 'The Check link is the lasting link. This file link expires in 7 days.'
export const LINK_NONE = 'No ready files.'
export const LINK_SERVER_ERROR = 'Something went wrong. Try again.'

/** ENG-2066: a generation in one of these states will never have a file. */
const ENDED_WITHOUT_FILE = new Set(['failed', 'cancelled'])

/** ENG-2066: the provider's refusal in plain words. Unknown text gets a generic reason, never the raw error. */
export function failedVideoReason(errorMessage: string | null | undefined): string {
  const message = errorMessage ?? ''
  if (/copyright/i.test(message)) return 'the video provider refused it because its sound may match copyrighted audio'
  // The provider's own refusal codes, not any text that mentions a "policy" (e.g. "retry policy exhausted").
  if (/PolicyViolation|SensitiveContent|content policy|content moderation|safety filter/i.test(message)) return "the video provider refused it under its content rules"
  if (/time[d ]?\s?out|timeout/i.test(message)) return 'it took too long and was stopped'
  return 'the video provider could not make it'
}

/** ENG-2066: what the link tools say for a video that failed or was cancelled, instead of "Not ready". */
export function failedVideoText(status: string, errorMessage: string | null | undefined): string {
  const what = status === 'cancelled' ? 'This video was cancelled.' : `This video failed: ${failedVideoReason(errorMessage)}.`
  // Not "was returned": this reply doesn't read the refund ledger, and a refund can fail or expire.
  return `${what} No file was made. Usage held for a failed video is refunded automatically; Settings → Usage shows it. Make it again to try once more.`
}

/**
 * MCP tool payload. Text is always present.
 * `image` is a ready owned image, or a video poster.
 * `audio` is a ready owned voice or sound scene.
 */
export type GenerationViewItem = {
  id: string
  type: MediaType
  status: string
  title: string
  src?: string
  poster?: string
  /** Set when the job has gone on long enough to cancel for a refund. */
  stuck?: boolean
}

export type MediaLinkResult = {
  text: string
  image?: McpImageBlock
  audio?: McpAudioBlock
  /** App hosts read this from `_meta`. It is not structuredContent. */
  item?: GenerationViewItem
  /** Tool failures. A missing row stays a normal result whose text is LINK_NOT_FOUND. */
  error?: boolean
  /** ENG-2070: a start that reused an earlier claim with the same key. Nothing new was charged. */
  replayed?: boolean
  /** ENG-2243: refused only because the account is already making its limit of videos. Nothing was charged. */
  videoLimit?: boolean
  /** ENG-2344: what a person should know about an automation's post caption: not saved and why, or a sentence cut out. Server only; never sent. */
  captionNote?: string
  /** ENG-2202: every picture row a start_image call made (count up to 4), for filing under a brand. Server only; never sent. */
  startedIds?: string[]
}

type McpContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; data: string; mimeType: string }
  | { type: 'audio'; data: string; mimeType: string }

export function generationViewItem(input: GenerationViewItem): GenerationViewItem {
  const title = input.title.trim().slice(0, 120) || typeLabel(input.type)
  const src = input.src?.trim()
  const poster = input.poster?.trim()
  return {
    id: input.id,
    type: input.type,
    status: input.status,
    title,
    ...(src ? { src } : {}),
    ...(poster ? { poster } : {}),
    ...(input.stuck ? { stuck: true } : {}),
  }
}

/** URLs the iframe may load, plus the library page. No structuredContent. */
export function generationResultMeta(item: GenerationViewItem, headerStore: Headers | null) {
  const src = item.src && isAllowedMediaPreviewUrl(item.src) ? item.src : undefined
  const poster = item.poster && isAllowedMediaPreviewUrl(item.poster) ? item.poster : undefined
  const openUrl = headerStore ? libraryCheckUrl(headerStore, item.id) ?? undefined : undefined
  return {
    ui: { resourceUri: MEDIA_ITEM_URI },
    [ITEM_META_KEY]: {
      id: item.id,
      type: item.type,
      status: item.status,
      title: item.title,
      ...(src ? { src } : {}),
      ...(poster ? { poster } : {}),
      ...(openUrl ? { openUrl } : {}),
      ...(item.stuck ? { stuck: true } : {}),
    },
  }
}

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
  'Show each file as a clickable link, with its type (Image, Video, Voice, or Sound scene) as the label.',
  'Put the id on the next line.',
  'If a picture appears in the tool result, leave it visible; still show the link and id.',
  'If audio appears in the tool result, leave it playable; still show the link and id.',
  'For a video, the picture is a poster (first frame or thumbnail), not a playable clip. Still show the video link.',
  'If the text says "Not ready", say the file is still being made and do not invent a link.',
  'If the text says "Still copying", say the file is still being saved and to retry in a moment, and do not invent a link.',
  'If the text says the source link has expired, say that and do not invent a link.',
  'If the text says "could not be saved", say that in one sentence and do not invent a link.',
  'If the text says "Could not open", say the clip could not be opened and to try again in a moment, and do not invent a link.',
  'If the text says "Not found", say this account does not have that item.',
  'If the text says "No ready files", say that in one sentence.',
  'If the text has a Check link, show that link so the person can open the job in the app.',
  'If the text says the file link expires in 7 days, show the Check link as the lasting link and say the file link expires in 7 days.',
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

/** App page for this job. Opens the library with that item when the person is signed in. */
export function libraryCheckUrl(headerStore: Headers, id: string): string | null {
  const path = libraryCheckPath(id)
  if (!path) return null
  const host = getRequestHost(headerStore)
  if (!host || host.includes(',') || /[\s\\/]/.test(host)) return null
  const forwarded = headerStore.get('x-forwarded-proto')?.split(',')[0]?.trim()
  const proto = forwarded === 'http' || forwarded === 'https'
    ? forwarded
    : host.startsWith('localhost') || host.startsWith('127.0.0.1') ? 'http' : 'https'
  return `${proto}://${host}${path}`
}

export async function withCheckLink(text: string, id: string): Promise<string> {
  try {
    const url = libraryCheckUrl(await headers(), id)
    return url ? `${text}\nCheck: ${url}` : text
  } catch {
    return text
  }
}

function formatFile(type: string, id: string, url: string, readyWord: boolean, note?: string | null): string {
  const title = readyWord ? `${typeLabel(type)} ready` : typeLabel(type)
  const extra = note ? `\n${note}` : ''
  return `${title}${extra}\n${url}\nid: ${id}`
}

/** Same text `list_library_links` returns for a page of ready files. */
export function formatReadyFilesText(files: { type: string; id: string; url: string }[]): string {
  if (files.length === 0) return LINK_NONE
  const blocks = files.map((file) => formatFile(file.type, file.id, file.url, false))
  return `Ready files: ${blocks.length}\n\n${blocks.join('\n\n')}`
}

/** Set only on a signed storage file. A rolled-back public URL does not expire in 7 days. */
function signedStorageNote(): string | null {
  if (process.env.STUDIO_SIGNED_PLAYBACK === '0') return null
  return LINK_FILE_EXPIRES
}

type VideoPlaybackRow = {
  publisher_id: string
  status: string
  video_url: string | null
  provider_video_url: string | null
  storage_path: string | null
  storage_provider: string | null
  reupload_status: string | null
  error_message: string | null
}

async function loadVideoPlaybackRow(
  supabase: Awaited<ReturnType<typeof createServiceClient>>,
  id: string,
): Promise<VideoPlaybackRow | null> {
  const { data, error } = await supabase
    .from('ai_video_generations')
    .select('publisher_id, status, video_url, provider_video_url, storage_path, storage_provider, reupload_status, error_message')
    .eq('id', id)
    .maybeSingle()
  if (error || !data) return null
  return data as VideoPlaybackRow
}

async function signOwnedVideo(
  supabase: Awaited<ReturnType<typeof createServiceClient>>,
  publisherId: string,
  row: Pick<VideoPlaybackRow, 'storage_path' | 'storage_provider' | 'video_url'>,
): Promise<string | null> {
  const path = videoObjectPathForSign({ publisher_id: publisherId, ...row })
  if (!path) return null
  return studioSignedResponseUrl(supabase, AI_VIDEO_BUCKET, path, MCP_VIDEO_LINK_TTL_SECONDS)
}

/** A provider host is for the server to download. It is never a link we hand back. */
export function isProviderMediaHost(url: string): boolean {
  return isAllowedVideoUrl(url)
}

type OwnedPlayback =
  | { kind: 'ready'; url: string; note: string | null }
  | { kind: 'copying' }
  | { kind: 'expired' }
  | { kind: 'failed' }
  | { kind: 'unavailable' }
  /** ENG-2066: the generation itself failed or was cancelled; there will never be a file. */
  | { kind: 'video_failed'; status: string; errorMessage: string | null }

type OwnedHold = Exclude<OwnedPlayback, { kind: 'ready' }>

function holdReply(hold: OwnedHold): { text: string; status: string } {
  switch (hold.kind) {
    case 'copying':
      return { text: LINK_STILL_COPYING, status: 'copying' }
    case 'expired':
      return { text: LINK_SOURCE_EXPIRED, status: 'expired' }
    case 'failed':
      return { text: LINK_COPY_FAILED, status: 'failed' }
    case 'unavailable':
      return { text: LINK_OPEN_FAILED, status: 'failed' }
    case 'video_failed':
      return { text: failedVideoText(hold.status, hold.errorMessage), status: hold.status }
    default: {
      const neverHold: never = hold
      return neverHold
    }
  }
}

/** Storage link when the clip is copied. A copy still running returns no provider URL. */
async function signedOwnedVideo(
  supabase: Awaited<ReturnType<typeof createServiceClient>>,
  publisherId: string,
  row: Pick<VideoPlaybackRow, 'storage_path' | 'storage_provider' | 'video_url'>,
): Promise<{ url: string } | { failed: true } | null> {
  try {
    const url = await signOwnedVideo(supabase, publisherId, row)
    return url ? { url } : null
  } catch (error) {
    console.error('[mcp] video sign failed', error instanceof Error ? error.message : 'unknown')
    return { failed: true }
  }
}

async function ownedVideoPlaybackUrl(
  supabase: Awaited<ReturnType<typeof createServiceClient>>,
  publisherId: string,
  id: string,
): Promise<OwnedPlayback | null> {
  const row = await loadVideoPlaybackRow(supabase, id)
  if (!row || row.publisher_id !== publisherId) return null
  const stored = await signedOwnedVideo(supabase, publisherId, row)
  if (stored && 'failed' in stored) return { kind: 'unavailable' }
  if (stored && 'url' in stored && !isProviderMediaHost(stored.url)) {
    return { kind: 'ready', url: stored.url, note: signedStorageNote() }
  }
  if (ENDED_WITHOUT_FILE.has(row.status)) {
    // A caption plan on it would otherwise wait for a file for ever. Best effort: the reply stands either way.
    await closeCaptionsForFailedVideo(supabase, id).catch((error: unknown) => {
      console.error('[mcp] failed video caption close failed', id, error instanceof Error ? error.message : 'unknown')
    })
    return { kind: 'video_failed', status: row.status, errorMessage: row.error_message }
  }
  if (row.reupload_status === 'failed') {
    return { kind: row.error_message === SOURCE_EXPIRED ? 'expired' : 'failed' }
  }
  if (row.status === 'completed') {
    let copyMissed = false
    let deadSource = false
    try {
      const saved = await persistProviderVideo(supabase, id, { pastWindow: true })
      if (saved.ok) {
        const copied = await signedOwnedVideo(supabase, publisherId, {
          storage_path: null,
          storage_provider: null,
          video_url: saved.videoUrl,
        })
        if (copied && 'failed' in copied) return { kind: 'unavailable' }
        if (copied && 'url' in copied && !isProviderMediaHost(copied.url)) {
          return { kind: 'ready', url: copied.url, note: signedStorageNote() }
        }
        copyMissed = true
      } else if (saved.reason === SOURCE_EXPIRED) {
        deadSource = true
      } else {
        copyMissed = true
      }
    } catch (error) {
      console.error('[mcp] video copy failed', id, error instanceof Error ? error.message : 'unknown')
      copyMissed = true
    }
    // A copy may have landed even when this attempt did not sign it.
    const again = await loadVideoPlaybackRow(supabase, id)
    if (again && again.publisher_id === publisherId) {
      const recovered = await signedOwnedVideo(supabase, publisherId, again)
      if (recovered && 'failed' in recovered) return { kind: 'unavailable' }
      if (recovered && 'url' in recovered && !isProviderMediaHost(recovered.url)) {
        return { kind: 'ready', url: recovered.url, note: signedStorageNote() }
      }
      if (again.reupload_status === 'failed') {
        return { kind: again.error_message === SOURCE_EXPIRED ? 'expired' : 'failed' }
      }
    }
    if (deadSource) return { kind: 'expired' }
    if (copyMissed) return { kind: 'copying' }
  }
  const plain = row.video_url?.trim() ?? ''
  if (plain && !isProviderMediaHost(plain)) return { kind: 'ready', url: plain, note: null }
  return null
}

/** ENG-2367: `url` comes from a row its owner can edit; a file of somebody else is never signed. */
async function openable(url: string, ownerId: string): Promise<string> {
  if (namesForeignObject(url, ownerId)) return url
  try {
    return await studioUrlForVendorFetch(url)
  } catch {
    return url
  }
}

async function imageStorageUrl(
  supabase: Awaited<ReturnType<typeof createServiceClient>>,
  publisherId: string,
  id: string,
): Promise<string | null> {
  const { data, error } = await supabase
    .from('ai_image_generations')
    .select('publisher_id, storage_path, status')
    .eq('id', id)
    .maybeSingle()
  if (error || !data || data.publisher_id !== publisherId || data.status !== 'completed') return null
  const path = typeof data.storage_path === 'string' ? data.storage_path.trim() : ''
  if (!ownedStoragePath(publisherId, path)) return null
  const { data: signed } = await supabase.storage.from(AI_IMAGE_BUCKET).createSignedUrls([path], 3600)
  const item = signed?.[0]
  if (!item?.signedUrl || item.error) return null
  return item.signedUrl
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

/** Owned-row options for a video poster. Refuses another publisher. */
async function ownedVideoPosterSource(
  supabase: Awaited<ReturnType<typeof createServiceClient>>,
  publisherId: string,
  id: string,
): Promise<{ options: unknown; posterUrl: string | null } | null> {
  const { data, error } = await supabase
    .from('ai_video_generations')
    .select('publisher_id, options')
    .eq('id', id)
    .maybeSingle()
  if (error || !data || data.publisher_id !== publisherId) return null
  return { options: data.options ?? null, posterUrl: null }
}

async function withOwnedVideoPoster(
  publisherId: string,
  text: string,
  options: unknown,
  posterUrl?: string | null,
): Promise<MediaLinkResult> {
  const raw = resolveVideoPosterUrl(options, posterUrl)
  if (!raw) return textOnly(text)
  const openUrl = await openable(raw, publisherId)
  const preview = await fetchOwnedVideoPosterPreview(openUrl)
  const body = preview.note ? `${text}\n${preview.note}` : text
  if (!preview.image) return textOnly(body)
  return { text: body, image: preview.image }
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
  const files: { item: (typeof ready)[number]; url: string }[] = []
  const holds: string[] = []
  for (const item of ready) {
    const raw = item.mediaUrl as string
    if (item.type === 'video' && isProviderMediaHost(raw)) {
      const hold = item.reuploadStatus === 'failed'
        ? (item.errorMessage === SOURCE_EXPIRED ? LINK_SOURCE_EXPIRED : LINK_COPY_FAILED)
        : LINK_STILL_COPYING
      if (!holds.includes(hold)) holds.push(hold)
      continue
    }
    files.push({ item, url: await openable(raw, publisherId) })
  }
  if (!files.length) return textOnly(holds[0] ?? LINK_NONE)
  const listed = formatReadyFilesText(files.map(({ item, url }) => ({
    type: item.type,
    id: item.id,
    url,
  })))
  const text = holds.length > 0 ? `${listed}\n${holds.join('\n')}` : listed

  // One owned file only. Never fan out base64 for a multi-item list.
  if (limit === 1 && files.length === 1 && files[0].item.type === 'image' && input.type === 'image') {
    return withOwnedImagePreview(text, files[0].url)
  }
  if (limit === 1 && files.length === 1 && files[0].item.type === 'voice' && input.type === 'voice') {
    return withOwnedAudioPreview(text, files[0].url)
  }
  if (limit === 1 && files.length === 1 && files[0].item.type === 'video' && input.type === 'video') {
    const item = files[0].item
    return withOwnedVideoPoster(publisherId, text, item.videoOptions ?? null, item.posterUrl)
  }
  return textOnly(text)
}

type CaptionOwned =
  | { kind: 'none' }
  | { kind: 'retry' }
  | { kind: 'unavailable' }
  | { kind: 'file'; url: string; note: string | null }

/** Caption rows use the stored file only. A missing copy says to retry and never uses video_url. */
async function captionOwnedPlayback(
  supabase: Awaited<ReturnType<typeof createServiceClient>>,
  publisherId: string,
  id: string,
): Promise<CaptionOwned> {
  const { data, error } = await supabase
    .from('ai_video_generations')
    .select('publisher_id, options, storage_provider, storage_path')
    .eq('id', id)
    .maybeSingle()
  if (error || !data || data.publisher_id !== publisherId) return { kind: 'none' }
  const target = captionStorageTarget(data.options, data.storage_path)
  if (target.kind !== 'file') return target
  if (data.storage_provider === 'tos') {
    const url = buildTosPublicUrl(target.path)
    if (!url || isAllowedVideoUrl(url)) return { kind: 'retry' }
    return { kind: 'file', url, note: target.note }
  }
  try {
    const url = await signOwnedVideo(supabase, publisherId, {
      storage_path: target.path,
      storage_provider: 'supabase',
      video_url: null,
    })
    if (!url || isAllowedVideoUrl(url)) return { kind: 'retry' }
    return { kind: 'file', url, note: target.note ?? signedStorageNote() }
  } catch (signError) {
    console.error('[mcp] caption sign failed', signError instanceof Error ? signError.message : 'unknown')
    return { kind: 'unavailable' }
  }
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
  const kind = input.kind === 'image' || input.kind === 'video' || input.kind === 'voice' ? input.kind : null
  let url = result.data.output_url?.trim() ?? ''
  let note: string | null = null
  if (input.kind === 'video') {
    const captions = await captionOwnedPlayback(supabase, publisherId, input.id)
    if (captions.kind === 'unavailable') {
      const held = holdReply({ kind: 'unavailable' })
      return {
        text: await withCheckLink(held.text, input.id),
        item: generationViewItem({
          id: input.id,
          type: 'video',
          status: held.status,
          title: typeLabel('video'),
        }),
      }
    }
    if (captions.kind === 'file') {
      url = captions.url
      note = captions.note
      if (note === CAPTIONS_PENDING_NOTE) await requestCaptionBurn(input.id)
    } else {
      const playback = await ownedVideoPlaybackUrl(supabase, publisherId, input.id)
      if (playback && playback.kind !== 'ready') {
        const held = holdReply(playback)
        return {
          text: await withCheckLink(held.text, input.id),
          item: generationViewItem({
            id: input.id,
            type: 'video',
            status: held.status,
            title: typeLabel('video'),
          }),
        }
      }
      if (playback?.kind === 'ready') {
        url = playback.url
        note = playback.note
      }
    }
  }
  if (!url && input.kind === 'voice') {
    url = (await voiceStorageUrl(supabase, publisherId, input.id)) ?? ''
  }
  if (!url && input.kind === 'image') {
    url = (await imageStorageUrl(supabase, publisherId, input.id)) ?? ''
  }
  if (!kind) return textOnly(LINK_NOT_FOUND)
  if (!url) {
    return {
      text: await withCheckLink(LINK_NOT_READY, input.id),
      item: generationViewItem({
        id: input.id,
        type: kind,
        status: result.data.status,
        title: typeLabel(kind),
      }),
    }
  }
  // Video links are already signed for 7 days. openable signs again for 1 hour.
  const openUrl = input.kind === 'video' ? url : await openable(url, publisherId)
  const linkText = await withCheckLink(formatFile(input.kind, input.id, openUrl, true, note), input.id)
  // ENG-2049: the automatic ad check result, also on a resize_ad copy (carried over, never re-checked).
  const adCheck = input.kind === 'video' ? await autoCheckLineFor(supabase, publisherId, input.id) : null
  const text = adCheck ? `${linkText}\n${adCheck}` : linkText
  const item = generationViewItem({
    id: input.id,
    type: kind,
    status: result.data.status,
    title: typeLabel(kind),
    src: openUrl,
  })
  if (input.kind === 'image') {
    const preview = await withOwnedImagePreview(text, openUrl)
    return { ...preview, item }
  }
  if (input.kind === 'voice') {
    const preview = await withOwnedAudioPreview(text, openUrl)
    return { ...preview, item }
  }
  const source = await ownedVideoPosterSource(supabase, publisherId, input.id)
  if (!source) return { text, item }
  const poster = resolveVideoPosterUrl(source.options, source.posterUrl)
  const preview = await withOwnedVideoPoster(publisherId, text, source.options, source.posterUrl)
  return {
    ...preview,
    item: poster ? generationViewItem({ ...item, poster: await openable(poster, publisherId) }) : item,
  }
}

export async function getVideoJobLink(publisherId: string, id: string): Promise<MediaLinkResult> {
  const supabase = await createServiceClient()
  const result = await readPublisherMediaJob(supabase, id)
  if (!result.ok) {
    if (result.reason === 'server_error') throw new MediaLinkUnavailable()
    return textOnly(LINK_NOT_FOUND)
  }
  if (result.data.publisher_id !== publisherId) return textOnly(LINK_NOT_FOUND)
  const pending = generationViewItem({
    id,
    type: 'video',
    status: result.data.status,
    title: 'Video',
  })
  let url = ''
  let note: string | null = null
  const captions = await captionOwnedPlayback(supabase, publisherId, id)
  if (captions.kind === 'unavailable') {
    const held = holdReply({ kind: 'unavailable' })
    return {
      text: await withCheckLink(held.text, id),
      item: generationViewItem({ ...pending, status: held.status }),
    }
  }
  if (captions.kind === 'file') {
    url = captions.url
    note = captions.note
    if (note === CAPTIONS_PENDING_NOTE) await requestCaptionBurn(id)
  } else {
    const playback = await ownedVideoPlaybackUrl(supabase, publisherId, id)
    if (playback && playback.kind !== 'ready') {
      const held = holdReply(playback)
      return {
        text: await withCheckLink(held.text, id),
        item: generationViewItem({ ...pending, status: held.status }),
      }
    }
    if (playback?.kind === 'ready') {
      url = playback.url
      note = playback.note
    }
  }
  if (!url) return { text: await withCheckLink(LINK_NOT_READY, id), item: pending }
  // Already signed for 7 days. openable would sign this again for 1 hour.
  const openUrl = url
  const text = await withCheckLink(formatFile('video', id, openUrl, true, note), id)
  const source = await ownedVideoPosterSource(supabase, publisherId, id)
  const poster = source ? resolveVideoPosterUrl(source.options, source.posterUrl) : null
  const item = generationViewItem({
    ...pending,
    src: openUrl,
    ...(poster ? { poster: await openable(poster, publisherId) } : {}),
  })
  if (!source) return { text, item }
  const preview = await withOwnedVideoPoster(publisherId, text, source.options, source.posterUrl)
  return { ...preview, item }
}
