/**
 * Re-sign durable Studio media URLs for Power Studio upload cubes after reopen.
 * Clients send public-shaped / expired signed URLs; we return fresh signed playback URLs
 * only for objects owned by the caller.
 */

import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { parseSupabaseVideoUrl } from '@/lib/storage/parseSupabaseVideoUrl'
import {
  AI_VIDEO_BUCKET,
  IMAGE_SIGNED_TTL_SECONDS,
  VIDEO_SIGNED_TTL_SECONDS,
  studioSignedResponseUrl,
} from '@/lib/storage/studio-signed-playback'
import { ownedStoragePath } from '@/lib/storage/owned-storage-path'

export const maxDuration = 30

const bodySchema = z.object({
  urls: z.array(z.string().url().max(4_000)).max(40),
})

function ownedStudioObject(
  url: string,
  userId: string,
): { bucket: typeof AI_IMAGE_BUCKET | typeof AI_VIDEO_BUCKET; path: string } | null {
  const { bucket, path } = parseSupabaseVideoUrl(url)
  if (!path || path === url) return null
  if (!ownedStoragePath(userId, path)) return null
  if (bucket === AI_IMAGE_BUCKET || bucket === AI_VIDEO_BUCKET) {
    return { bucket, path }
  }
  return null
}

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const service = await createServiceClient()
  const signedByOriginal = new Map<string, string>()

  for (const url of parsed.data.urls) {
    const owned = ownedStudioObject(url, user.id)
    if (!owned) continue
    try {
      const ttl = owned.bucket === AI_VIDEO_BUCKET ? VIDEO_SIGNED_TTL_SECONDS : IMAGE_SIGNED_TTL_SECONDS
      const signed = await studioSignedResponseUrl(service, owned.bucket, owned.path, ttl)
      signedByOriginal.set(url, signed)
    } catch (error) {
      console.error('[power-studio] resign preview failed:', error)
    }
  }

  return NextResponse.json({
    urls: Object.fromEntries(signedByOriginal),
  })
}
