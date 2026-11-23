/**
 * ENG-2202 — the post a brand picture becomes, so it is posted by the normal single-image publisher.
 *
 * A chat picture filed under a brand (`ai_image_generations.client_workspace_id`, written only by the
 * server) gets one Mission Control piece: a `content_outputs` row on a lightweight run, with the picture
 * as its one image (`generated_image_urls`) and the "Graphic" format, so `publishContentOutputHeadless`
 * offers it as a single-image post (Instagram image, TikTok photo) with every gate that path has: the
 * workspace actor, the approval gate, the compliance chokepoint and the one-post-per-platform claim.
 *
 * The run is the picture's maker's (`runs.publisher_id`), because the publisher signs a picture only
 * inside its maker's folder. One piece per picture per brand: a unique index (migration 20261123_06)
 * makes a second insert fail, and the loser reads the winner's row.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { STORAGE_BUCKET as AI_IMAGE_BUCKET } from '@/lib/ai/ai-image-models'
import { resolveLensPin } from '@/lib/agent/media-bridge'
import { AGENT_MEDIA_CONTENT_KIND } from '@/lib/content/agent-media-kinds'
import { GRAPHIC_SPEC_NAME } from '@/lib/content/format-intent'
import { withNoReaderFacingTextRecord } from '@/lib/content/slop/record'
import { studioPublicObjectUrl } from '@/lib/storage/studio-signed-playback'
import { brandImageFilePath } from '@/lib/workspace/brand-ads'

export const BRAND_IMAGE_SOURCE_TABLE = 'ai_image_generations'
const TITLE_CHARS = 80
const UNIQUE_VIOLATION = '23505'

export class BrandImagePostError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message)
    this.name = 'BrandImagePostError'
  }
}

export type FiledBrandImage = {
  id: string
  publisher_id: string
  prompt: string | null
  storage_path: string | null
  status: string | null
  deleted_at: string | null
  client_workspace_id: string | null
}

export type BrandImagePiece = { id: string; review_status: string | null; content: Record<string, unknown> | null }

/** A finished picture filed under this brand. The brand comes from the picture row, never the request. */
export async function loadFiledBrandImage(service: SupabaseClient, imageId: string, workspaceId: string): Promise<FiledBrandImage> {
  if (!z.uuid().safeParse(imageId).success || !z.uuid().safeParse(workspaceId).success) throw new BrandImagePostError('Not found', 404)
  const { data, error } = await service
    .from('ai_image_generations')
    .select('id, publisher_id, prompt, storage_path, status, deleted_at, client_workspace_id')
    .eq('id', imageId)
    .eq('client_workspace_id', workspaceId)
    .maybeSingle()
  if (error) throw new BrandImagePostError('Could not load this picture. Please try again.', 503)
  const image = data as FiledBrandImage | null
  if (!image || image.deleted_at || image.client_workspace_id !== workspaceId) throw new BrandImagePostError('Not found', 404)
  if (image.status !== 'completed' || !brandImageFilePath(image)) {
    throw new BrandImagePostError('This picture is still being saved. Try again in a minute.', 409)
  }
  return image
}

/** This picture's piece in this brand, or null. The oldest wins if a duplicate ever exists. */
export async function findBrandImagePiece(service: SupabaseClient, workspaceId: string, imageId: string): Promise<BrandImagePiece | null> {
  const { data, error } = await service
    .from('content_outputs')
    .select('id, review_status, content')
    .eq('client_workspace_id', workspaceId)
    .eq('content->>source_table', BRAND_IMAGE_SOURCE_TABLE)
    .eq('content->>source_generation_id', imageId)
    .eq('is_current', true)
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return (data as BrandImagePiece | null) ?? null
}

function pieceTitle(prompt: string | null): string {
  const line = (prompt ?? '').trim().replace(/\s+/g, ' ')
  if (!line) return 'Picture'
  return line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS - 1).trimEnd()}…` : line
}

/** The picture's piece in this brand, made on first use. */
export async function ensureBrandImagePiece(service: SupabaseClient, image: FiledBrandImage, workspaceId: string): Promise<BrandImagePiece> {
  const existing = await findBrandImagePiece(service, workspaceId, image.id)
  if (existing) return existing
  const path = brandImageFilePath(image)
  if (!path) throw new BrandImagePostError('This picture is still being saved. Try again in a minute.', 409)

  const [lens, spec] = await Promise.all([
    resolveLensPin(service, workspaceId),
    service.from('format_specs').select('id').eq('format', 'graphic').eq('spec_name', GRAPHIC_SPEC_NAME).eq('is_active', true).limit(1).maybeSingle(),
  ])
  const formatSpecId = (spec.data as { id?: string } | null)?.id
  if (spec.error || !formatSpecId) throw new BrandImagePostError('Posting pictures is not available just now. Try again later.', 503)

  const { data: run, error: runError } = await service
    .from('runs')
    .insert({
      publisher_id: image.publisher_id,
      lens_version_id: lens.lensVersionId,
      format_spec_id: formatSpecId,
      status: 'completed',
      client_workspace_id: workspaceId,
      metadata: withNoReaderFacingTextRecord(
        {
          agent_media: {
            table: BRAND_IMAGE_SOURCE_TABLE,
            id: image.id,
            modality: 'image',
            ...(lens.lensVersionId === null ? { lens_unpinned_reason: lens.lensReason } : {}),
          },
        },
        { payloadKind: AGENT_MEDIA_CONTENT_KIND },
      ),
    })
    .select('id')
    .single()
  if (runError || !run) throw new Error(`brand picture run was not created: ${runError?.message ?? 'unknown'}`)
  const runId = (run as { id: string }).id

  const { data: output, error: outputError } = await service
    .from('content_outputs')
    .insert({
      run_id: runId,
      client_workspace_id: workspaceId,
      lens_version_id: lens.lensVersionId,
      content: {
        kind: AGENT_MEDIA_CONTENT_KIND,
        modality: 'image',
        source_generation_id: image.id,
        source_table: BRAND_IMAGE_SOURCE_TABLE,
        title: pieceTitle(image.prompt),
      },
      generated_image_urls: [studioPublicObjectUrl(AI_IMAGE_BUCKET, path)],
      // An AI picture made for the brand's own posts, approved by the person who posts it (as ENG-2194's ads).
      content_class: 'creative',
      review_status: 'draft',
      is_current: true,
    })
    .select('id, review_status, content')
    .single()
  if (outputError || !output) {
    // Another call made this picture's piece first: use that one.
    await service.from('runs').delete().eq('id', runId)
    if (outputError?.code === UNIQUE_VIOLATION) {
      const winner = await findBrandImagePiece(service, workspaceId, image.id)
      if (winner) return winner
    }
    throw new Error(`brand picture piece was not created: ${outputError?.message ?? 'unknown'}`)
  }
  return output as BrandImagePiece
}

/**
 * After pictures are filed under a brand: open each finished one's piece, so Mission Control and
 * staff's list_ready_posts see it. Best effort: the picture is filed either way, and the Ads page opens
 * a missing piece when Post is pressed.
 */
export async function openBrandImagePieces(service: SupabaseClient, workspaceId: string, ids: string[]): Promise<void> {
  for (const id of ids) {
    try {
      await ensureBrandImagePiece(service, await loadFiledBrandImage(service, id, workspaceId), workspaceId)
    } catch (error) {
      // A picture still being saved gets its piece when it is posted.
      if (error instanceof BrandImagePostError && error.status === 409) continue
      console.error('[social/brand-image-piece] piece was not opened', { id, message: error instanceof Error ? error.message : 'unknown' })
    }
  }
}
