import 'server-only'
import { NextResponse } from 'next/server'
import { createClient, createServiceClient } from '@/lib/supabase/server'
import type { Database } from '@/types/database'
import { getAudioSceneFeature } from './audio-scene-feature'
import { serializePublicAudioScene } from './audio-scene-model'
import { AUDIO_SCENE_BUCKET } from './audio-scene-references'

export type AudioSceneRow = Database['public']['Tables']['audio_scene_generations']['Row']
export class AudioSceneRequestError extends Error {
  constructor(message: string, public status: number) { super(message) }
}
export function audioSceneResponse(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
}
export function audioSceneError(error: unknown) {
  return error instanceof AudioSceneRequestError
    ? audioSceneResponse({ error: error.message }, error.status)
    : audioSceneResponse({ error: 'Could not process the audio scene. Please try again.' }, 500)
}
export async function audioSceneActor() {
  const client = await createClient()
  const { data: { user }, error } = await client.auth.getUser()
  if (error || !user) throw new AudioSceneRequestError('Unauthorized', 401)
  const feature = getAudioSceneFeature(user.id)
  if (!feature.soundScene) throw new AudioSceneRequestError('Not found', 404)
  return { user, feature }
}
export async function publicAudioScene(service: Awaited<ReturnType<typeof createServiceClient>>, userId: string, row: AudioSceneRow) {
  if (row.publisher_id !== userId) throw new AudioSceneRequestError('Not found', 404)
  let outputUrl: string | null = null
  if (row.status === 'completed' && row.output_path === `${userId}/generations/${row.id}/output.mp3`) {
    const { data, error } = await service.storage.from(AUDIO_SCENE_BUCKET).createSignedUrl(row.output_path, 900)
    if (!error) outputUrl = data?.signedUrl ?? null
  }
  return serializePublicAudioScene(row, outputUrl)
}
