import { headers } from 'next/headers'
import { readPublisherMediaJob } from '@/lib/api/v1/desk-reads'
import { readPublisherGeneration } from '@/lib/api/v1/generation-status'
import { readPublisherMediaLibrary } from '@/lib/api/v1/read-publisher-media-library'
import { AI_VOICE_BUCKET } from '@/lib/ai/ai-voice-models'
import type { MediaType } from '@/lib/media-library/types'
import { getRequestHost } from '@/lib/net/request-host'
import { createServiceClient } from '@/lib/supabase/server'
import { studioUrlForVendorFetch } from '@/lib/storage/studio-signed-playback'

export const LINK_NOT_FOUND = 'Not found. This account has no item with that id.'
export const LINK_NOT_READY = 'Not ready. The file is not available yet.'
export const LINK_NONE = 'No ready files.'

/** Shown to the calling agent in every tool description. */
export const MCP_REPLY_GUIDE = [
  'How to answer the person:',
  'Lead with one plain sentence.',
  'Show each file as a clickable link, with its type (Image, Video, or Voice) as the label.',
  'Put the id on the next line.',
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

export async function listLibraryLinks(
  publisherId: string,
  input: { type?: MediaType; limit?: number },
): Promise<string> {
  const params = new URLSearchParams()
  if (input.type) params.set('type', input.type)
  params.set('limit', String(listLimit(input.limit)))

  const supabase = await createServiceClient()
  const result = await readPublisherMediaLibrary(supabase, publisherId, params)
  if (!result.ok) {
    if (result.reason === 'server_error') throw new MediaLinkUnavailable()
    return LINK_NOT_FOUND
  }

  const ready = result.data.items.filter(
    (item) => typeof item.mediaUrl === 'string' && item.mediaUrl.trim().length > 0,
  )
  if (!ready.length) return LINK_NONE
  const blocks = await Promise.all(ready.map(async (item) => {
    const url = await openable(item.mediaUrl as string)
    return formatFile(item.type, item.id, url, false)
  }))
  return `Ready files: ${blocks.length}\n\n${blocks.join('\n\n')}`
}

export async function getGenerationLink(
  publisherId: string,
  input: { kind: string; id: string },
): Promise<string> {
  const supabase = await createServiceClient()
  const result = await readPublisherGeneration(supabase, input.kind, input.id)
  if (!result.ok) {
    if (result.reason === 'server_error') throw new MediaLinkUnavailable()
    return LINK_NOT_FOUND
  }
  if (result.data.publisher_id !== publisherId) return LINK_NOT_FOUND
  let url = result.data.output_url?.trim() ?? ''
  if (!url && input.kind === 'voice') {
    url = (await voiceStorageUrl(supabase, publisherId, input.id)) ?? ''
  }
  if (!url) return withCheckLink(LINK_NOT_READY, input.id)
  return withCheckLink(formatFile(input.kind, input.id, await openable(url), true), input.id)
}

export async function getVideoJobLink(publisherId: string, id: string): Promise<string> {
  const supabase = await createServiceClient()
  const result = await readPublisherMediaJob(supabase, id)
  if (!result.ok) {
    if (result.reason === 'server_error') throw new MediaLinkUnavailable()
    return LINK_NOT_FOUND
  }
  if (result.data.publisher_id !== publisherId) return LINK_NOT_FOUND
  const url = result.data.video_url?.trim() ?? ''
  if (!url) return withCheckLink(LINK_NOT_READY, id)
  return withCheckLink(formatFile('video', id, await openable(url), true), id)
}
