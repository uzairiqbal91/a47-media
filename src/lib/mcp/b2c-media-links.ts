import { readPublisherMediaJob } from '@/lib/api/v1/desk-reads'
import { readPublisherGeneration } from '@/lib/api/v1/generation-status'
import { readPublisherMediaLibrary } from '@/lib/api/v1/read-publisher-media-library'
import type { MediaType } from '@/lib/media-library/types'
import { createServiceClient } from '@/lib/supabase/server'

export const LINK_NOT_FOUND = 'not found'
export const LINK_NOT_READY = 'not ready'
export const LINK_NONE = 'none'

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

function readyLink(url: string | null): string {
  if (!url || !url.trim()) return LINK_NOT_READY
  return url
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

  const lines = result.data.items
    .filter((item) => typeof item.mediaUrl === 'string' && item.mediaUrl.trim().length > 0)
    .map((item) => `${item.id} ${item.type} ${item.mediaUrl}`)
  return lines.length ? lines.join('\n') : LINK_NONE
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
  return readyLink(result.data.output_url)
}

export async function getVideoJobLink(publisherId: string, id: string): Promise<string> {
  const supabase = await createServiceClient()
  const result = await readPublisherMediaJob(supabase, id)
  if (!result.ok) {
    if (result.reason === 'server_error') throw new MediaLinkUnavailable()
    return LINK_NOT_FOUND
  }
  if (result.data.publisher_id !== publisherId) return LINK_NOT_FOUND
  return readyLink(result.data.video_url)
}
