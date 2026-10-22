/**
 * ENG-1503 — a small still of a watched clip, for the "use a different video" picker on the daily
 * card. Taken from the clip's own download at its main moment (Instagram's and TikTok's cover links
 * expire within hours), kept in the private `ai_videos` bucket and signed when the card reads it
 * (`signAiVideoUrls`). A still that cannot be made is null: the picker shows the clip without one.
 */
import { join } from 'node:path'
import type { SupabaseClient } from '@supabase/supabase-js'
import sharp from 'sharp'

import { extractClipFrame } from './compose-seventy-thirty'

const THUMBNAIL_BUCKET = 'ai_videos'
const THUMBNAIL_WIDTH = 360

export async function storeClipThumbnail(
  service: SupabaseClient,
  params: { ownerUserId: string; candidateId: string; videoPath: string; atSeconds: number; workDir: string },
): Promise<string | null> {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, '')
  if (!base) return null
  try {
    const frame = await extractClipFrame(params.videoPath, join(params.workDir, `thumb-${params.candidateId}.jpg`), Math.max(0, params.atSeconds))
    if (!frame) return null
    const bytes = await sharp(frame).resize({ width: THUMBNAIL_WIDTH, withoutEnlargement: true }).jpeg({ quality: 72 }).toBuffer()
    const storagePath = `${params.ownerUserId}/vet-thumb-${params.candidateId}.jpg`
    const { error } = await service.storage.from(THUMBNAIL_BUCKET).upload(storagePath, bytes, { contentType: 'image/jpeg', upsert: true })
    if (error) return null
    return `${base}/storage/v1/object/public/${THUMBNAIL_BUCKET}/${storagePath}`
  } catch {
    return null
  }
}
