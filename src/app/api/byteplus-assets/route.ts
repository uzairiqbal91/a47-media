import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Database } from '@/types/database'
import { requireStudioStaff } from '@/lib/studio/auth'
import { ownAiVideoStoragePath } from '@/lib/ai/upload-url-guard'
import { BytePlusArkError, getArkAssetStatus } from '@/lib/ai/byteplus-openapi'
import { PARKED_PREFIX, registerOwnedVirtualPortrait, virtualPortraitToken } from '@/lib/ai/byteplus-library'
import { studioPublicObjectUrl, studioSignedResponseUrl, VIDEO_SIGNED_TTL_SECONDS } from '@/lib/storage/studio-signed-playback'

export const maxDuration = 30

type ListedAsset = {
  id: string
  person_id: string
  source_path: string
  asset_type: string
  status: string
  created_at: string
  byteplus_asset_id: string | null
}

async function libraryFileUrl(service: SupabaseClient<Database>, sourcePath: string): Promise<string | null> {
  try {
    return await studioSignedResponseUrl(service, 'ai_videos', sourcePath, VIDEO_SIGNED_TTL_SECONDS)
  } catch {
    try {
      return studioPublicObjectUrl('ai_videos', sourcePath)
    } catch {
      return null
    }
  }
}

/** Ask BytePlus again for photos still marked processing, then hand the client the original file URL. */
async function listedAssets(service: SupabaseClient<Database>, publisherId: string, assets: ListedAsset[]) {
  const ready = []
  for (const asset of assets) {
    let status = asset.status
    if (status === 'processing' && asset.byteplus_asset_id) {
      try {
        status = await getArkAssetStatus(asset.byteplus_asset_id)
      } catch {
        status = asset.status
      }
      if (status !== asset.status) {
        // ENG-1689: status only. updated_at is the stamp a discard and the orphan sweep match on.
        await service
          .from('byteplus_library_assets' as never)
          .update({ status } as never)
          .eq('id', asset.id)
          .eq('publisher_id', publisherId)
      }
    }
    ready.push({
      id: asset.id,
      person_id: asset.person_id,
      source_path: asset.source_path,
      asset_type: asset.asset_type,
      status,
      created_at: asset.created_at,
      url: asset.asset_type === 'image' ? await libraryFileUrl(service, asset.source_path) : null,
    })
  }
  return ready
}

/** Staff list of virtual portraits. Real-person scan rows are not returned. */
export async function GET() {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  const peopleResult = await actor.service
    .from('byteplus_library_people' as never)
    .select('id, status, group_id, created_at')
    .eq('publisher_id', actor.user.id)
    .eq('byted_token', virtualPortraitToken(actor.user.id))
    .order('created_at', { ascending: false })
  const personIds = ((peopleResult.data ?? []) as { id: string }[]).map(person => person.id)
  const assetsResult = personIds.length === 0
    ? { data: [], error: null }
    : await actor.service
      .from('byteplus_library_assets' as never)
      .select('id, person_id, source_path, asset_type, status, created_at, byteplus_asset_id')
      .eq('publisher_id', actor.user.id)
      .in('person_id', personIds)
      // ENG-1689: a parked row only waits for its video's release. It is not a library photo.
      .not('source_path', 'like', `${PARKED_PREFIX}%`)
      .order('created_at', { ascending: false })
  if (peopleResult.error || assetsResult.error) {
    console.error('[byteplus-assets] list failed:', peopleResult.error?.message, assetsResult.error?.message)
    return NextResponse.json({ error: 'Could not load the face library.' }, { status: 500 })
  }
  return NextResponse.json({
    people: peopleResult.data ?? [],
    assets: await listedAssets(actor.service, actor.user.id, (assetsResult.data ?? []) as ListedAsset[]),
  })
}

/** Add one owned upload to the virtual portrait group. Real-person groups are not accepted. */
export async function POST(req: NextRequest) {
  const { actor, error } = await requireStudioStaff()
  if (!actor) return error

  const body = await req.json().catch(() => null) as { url?: unknown; assetType?: unknown } | null
  const url = typeof body?.url === 'string' ? body.url : ''
  const assetType = body?.assetType
  if (assetType !== 'image' && assetType !== 'video' && assetType !== 'audio') {
    return NextResponse.json({ error: 'Choose a photo, video, or audio file.' }, { status: 400 })
  }
  const sourcePath = ownAiVideoStoragePath(url, actor.user.id)
  if (!sourcePath) {
    return NextResponse.json({ error: 'Upload the file through AI Videos first.' }, { status: 400 })
  }

  try {
    const saved = await registerOwnedVirtualPortrait(actor.service, actor.user.id, url, assetType)
    if (saved.rejected) {
      return NextResponse.json({ error: 'That file was rejected. Upload a different image.' }, { status: 409 })
    }
    return NextResponse.json({ id: saved.id, status: saved.status, reused: saved.reused })
  } catch (err) {
    const alreadyChecking = err instanceof Error && err.message === 'That file is already being checked.'
    if (alreadyChecking) {
      return NextResponse.json({ error: err.message }, { status: 409 })
    }
    console.error('[byteplus-assets] register failed:', err instanceof BytePlusArkError ? err.code : 'error')
    if (err instanceof BytePlusArkError) {
      const message = err.code === 'MissingCredentials'
        ? 'Virtual portraits are not configured.'
        : 'Could not send that file. Try again.'
      return NextResponse.json({ error: message }, { status: 502 })
    }
    return NextResponse.json({ error: 'Could not save that file. Try again.' }, { status: 500 })
  }
}
