import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getAudioSceneFeature } from '@/lib/ai/audio-scene-feature'
import { AUDIO_SCENE_REFERENCE_QUERY_LIMIT, listAudioSceneReferencesForAuthenticatedActor } from '@/lib/ai/audio-scene-references'

export async function GET(request: NextRequest) {
  try {
    const client = await createClient()
    const { data: { user }, error } = await client.auth.getUser()
    if (error || !user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    if (!getAudioSceneFeature().soundScene) return NextResponse.json({ error: 'Not found' }, { status: 404 })
    const query = (request.nextUrl.searchParams.get('q') ?? '').slice(0, AUDIO_SCENE_REFERENCE_QUERY_LIMIT)
    const references = await listAudioSceneReferencesForAuthenticatedActor(user.id, query)
    return NextResponse.json({ references }, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch {
    return NextResponse.json({ error: 'Could not load references.' }, { status: 500 })
  }
}
