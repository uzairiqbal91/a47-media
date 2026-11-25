import { NextRequest, NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import { getAudioSceneFeature } from '@/lib/ai/audio-scene-feature'
import { AUDIO_SCENE_BUCKET, isAudioSceneId, isOwnedAudioSceneAssetPath } from '@/lib/ai/audio-scene-references'
import { forbidExternalUser } from '@/lib/workspace/mc-capability-gates'

export async function DELETE(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const client = await createClient()
    const { data: { user }, error: authError } = await client.auth.getUser()
    if (authError || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    const externalDenial = await forbidExternalUser(user.id, 'own_account')
    if (externalDenial) return externalDenial
    if (!getAudioSceneFeature().soundScene) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { id } = await params
    if (!isAudioSceneId(id)) return NextResponse.json({ error: 'Invalid reference.' }, { status: 400 })
    const service = await createServiceClient()
    const { data: row, error } = await service.from('audio_scene_assets').select('id,publisher_id,storage_path,deleted_at')
      .eq('id', id).eq('publisher_id', user.id).maybeSingle()
    if (error) throw new Error('Lookup failed')
    if (!row || row.publisher_id !== user.id || !isOwnedAudioSceneAssetPath(user.id, id, row.storage_path)) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const { data: deleted, error: deleteError } = await service.from('audio_scene_assets')
      .update({ deleted_at: row.deleted_at ?? new Date().toISOString() }).eq('id', id).eq('publisher_id', user.id).select('id').maybeSingle()
    if (deleteError || !deleted) throw new Error('Delete failed')
    const { error: removeError } = await service.storage.from(AUDIO_SCENE_BUCKET).remove([row.storage_path])
    if (removeError) throw new Error('Object cleanup failed')
    return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return NextResponse.json({ error: 'Could not delete the reference. Please try again.' }, { status: 500 })
  }
}
